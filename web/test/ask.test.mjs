import test from "node:test";
import assert from "node:assert/strict";
import {
  onRequest as ask,
  crossSite,
  jsonType,
  MESSAGES
} from "../functions/ask/index.js";
import { askOn, askLimits } from "../functions/_lib/ask/settings.js";
import {
  scrubReply,
  cleanQuestion,
  cleanText,
  REMOVED,
  CUT_NOTE,
  MAX_QUESTION_CHARS,
  MAX_RAW_REPLY_CHARS,
  MAX_REPLY_CHARS
} from "../functions/_lib/ask/guard.js";
import {
  informText,
  resetAgentToken
} from "../functions/_lib/ask/agent-api.js";
import {
  resetStore,
  takeQuestion,
  utcDay
} from "../functions/_lib/ask/store.js";

const HOST = "https://ryanbumstead.com";
const AGENT_HOST = "https://agent-api.example";

let sqlite = null;
try {
  sqlite = await import("node:sqlite");
} catch {
  sqlite = null;
}

/**
 * A database stand in over an in memory SQLite, with the calls the store makes. Every
 * statement it runs is kept in ran, in order, so a test can say what a request wrote.
 */
function fakeD1() {
  const db = new sqlite.DatabaseSync(":memory:");
  const ran = [];
  const statement = (sql, args = []) => ({
    sql,
    args,
    bind: (...values) => statement(sql, values),
    first: async () => {
      ran.push(sql);
      const row = db.prepare(sql).get(...args);
      return row ? { ...row } : null;
    },
    run: async () => {
      ran.push(sql);
      db.prepare(sql).run(...args);
      return { success: true };
    },
    all: async () => {
      ran.push(sql);
      return { results: db.prepare(sql).all(...args) };
    }
  });
  return {
    raw: db,
    ran,
    prepare: (sql) => statement(sql),
    batch: async (list) => Promise.all(list.map((item) => item.run()))
  };
}

/** The inserts, updates and deletes a database stand in ran from a point in its list on. */
const writesSince = (environment, from) =>
  environment.ASK_DB.ran
    .slice(from)
    .filter((sql) => /^\s*(INSERT|UPDATE|DELETE)\b/i.test(sql));

const BASE_ENV = {
  FEATURE_ASK: "live",
  PRODUCTION_HOSTS: "ryanbumstead.com",
  SF_AGENT_DOMAIN: "https://example.my.salesforce.com",
  SF_AGENT_CLIENT_ID: "ask-client-id",
  SF_AGENT_CLIENT_SECRET: "ask-client-secret",
  SF_AGENT_ID: "0XxTEST",
  IP_HASH_SALT: "salt",
  TURNSTILE_SECRET: "turnstile-secret"
};

function env(extra = {}) {
  return { ...BASE_ENV, ASK_DB: fakeD1(), ...extra };
}

/** A fake Salesforce token endpoint, Agent API and Turnstile. Records every request. */
function fakeNetwork({
  turnstile = true,
  reply = "I led the GlassOps work.",
  sendStatus = 200,
  startStatus = 200,
  failure = false,
  staleTokens = 0,
  slowMs = 0
} = {}) {
  const seen = [];
  const original = globalThis.fetch;
  let sessions = 0;
  globalThis.fetch = async (url, init = {}) => {
    const address = String(url);
    seen.push({ url: address, init });
    if (address.includes("/turnstile/"))
      return Response.json({ success: turnstile });
    if (address.endsWith("/services/oauth2/token"))
      return Response.json({
        access_token: `agent-token-${seen.filter((entry) => entry.url.endsWith("/oauth2/token")).length}`,
        token_type: "Bearer",
        api_instance_url: AGENT_HOST
      });
    if (address.includes("/agents/") && address.endsWith("/sessions")) {
      // A token the API does not accept comes back as a 404 with an empty body.
      if (staleTokens > 0) {
        staleTokens -= 1;
        return new Response(null, { status: 404 });
      }
      sessions += 1;
      if (startStatus !== 200)
        return Response.json([{ errorCode: "X" }], { status: startStatus });
      return Response.json({
        sessionId: `session-${sessions}`,
        messages: [{ type: "Inform", message: "Hi there." }]
      });
    }
    if (address.endsWith("/messages")) {
      if (sendStatus !== 200) return Response.json({}, { status: sendStatus });
      if (slowMs) await new Promise((done) => setTimeout(done, slowMs));
      if (failure)
        return Response.json({
          messages: [
            {
              type: "Failure",
              code: "ACTION_FAILED",
              message: "",
              errors: [
                "Unfortunately a system error occurred. Please try again."
              ]
            }
          ]
        });
      return Response.json({
        messages: [{ type: "Inform", isContentSafe: true, message: reply }]
      });
    }
    if (init.method === "DELETE")
      return Response.json({ messages: [{ type: "SessionEnded" }] });
    return Response.json({}, { status: 404 });
  };
  return {
    seen,
    restore: () => {
      globalThis.fetch = original;
    }
  };
}

function post(body, { ip = "203.0.113.9", headers = {}, host = HOST } = {}) {
  return new Request(`${host}/ask`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "CF-Connecting-IP": ip,
      Origin: host,
      ...headers
    },
    body: JSON.stringify(body)
  });
}

async function call(request, environment) {
  const waits = [];
  const response = await ask({
    request,
    env: environment,
    waitUntil: (p) => waits.push(p)
  });
  await Promise.all(waits);
  return { response, body: await response.json() };
}

function fresh() {
  resetAgentToken();
  resetStore();
}

const skip = !sqlite && "node:sqlite is not available on this Node";

test("the switch is off unless FEATURE_ASK reads live on a production host", () => {
  const prod = new Request(`${HOST}/ask`);
  assert.equal(askOn(prod, {}), false);
  assert.equal(askOn(prod, { FEATURE_ASK: "recorded" }), false);
  assert.equal(askOn(prod, { FEATURE_ASK: "live" }), true);
  assert.equal(askOn(prod, { FEATURE_ASK: " LIVE " }), true);
  assert.equal(
    askOn(new Request("https://abc.ryanbumstead.pages.dev/ask"), {
      FEATURE_ASK: "live",
      PRODUCTION_HOSTS: "ryanbumstead.com"
    }),
    false
  );
  assert.deepEqual(askLimits({}), {
    visitorDaily: 15,
    siteDaily: 200,
    turnsPerSession: 8
  });
  assert.deepEqual(
    askLimits({
      ASK_VISITOR_DAILY: "3",
      ASK_SITE_DAILY: "x",
      ASK_TURNS_PER_SESSION: "-1"
    }),
    { visitorDaily: 3, siteDaily: 200, turnsPerSession: 8 }
  );
});

test("GET says on only when every setting a question needs is present", async () => {
  fresh();
  const read = async (environment) =>
    (
      await ask({ request: new Request(`${HOST}/ask`), env: environment })
    ).json();
  const missing = [
    "FEATURE_ASK",
    "SF_AGENT_DOMAIN",
    "SF_AGENT_CLIENT_ID",
    "SF_AGENT_CLIENT_SECRET",
    "SF_AGENT_ID",
    "IP_HASH_SALT",
    "TURNSTILE_SECRET",
    "ASK_DB"
  ];
  for (const name of missing)
    assert.deepEqual(
      await read(env({ [name]: undefined })),
      { state: "off" },
      `${name} missing`
    );
  assert.deepEqual(await read(env({ ASK_DB: {} })), { state: "off" });
  assert.deepEqual(await read(env({ PRODUCTION_HOSTS: "other.example" })), {
    state: "off"
  });
  assert.deepEqual(await read(env()), { state: "on" });
});

test("GET says off with the switch off, with no secrets, and on only with both", async () => {
  fresh();
  const read = async (environment) =>
    (
      await ask({ request: new Request(`${HOST}/ask`), env: environment })
    ).json();
  assert.deepEqual(await read({}), { state: "off" });
  assert.deepEqual(
    await read({ FEATURE_ASK: "live", PRODUCTION_HOSTS: "ryanbumstead.com" }),
    { state: "off" }
  );
  assert.deepEqual(await read(env({ FEATURE_ASK: "recorded" })), {
    state: "off"
  });
  assert.deepEqual(await read(env()), { state: "on" });
});

test("POST with the switch off answers off and calls nothing", async () => {
  fresh();
  const net = fakeNetwork();
  try {
    const { response, body } = await call(
      post({ action: "start", turnstileToken: "t", text: "hi" }),
      env({ FEATURE_ASK: undefined })
    );
    assert.equal(response.status, 503);
    assert.equal(body.state, "off");
    assert.equal(net.seen.length, 0);
  } finally {
    net.restore();
  }
});

test(
  "a cross site request, a non JSON body and an unknown action are refused before any call",
  { skip },
  async () => {
    fresh();
    const net = fakeNetwork();
    try {
      let result = await call(
        post(
          { action: "start", turnstileToken: "t", text: "hi" },
          { headers: { Origin: "https://evil.example" } }
        ),
        env()
      );
      assert.equal(result.response.status, 403);
      result = await call(
        post(
          { action: "start" },
          { headers: { "Sec-Fetch-Site": "cross-site" } }
        ),
        env()
      );
      assert.equal(result.response.status, 403);
      const plain = new Request(`${HOST}/ask`, {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: "{}"
      });
      result = await call(plain, env());
      assert.equal(result.response.status, 415);
      for (const type of ["application/json-seq", "application/jsonp"]) {
        result = await call(
          post({ action: "proxy" }, { headers: { "Content-Type": type } }),
          env()
        );
        assert.equal(result.response.status, 415, type);
      }
      for (const type of [
        "application/json",
        "Application/JSON; charset=utf-8",
        "application/json;charset=UTF-8"
      ])
        assert.equal(
          jsonType(
            new Request(`${HOST}/ask`, { headers: { "Content-Type": type } })
          ),
          true,
          type
        );
      result = await call(
        post({ action: "proxy", path: "/services/data" }),
        env()
      );
      assert.equal(result.response.status, 400);
      assert.equal(net.seen.length, 0);
      assert.equal(
        crossSite(new Request(`${HOST}/ask`, { headers: { Origin: HOST } })),
        false
      );
    } finally {
      net.restore();
    }
  }
);

test(
  "a start asks Turnstile, opens a session, asks once and returns an opaque handle",
  { skip },
  async () => {
    fresh();
    const net = fakeNetwork();
    try {
      const { response, body } = await call(
        post({
          action: "start",
          turnstileToken: "tok",
          text: "  What did you build?  "
        }),
        env()
      );
      assert.equal(response.status, 200);
      assert.equal(body.reply, "I led the GlassOps work.");
      assert.match(body.handle, /^[0-9a-f-]{36}$/);
      assert.equal(body.turnsLeft, 7);
      assert.ok(
        !JSON.stringify(body).includes("session-1"),
        "the agent session Id stays at the edge"
      );
      const urls = net.seen.map((entry) => entry.url);
      assert.ok(urls[0].includes("/turnstile/"));
      assert.ok(
        urls.some(
          (url) =>
            url === "https://example.my.salesforce.com/services/oauth2/token"
        )
      );
      const startCall = net.seen.find(
        (entry) =>
          entry.url ===
          `${AGENT_HOST}/einstein/ai-agent/v1/agents/0XxTEST/sessions`
      );
      const sent = JSON.parse(startCall.init.body);
      assert.equal(sent.bypassUser, true);
      assert.equal(sent.featureSupport, "Sync");
      assert.equal(
        sent.instanceConfig.endpoint,
        "https://example.my.salesforce.com"
      );
      const message = net.seen.find((entry) =>
        entry.url.endsWith("/sessions/session-1/messages")
      );
      assert.deepEqual(JSON.parse(message.init.body), {
        message: { sequenceId: 1, type: "Text", text: "What did you build?" }
      });
      assert.equal(message.init.headers.Authorization, "Bearer agent-token-1");
    } finally {
      net.restore();
    }
  }
);

test(
  "Turnstile failing or not set up gives the fallback and never reaches the agent",
  { skip },
  async () => {
    fresh();
    const net = fakeNetwork({ turnstile: false });
    try {
      let result = await call(
        post({ action: "start", turnstileToken: "tok", text: "hi" }),
        env()
      );
      assert.equal(result.response.status, 400);
      assert.equal(result.body.fallback, true);
      assert.equal(result.body.reason, "check");
      // A failed check says so, in the agent's voice, and is not the outage message.
      assert.equal(result.body.message, MESSAGES.check);
      assert.match(result.body.message, /couldn't confirm you're a person/);
      assert.match(result.body.message, /Try again/);
      assert.notEqual(MESSAGES.check, MESSAGES.fallback);
      result = await call(post({ action: "start", text: "hi" }), env());
      assert.equal(result.body.fallback, true);
      assert.equal(result.body.reason, "check");
      assert.equal(result.body.message, MESSAGES.check);
      result = await call(
        post({ action: "start", turnstileToken: "tok", text: "hi" }),
        env({ TURNSTILE_SECRET: undefined })
      );
      // With no Turnstile secret the edge is not ready, so it answers down before any check.
      assert.equal(result.response.status, 503);
      assert.equal(result.body.reason, "down");
      assert.equal(result.body.message, MESSAGES.fallback);
      assert.ok(net.seen.every((entry) => entry.url.includes("/turnstile/")));
      // Every message the agent's label can carry names me in the third person.
      for (const text of [MESSAGES.fallback, MESSAGES.check, REMOVED]) {
        assert.match(text, /Ryan/);
        assert.doesNotMatch(text, /\b(me|my)\b/i);
      }
    } finally {
      net.restore();
    }
  }
);

test(
  "the per visitor daily cap stops one visitor and leaves the next one and the site count alone",
  { skip },
  async () => {
    fresh();
    const net = fakeNetwork();
    const environment = env({ ASK_VISITOR_DAILY: "2", ASK_SITE_DAILY: "10" });
    try {
      for (let i = 0; i < 2; i += 1) {
        const { response } = await call(
          post({ action: "start", turnstileToken: "tok", text: `q${i}` }),
          environment
        );
        assert.equal(response.status, 200);
      }
      for (let i = 0; i < 3; i += 1) {
        const { response, body } = await call(
          post({ action: "start", turnstileToken: "tok", text: "again" }),
          environment
        );
        assert.equal(response.status, 429);
        assert.equal(body.fallback, true);
        assert.equal(body.reason, "limit");
      }
      const site = environment.ASK_DB.raw
        .prepare("SELECT n FROM ask_counts WHERE key = 'site'")
        .get();
      assert.equal(
        site.n,
        2,
        "a visitor at their cap never spends the site count"
      );
      const other = await call(
        post(
          { action: "start", turnstileToken: "tok", text: "hi" },
          { ip: "198.51.100.7" }
        ),
        environment
      );
      assert.equal(other.response.status, 200);
    } finally {
      net.restore();
    }
  }
);

test(
  "the site wide daily cap stops every visitor once reached and never counts the refused one",
  { skip },
  async () => {
    fresh();
    const net = fakeNetwork();
    const environment = env({ ASK_VISITOR_DAILY: "5", ASK_SITE_DAILY: "2" });
    try {
      assert.equal(
        (
          await call(
            post(
              { action: "start", turnstileToken: "t", text: "a" },
              { ip: "10.0.0.1" }
            ),
            environment
          )
        ).response.status,
        200
      );
      assert.equal(
        (
          await call(
            post(
              { action: "start", turnstileToken: "t", text: "b" },
              { ip: "10.0.0.2" }
            ),
            environment
          )
        ).response.status,
        200
      );
      const { response, body } = await call(
        post(
          { action: "start", turnstileToken: "t", text: "c" },
          { ip: "10.0.0.3" }
        ),
        environment
      );
      assert.equal(response.status, 429);
      assert.equal(body.reason, "limit");
      const visitors = environment.ASK_DB.raw
        .prepare("SELECT n FROM ask_counts WHERE key <> 'site'")
        .all()
        .map((row) => row.n);
      assert.deepEqual(
        visitors,
        [1, 1],
        "the refused visitor never gets a count, because the caps are read first"
      );
    } finally {
      net.restore();
    }
  }
);

test(
  "the store takes the last question once, even for two visitors at the same moment",
  { skip },
  async () => {
    fresh();
    const db = fakeD1();
    const limits = { visitorDaily: 5, siteDaily: 1, turnsPerSession: 8 };
    const results = await Promise.all([
      takeQuestion(db, "a", limits),
      takeQuestion(db, "b", limits)
    ]);
    assert.deepEqual(results.sort(), ["ok", "site"]);
    const visitors = db.raw
      .prepare("SELECT n FROM ask_counts WHERE key <> 'site' ORDER BY n")
      .all()
      .map((row) => row.n);
    assert.deepEqual(
      visitors,
      [0, 1],
      "the visitor the site cap refused is given their question back"
    );
    assert.equal(utcDay(Date.UTC(2026, 11, 7, 23, 59)), "2026-12-07");
  }
);

test(
  "a chat continues with the next sequence number, stops at its turn limit and only for its visitor",
  { skip },
  async () => {
    fresh();
    const net = fakeNetwork();
    const environment = env({ ASK_TURNS_PER_SESSION: "2" });
    try {
      const first = await call(
        post({ action: "start", turnstileToken: "t", text: "one" }),
        environment
      );
      const handle = first.body.handle;
      const second = await call(
        post({ action: "send", handle, text: "two" }),
        environment
      );
      assert.equal(second.response.status, 200);
      assert.equal(second.body.turnsLeft, 0);
      const sent = net.seen
        .filter((entry) => entry.url.endsWith("/messages"))
        .map((entry) => JSON.parse(entry.init.body).message.sequenceId);
      assert.deepEqual(sent, [1, 2]);
      const third = await call(
        post({ action: "send", handle, text: "three" }),
        environment
      );
      assert.equal(third.response.status, 409);
      assert.equal(third.body.restart, true);
      const stranger = await call(
        post(
          { action: "send", handle, text: "mine now" },
          { ip: "198.51.100.99" }
        ),
        environment
      );
      assert.equal(stranger.response.status, 409);
      const bogus = await call(
        post({ action: "send", handle: "not-a-handle", text: "x" }),
        environment
      );
      assert.equal(bogus.response.status, 400);
    } finally {
      net.restore();
    }
  }
);

/** A POST whose body is a stream of 1 KB pieces, counting how many pieces were read. */
function streamedPost(pieces, headers = {}) {
  const state = { pulled: 0 };
  const body = new ReadableStream(
    {
      pull(controller) {
        if (state.pulled >= pieces) return controller.close();
        state.pulled += 1;
        controller.enqueue(new TextEncoder().encode(" ".repeat(1024)));
      }
    },
    { highWaterMark: 0 }
  );
  const request = {
    method: "POST",
    url: `${HOST}/ask`,
    headers: new Headers({
      "Content-Type": "application/json",
      "CF-Connecting-IP": "203.0.113.9",
      Origin: HOST,
      ...headers
    }),
    body,
    text: () => {
      throw new Error("the whole body was read");
    }
  };
  return { request, state };
}

test(
  "a body over 4 KB is refused from its declared length, or as soon as the stream passes it",
  { skip },
  async () => {
    fresh();
    const net = fakeNetwork();
    try {
      const declared = streamedPost(8, { "Content-Length": "8192" });
      let result = await call(declared.request, env());
      assert.equal(result.response.status, 413);
      assert.equal(declared.state.pulled, 0, "nothing was read");
      const undeclared = streamedPost(64);
      result = await call(undeclared.request, env());
      assert.equal(result.response.status, 413);
      assert.ok(
        undeclared.state.pulled <= 6,
        `stopped after ${undeclared.state.pulled} of 64 pieces`
      );
      const understated = streamedPost(64, { "Content-Length": "10" });
      result = await call(understated.request, env());
      assert.equal(result.response.status, 413);
      assert.ok(understated.state.pulled <= 6);
      assert.equal(net.seen.length, 0);
    } finally {
      net.restore();
    }
  }
);

const chatRows = (environment) =>
  environment.ASK_DB.raw
    .prepare("SELECT turns, busy_until FROM ask_chats")
    .all()
    .map((row) => ({ ...row }));
const ended = (net) =>
  net.seen.filter((entry) => entry.init.method === "DELETE").length;
const sequenceIds = (net) =>
  net.seen
    .filter((entry) => entry.url.endsWith("/messages"))
    .map((entry) => JSON.parse(entry.init.body).message.sequenceId);

test(
  "a send from a visitor at their daily cap is refused and writes nothing",
  { skip },
  async () => {
    fresh();
    const net = fakeNetwork();
    const environment = env({ ASK_VISITOR_DAILY: "1" });
    try {
      const { body } = await call(
        post({ action: "start", turnstileToken: "t", text: "one" }),
        environment
      );
      const from = environment.ASK_DB.ran.length;
      for (let i = 0; i < 3; i += 1) {
        const refused = await call(
          post({ action: "send", handle: body.handle, text: "two" }),
          environment
        );
        assert.equal(refused.response.status, 429);
        assert.equal(refused.body.reason, "limit");
      }
      assert.deepEqual(writesSince(environment, from), []);
      assert.deepEqual(chatRows(environment), [{ turns: 1, busy_until: 0 }]);
      assert.deepEqual(sequenceIds(net), [1]);
    } finally {
      net.restore();
    }
  }
);

test(
  "with the site cap reached, a send and a new chat are refused and write nothing",
  { skip },
  async () => {
    fresh();
    const net = fakeNetwork();
    const environment = env({ ASK_VISITOR_DAILY: "5", ASK_SITE_DAILY: "1" });
    try {
      const { body } = await call(
        post({ action: "start", turnstileToken: "t", text: "one" }),
        environment
      );
      const from = environment.ASK_DB.ran.length;
      const send = await call(
        post({ action: "send", handle: body.handle, text: "two" }),
        environment
      );
      assert.equal(send.response.status, 429);
      assert.equal(send.body.reason, "limit");
      const start = await call(
        post(
          { action: "start", turnstileToken: "t", text: "hi" },
          { ip: "198.51.100.7" }
        ),
        environment
      );
      assert.equal(start.response.status, 429);
      assert.equal(start.body.reason, "limit");
      assert.deepEqual(writesSince(environment, from), []);
      assert.deepEqual(chatRows(environment), [{ turns: 1, busy_until: 0 }]);
    } finally {
      net.restore();
    }
  }
);

test(
  "a cap reached between the read and the write gives the turn back, and the next send reuses the sequence number",
  { skip },
  async () => {
    fresh();
    const net = fakeNetwork();
    const environment = env({ ASK_VISITOR_DAILY: "1" });
    // While blind is true the first read of the counts finds nothing, as it would for a
    // question that reached its cap just after the read.
    let blind = false;
    const prepare = environment.ASK_DB.prepare;
    environment.ASK_DB.prepare = (sql) =>
      blind && sql.startsWith("SELECT key, n FROM ask_counts")
        ? { bind: () => ({ all: async () => ({ results: [] }) }) }
        : prepare(sql);
    try {
      const { body } = await call(
        post({ action: "start", turnstileToken: "t", text: "one" }),
        environment
      );
      blind = true;
      const refused = await call(
        post({ action: "send", handle: body.handle, text: "two" }),
        environment
      );
      blind = false;
      assert.equal(refused.response.status, 429);
      assert.equal(refused.body.reason, "limit");
      assert.deepEqual(chatRows(environment), [{ turns: 1, busy_until: 0 }]);
      environment.ASK_VISITOR_DAILY = "5";
      const next = await call(
        post({ action: "send", handle: body.handle, text: "two" }),
        environment
      );
      assert.equal(next.response.status, 200);
      assert.equal(next.body.turnsLeft, 6);
      assert.deepEqual(sequenceIds(net), [1, 2]);
    } finally {
      net.restore();
    }
  }
);

test(
  "an agent failure on a send keeps both caps spent and ends the chat with its session",
  { skip },
  async () => {
    for (const trouble of [{ sendStatus: 500 }, { failure: true }]) {
      fresh();
      const environment = env();
      let net = fakeNetwork();
      let handle;
      try {
        handle = (
          await call(
            post({ action: "start", turnstileToken: "t", text: "one" }),
            environment
          )
        ).body.handle;
      } finally {
        net.restore();
      }
      net = fakeNetwork(trouble);
      try {
        const failed = await call(
          post({ action: "send", handle, text: "two" }),
          environment
        );
        assert.equal(failed.response.status, 503);
        assert.equal(failed.body.reason, "down");
        assert.equal(ended(net), 1, JSON.stringify(trouble));
        assert.deepEqual(chatRows(environment), []);
        const counts = environment.ASK_DB.raw
          .prepare("SELECT key, n FROM ask_counts ORDER BY key")
          .all()
          .map((row) => row.n);
        assert.deepEqual(counts, [2, 2], "both caps stay spent");
        const after = await call(
          post({ action: "send", handle, text: "three" }),
          environment
        );
        assert.equal(after.response.status, 409);
        assert.equal(after.body.restart, true);
      } finally {
        net.restore();
      }
    }
  }
);

test(
  "a chat that reaches its turn limit ends its agent session and its row goes",
  { skip },
  async () => {
    fresh();
    let net = fakeNetwork();
    let environment = env({ ASK_TURNS_PER_SESSION: "2" });
    try {
      const { body } = await call(
        post({ action: "start", turnstileToken: "t", text: "one" }),
        environment
      );
      const last = await call(
        post({ action: "send", handle: body.handle, text: "two" }),
        environment
      );
      assert.equal(last.response.status, 200);
      assert.equal(last.body.turnsLeft, 0);
      assert.equal(ended(net), 1);
      assert.deepEqual(chatRows(environment), []);
    } finally {
      net.restore();
    }
    // A row already at the limit, here because the limit was lowered, is closed on the next send.
    fresh();
    net = fakeNetwork();
    environment = env({ ASK_TURNS_PER_SESSION: "3" });
    try {
      const { body } = await call(
        post({ action: "start", turnstileToken: "t", text: "one" }),
        environment
      );
      await call(
        post({ action: "send", handle: body.handle, text: "two" }),
        environment
      );
      environment.ASK_TURNS_PER_SESSION = "2";
      const over = await call(
        post({ action: "send", handle: body.handle, text: "three" }),
        environment
      );
      assert.equal(over.response.status, 409);
      assert.equal(ended(net), 1);
      assert.deepEqual(chatRows(environment), []);
      assert.deepEqual(sequenceIds(net), [1, 2]);
    } finally {
      net.restore();
    }
    // A limit of one turn never keeps the chat.
    fresh();
    net = fakeNetwork();
    environment = env({ ASK_TURNS_PER_SESSION: "1" });
    try {
      const { body } = await call(
        post({ action: "start", turnstileToken: "t", text: "one" }),
        environment
      );
      assert.equal(body.turnsLeft, 0);
      assert.equal(ended(net), 1);
      assert.deepEqual(chatRows(environment), []);
    } finally {
      net.restore();
    }
  }
);

test(
  "end closes the agent session and forgets the chat",
  { skip },
  async () => {
    fresh();
    const net = fakeNetwork();
    const environment = env();
    try {
      const { body } = await call(
        post({ action: "start", turnstileToken: "t", text: "one" }),
        environment
      );
      const ended = await call(
        post({ action: "end", handle: body.handle }),
        environment
      );
      assert.deepEqual(ended.body, { ended: true });
      const del = net.seen.find((entry) => entry.init.method === "DELETE");
      assert.equal(
        del.url,
        `${AGENT_HOST}/einstein/ai-agent/v1/sessions/session-1`
      );
      assert.equal(del.init.headers["x-session-end-reason"], "UserRequest");
      const again = await call(
        post({ action: "send", handle: body.handle, text: "more" }),
        environment
      );
      assert.equal(again.response.status, 409);
    } finally {
      net.restore();
    }
  }
);

test(
  "the agent down, refusing or silent gives the fallback, and a lost session asks for a restart",
  { skip },
  async () => {
    fresh();
    let net = fakeNetwork({ startStatus: 500 });
    try {
      const { response, body } = await call(
        post({ action: "start", turnstileToken: "t", text: "one" }),
        env()
      );
      assert.equal(response.status, 503);
      assert.equal(body.fallback, true);
      assert.equal(body.reason, "down");
    } finally {
      net.restore();
    }
    fresh();
    net = fakeNetwork({ reply: "" });
    try {
      const { body } = await call(
        post({ action: "start", turnstileToken: "t", text: "one" }),
        env()
      );
      assert.equal(body.fallback, true);
      assert.ok(
        net.seen.some((entry) => entry.init.method === "DELETE"),
        "a session opened for a failed start is ended"
      );
    } finally {
      net.restore();
    }
    fresh();
    const environment = env();
    net = fakeNetwork();
    let handle;
    try {
      handle = (
        await call(
          post({ action: "start", turnstileToken: "t", text: "one" }),
          environment
        )
      ).body.handle;
    } finally {
      net.restore();
    }
    net = fakeNetwork({ sendStatus: 404 });
    try {
      const { response, body } = await call(
        post({ action: "send", handle, text: "two" }),
        environment
      );
      assert.equal(response.status, 409);
      assert.equal(body.restart, true);
    } finally {
      net.restore();
    }
  }
);

test("no store, no secrets or no salt gives the fallback, never an uncapped call", async () => {
  fresh();
  const net = fakeNetwork();
  try {
    for (const environment of [
      { ...BASE_ENV },
      { ...BASE_ENV, ASK_DB: {}, SF_AGENT_ID: undefined },
      {
        ...BASE_ENV,
        ASK_DB: { prepare() {}, batch() {} },
        IP_HASH_SALT: undefined
      }
    ]) {
      const { response, body } = await call(
        post({ action: "start", turnstileToken: "t", text: "hi" }),
        environment
      );
      assert.equal(response.status, 503);
      assert.equal(body.fallback, true);
    }
    assert.equal(net.seen.length, 0);
  } finally {
    net.restore();
  }
});

test("a store that throws gives the fallback", async () => {
  fresh();
  const net = fakeNetwork();
  const broken = {
    prepare: () => ({
      bind: () => ({
        first: async () => {
          throw new Error("d1 down");
        }
      })
    }),
    batch: async () => {
      throw new Error("d1 down");
    }
  };
  try {
    const { response, body } = await call(
      post({ action: "start", turnstileToken: "t", text: "hi" }),
      { ...BASE_ENV, ASK_DB: broken }
    );
    assert.equal(response.status, 503);
    assert.equal(body.fallback, true);
    assert.ok(!net.seen.some((entry) => entry.url.includes("/sessions")));
  } finally {
    net.restore();
  }
});

test("the reply guard removes every email and phone format and nothing else", () => {
  const leaks = [
    "ryan@example.com",
    "Ryan.Bumstead+jobs@sub.example.co.uk",
    "ryan (at) example (dot) com",
    "ryan[at]example[dot]com",
    "mailto:ryan@example.com",
    "tel:+15551234567",
    "(555) 123-4567",
    "555-123-4567",
    "555.123.4567",
    "555 123 4567",
    "1-555-123-4567",
    "+1 555 123 4567",
    "+44 20 7946 0958",
    "+61 (0)2 9876 5432",
    "5551234567",
    "555-1234"
  ];
  for (const leak of leaks) {
    const { text, removed } = scrubReply(
      `You can reach me at ${leak} any time.`
    );
    assert.ok(removed >= 1, `${leak} was found`);
    assert.ok(
      !/\d{3}.?\d{4}/.test(text) &&
        !text.includes("@") &&
        !/\(at\)|\[at\]/.test(text),
      `${leak} left: ${text}`
    );
    assert.ok(text.includes(REMOVED));
  }
  const keep =
    "I worked at Salesforce.com from 2019-2024, ran 1,722 Apex tests and 15,000 API calls a day on org 00D5e00000ABCDE in 2026.";
  assert.deepEqual(scrubReply(keep), { text: keep, removed: 0 });
  assert.equal(
    scrubReply("Email ryan@example.com or call 555-123-4567.").text,
    `Email ${REMOVED} or call ${REMOVED}.`
  );
  assert.ok(scrubReply("x".repeat(5000)).text.length <= 4000);
});

const ZW = "\u200B";

test("the reply guard sees through disguised addresses and numbers", () => {
  const disguised = [
    `jane${ZW}@example.com`,
    `ja${ZW}ne@exam${ZW}ple.com`,
    "jane\uFF20example.com",
    "jane%40example.com",
    "**jane**@example.com",
    "jane at example dot com",
    "jane (at) example dot com",
    "jane AT example DOT com",
    "jane {at} example {dot} com",
    "jane <at> example <dot> co <dot> uk",
    "555\u2013123\u20134567",
    "555\u2014123\u20144567",
    "555\u2212123\u22124567",
    [..."5551234567"].join(ZW),
    `555-12${ZW}3-4567`,
    "\uFF15\uFF15\uFF15-123-4567",
    "020 7946 0958",
    "555 1234",
    "5551234",
    "five five five 123 4567",
    "555-one-two-three-4567",
    "5five5-123-4567",
    "five five five, one two three, four five six seven",
    "555/123/4567",
    "+1 (555) 123-4567"
  ];
  for (const leak of disguised) {
    const { text, removed } = scrubReply(`Reach me on ${leak} today.`);
    assert.ok(removed >= 1, `${JSON.stringify(leak)} was found`);
    assert.equal(text, `Reach me on ${REMOVED} today.`, JSON.stringify(leak));
  }
});

/** Each pair: a leak that must go, and an ordinary sentence close to it that must stay. */
const GAP_CASES = {
  "line breaks inside a number": [
    ["555\n867\n5309", "555 867\n\n5309", "555\r\n867-5309"],
    ["I ran 36 deploys\nin 2026.", "Chapter 3\n\nPage 12"]
  ],
  "commas and other marks between groups": [
    [
      "555, 867, 5309",
      "555,867,5309",
      "555_867_5309",
      "555\u00B7867\u00B75309",
      "555\u2022867\u20225309",
      "555|867|5309",
      "555~867~5309",
      "555:867:5309",
      "555 - 867 - 5309"
    ],
    [
      "I have 1,722 Apex tests and 1,722,341 rows.",
      "It was built on Nov 18, 2026, 7:27 PM EST.",
      "Headings at 32, 24, 22, 20, 18 and 16 px.",
      "Scores 100, 100, 100 on three runs.",
      "Medians 1.85, 2.22, 2.34 seconds.",
      "Phase 8 - 2027-2028 is designed.",
      "I shipped in 2019, 2020 and 2021.",
      "Shown as 2026-10-24 12:06 UTC (8:06 AM EDT).",
      "Measured on 2026-10-22: 141 ms."
    ]
  ],
  "digits from other scripts": [
    [
      "\u0665\u0665\u0665\u0668\u0666\u0667\u0665\u0663\u0660\u0669",
      "\u096B\u096B\u096B\u096E\u096C\u096D\u096B\u0969\u0966\u096F",
      "\u09EB\u09EB\u09EB-\u09EE\u09EC\u09ED-\u09EB\u09E9\u09E6\u09EF"
    ],
    ["\u0665\u0665 tests passed", "Page \u096B\u096B"]
  ],
  "addresses with letters outside ASCII": [
    [
      "j\u0430ne@ex\u0430mple.com",
      "jane@b\u00FCcher.de",
      "\u0436\u0435\u043D\u044F@\u043F\u0440\u0438\u043C\u0435\u0440.\u0440\u0444"
    ],
    [
      "I read b\u00FCcher.de and \u043F\u0440\u0438\u043C\u0435\u0440.\u0440\u0444 for fun."
    ]
  ],
  "bracketed and spaced dots": [
    [
      "jane@example[.]com",
      "jane@example(.)com",
      "jane@example{.}com",
      "jane @ example . com"
    ],
    ["Email me @ the office. Then call.", "See example . com style notes."]
  ],
  "HTML character references": [
    [
      "jane&#64;example.com",
      "jane&#x40;example.com",
      "jane&commat;example.com",
      "jane@example&#46;com",
      "jane@example&period;com",
      "555&#45;867&#45;5309"
    ],
    ["Salt &amp; pepper, 3 &lt; 4."]
  ],
  "version and year holes": [
    ["555.867.530.9", "1999 2012 2034", "20.7946.0958"],
    [
      "API 65.0, release 1.5.0, 12.6.1, 4.156.2 and Windows 10.0.26300.",
      "From 2019 2024 I led it."
    ]
  ]
};

for (const [name, [leaks, keeps]] of Object.entries(GAP_CASES)) {
  test(`the reply guard closes the gap for ${name}, both ways`, () => {
    for (const leak of leaks) {
      const { text, removed } = scrubReply(`Reach me on ${leak} today.`);
      assert.ok(removed >= 1, `${JSON.stringify(leak)} was found`);
      assert.equal(text, `Reach me on ${REMOVED} today.`, JSON.stringify(leak));
    }
    for (const keep of keeps)
      assert.deepEqual(
        scrubReply(keep),
        { text: cleanText(keep), removed: 0 },
        JSON.stringify(keep)
      );
  });
}

test("digits split by ordinary words come through, as the header says", () => {
  assert.equal(scrubReply("555 then 867 then 5309").removed, 0);
});

test("a huge reply is cut before cleaning and the work stays linear", () => {
  assert.equal(MAX_RAW_REPLY_CHARS, 8000);
  const shapes = {
    "a.": "a.".repeat(50000),
    "1 and fifty hyphens": ("1" + "-".repeat(50)).repeat(1961),
    spaces: "a" + " ".repeat(100000) + "at",
    digits: "1".repeat(100000),
    "at signs": "@".repeat(100000),
    "digit words": "five ".repeat(20000),
    "dotted labels": "jane@" + "ab.".repeat(34000)
  };
  for (const [name, text] of Object.entries(shapes)) {
    assert.ok(text.length >= 100000, name);
    const started = performance.now();
    const result = scrubReply(text);
    const took = performance.now() - started;
    assert.ok(took < 250, `${name} took ${took.toFixed(1)} ms`);
    assert.ok(result.text.length <= MAX_REPLY_CHARS, name);
  }
  // A number broken by the cut does not slip through as a short part.
  const hidden = `${ZW.repeat(7990)}5558675309 and then ${"x".repeat(3000)}`;
  assert.ok(!/\d{3}/.test(scrubReply(hidden).text));
});

test("an over long answer ends at a whole line and says there was more", () => {
  const line =
    "- One project, told as a single whole thought from start to finish.";
  const tail = "\n\n" + CUT_NOTE;
  const body = (text) => {
    assert.ok(text.length <= MAX_REPLY_CHARS, "fits the limit");
    assert.ok(text.endsWith(tail), "ends with the note");
    assert.ok(!text.includes("…"), "no ellipsis");
    return text.slice(0, -tail.length);
  };

  // Lines: every line kept is a whole one. The longer answer is cut raw first.
  for (const count of [100, 200]) {
    const text = Array(count).fill(line).join("\n");
    assert.equal(text.length > MAX_RAW_REPLY_CHARS, count === 200);
    const kept = body(scrubReply(text).text).split("\n");
    assert.ok(kept.length > 30, count + " lines keep most of the room");
    for (const one of kept) assert.equal(one, line);
  }

  // One long paragraph ends at a whole sentence, and one long sentence at a whole word.
  const sentence = "This sentence is whole.";
  const paragraph = body(scrubReply(Array(300).fill(sentence).join(" ")).text);
  assert.ok(paragraph.endsWith(sentence));
  assert.equal(paragraph.length % (sentence.length + 1), sentence.length);
  const words = body(scrubReply(Array(1500).fill("word").join(" ")).text);
  assert.ok(words.endsWith(" word"));
  assert.ok(words.length > MAX_REPLY_CHARS / 2);

  // Nothing to break on still fits, and a short first line is never all that is left.
  body(scrubReply("x".repeat(5000)).text);
  const lead = body(
    scrubReply("Short lead in.\n" + "word ".repeat(1500)).text
  );
  assert.ok(lead.length > MAX_REPLY_CHARS / 2);

  // An answer that fits is sent as written, and the note keeps the agent's voice.
  const fits = Array(50).fill(line).join("\n");
  assert.deepEqual(scrubReply(fits), { text: fits, removed: 0 });
  assert.doesNotMatch(CUT_NOTE, /\b(me|my)\b/i);
});

test("the reply guard leaves counts, years, Ids, versions and plain prose alone", () => {
  const keeps = [
    "I worked at Salesforce.com for six years.",
    "Write to jane at example.com is not an address I give out.",
    "From 2019 to 2024 I led the platform team.",
    "I led it 2019-2024 and again 2025\u20132026.",
    "Released in 2019, 2020 and 2021.",
    "It ran 1,722 Apex tests and moved 15,000 records.",
    "14,693 of 15,000 rows loaded on the first pass.",
    "Over 1,000,000 rows a night.",
    "Account 001Dn00000AbCdEfGHI sits in org 00D5e00000ABCDE.",
    "There were 36 production deploys in 2026.",
    "It runs on version 4.156.2 of the tool and API 62.0.",
    "The cutover was on 2026-12-07, or 12/07/2026 in US form.",
    "I ran two or three pilots with one of the five teams.",
    "Seven of the nine stories shipped in sprint 12.",
    "I made 36 production deploys and keep 2,047 Jest tests.",
    // Real page text from the fixture build, every number in it kept.
    "This section was read from my Salesforce records when the site was built, on Nov 18, 2026, 7:27 PM EST (Nov 19, 2026, 12:27 AM UTC). Each build reads them through an allowlisted API, after every change and every 6 hours.",
    "Cloudflare site: 100 on all 18 runs of the production audit of 2026-11-12, six routes. Salesforce site: 100 on every run on a scratch copy, a separate result ( ). The manual audit of 2026-10-29 found gaps Lighthouse does not score, fixed and re-audited on a scratch copy on 2026-10-30 (SAS Appendix G.6)",
    "Environment. Lighthouse CI 0.15.1 running Lighthouse 12.6.1 against https://ryanbumstead.com , on 2026-11-12 (01:55 to 01:59 UTC on 2026-11-13), after the merge of the pull request that fixed the site's accessibility and the audit route. It used config/lighthouserc.cjs , which sets no preset, so Lighthouse's default mobile emulation applied, read from each report's settings: form factor mobile, a 412 by 823 screen at device scale 1.75, the emulated device Moto G Power (2022), and simulated throttling (round trip 150 ms, throughput 1638.4 Kbps, CPU slowdown 4x). Three runs per route, six routes, 18 runs.",
    "The style audits of 2026-11-15 found the same role drawn several ways: five pressed looks for toggles, two tab looks, section headings at 32, 24, 22, 20, 18 and 16 px, panels at 4, 12 and 16 px with and without a shadow, and three pill shapes.",
    "Accepted. Amended 2026-10-01, 2026-10-21 and 2026-10-28 (see below). The 2026-10-28 amendment corrects the Context and Rationale."
  ];
  // The answer comes back folded, so the en dash in one range reads as a hyphen.
  for (const keep of keeps)
    assert.deepEqual(
      scrubReply(keep),
      { text: cleanText(keep), removed: 0 },
      keep
    );
});

test("the reply guard folds disguises before it matches", () => {
  assert.equal(cleanText(`a${ZW}b\u202Ec\uFEFFd`), "abcd");
  assert.equal(cleanText("\uFF41\uFF20\uFF42"), "a@b");
  assert.equal(cleanText("1\u20102\u20133\u20144\u22125"), "1-2-3-4-5");
  assert.equal(cleanText("a%40b"), "a@b");
  assert.equal(cleanText("a\u00A0b"), "a b");
});

test("questions are cleaned and held to the length limit", () => {
  assert.equal(cleanQuestion("  a\u0000b \n c  "), "ab c");
  assert.equal(cleanQuestion(""), null);
  assert.equal(cleanQuestion(42), null);
  assert.equal(
    cleanQuestion("x".repeat(MAX_QUESTION_CHARS)).length,
    MAX_QUESTION_CHARS
  );
  assert.equal(cleanQuestion("x".repeat(MAX_QUESTION_CHARS + 1)), null);
  assert.equal(
    cleanQuestion(`What${ZW} does\u202E the \uFF21sk do\u2014today?`),
    "What does the Ask do-today?"
  );
  assert.equal(cleanQuestion(ZW.repeat(20)), null);
});

test("only safe Inform messages make the answer", () => {
  assert.equal(
    informText({
      messages: [
        { type: "Inform", message: "A" },
        { type: "ProgressIndicator", message: "B" },
        { type: "Inform", isContentSafe: false, message: "C" },
        { type: "Inform", message: "D" }
      ]
    }),
    "A\n\nD"
  );
  assert.equal(informText(null), "");
});

test("the edge function source names no org, instance or secret", async () => {
  const fs = await import("node:fs");
  const files = [
    "../functions/ask/index.js",
    "../functions/_lib/ask/agent-api.js",
    "../functions/_lib/ask/store.js",
    "../functions/_lib/ask/guard.js",
    "../functions/_lib/ask/settings.js"
  ];
  for (const file of files) {
    const text = fs.readFileSync(new URL(file, import.meta.url), "utf8");
    assert.ok(!/00D[A-Za-z0-9]{12}/.test(text), `${file} names an org Id`);
    assert.ok(
      !/[a-z0-9-]+\.my\.salesforce\.com/i.test(
        text.replace(/<name>\.my\.salesforce\.com/g, "")
      ),
      `${file} names an instance`
    );
    assert.ok(!/0Xx[A-Za-z0-9]{12}/.test(text), `${file} names an agent Id`);
  }
});

test(
  "a Failure message in a 200 is a failed answer, never a reply",
  { skip },
  async () => {
    fresh();
    const net = fakeNetwork({ failure: true });
    try {
      const { response, body } = await call(
        post({ action: "start", turnstileToken: "t", text: "one" }),
        env()
      );
      assert.equal(response.status, 503);
      assert.equal(body.fallback, true);
      assert.ok(!JSON.stringify(body).includes("system error"));
    } finally {
      net.restore();
    }
  }
);

test(
  "a 404 from a stale token is asked again once with a fresh token",
  { skip },
  async () => {
    fresh();
    const net = fakeNetwork({ staleTokens: 1 });
    try {
      const { response } = await call(
        post({ action: "start", turnstileToken: "t", text: "one" }),
        env()
      );
      assert.equal(response.status, 200);
      const tokens = net.seen.filter((entry) =>
        entry.url.endsWith("/oauth2/token")
      );
      assert.equal(tokens.length, 2);
    } finally {
      net.restore();
    }
    fresh();
    const again = fakeNetwork({ staleTokens: 5 });
    try {
      const { body } = await call(
        post({ action: "start", turnstileToken: "t", text: "one" }),
        env()
      );
      assert.equal(
        body.fallback,
        true,
        "an agent with no active version gives the fallback"
      );
    } finally {
      again.restore();
    }
  }
);

test(
  "one message at a time on a chat: a second at once is told to wait",
  { skip },
  async () => {
    fresh();
    const environment = env();
    let net = fakeNetwork();
    let handle;
    try {
      handle = (
        await call(
          post({ action: "start", turnstileToken: "t", text: "one" }),
          environment
        )
      ).body.handle;
    } finally {
      net.restore();
    }
    net = fakeNetwork({ slowMs: 30 });
    try {
      const [first, second] = await Promise.all([
        call(post({ action: "send", handle, text: "two" }), environment),
        call(post({ action: "send", handle, text: "three" }), environment)
      ]);
      const statuses = [first.response.status, second.response.status].sort();
      assert.deepEqual(statuses, [200, 423]);
      const third = await call(
        post({ action: "send", handle, text: "four" }),
        environment
      );
      assert.equal(
        third.response.status,
        200,
        "the chat is free again after the answer"
      );
      const sent = net.seen
        .filter((entry) => entry.url.endsWith("/messages"))
        .map((entry) => JSON.parse(entry.init.body).message.sequenceId);
      assert.deepEqual(sent, [2, 3]);
    } finally {
      net.restore();
    }
  }
);

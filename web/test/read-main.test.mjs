import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { builtinModules } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  UNFILTERED_NAMES,
  allowedCalls,
  checkMainRequest,
  isSingleQuery,
  namesUnfiltered,
  runMain,
  unshownRoles
} from "../build/read-main.mjs";
import { UNEXPORTED_QUERIES, graphqlQueries } from "../build/plan.mjs";
import { VERIFIED_OBJECTS } from "../build/verified.mjs";

// GlassOps runs read-main.mjs under a read PERMIT for the production build. These tests pin that
// it runs only allowlisted calls and queries, writes no unverified item to the file or the log,
// leaves no results file when anything fails, and needs no installed package.

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO = path.resolve(WEB, "..");
const CALLS = allowedCalls();
const QUERY =
  "query A { uiapi { query { Skill__c { edges { node { Id } } } } } }";
const SECRET = "UNVERIFIED-SECRET";

function item(id, verified, text) {
  return {
    id,
    type: "skill",
    text,
    tags: ["one"],
    priority: 1,
    verified,
    visibility: "public"
  };
}

function snapshot(items) {
  return {
    version: 1,
    generatedAt: "2026-12-01T00:00:00.000Z",
    owner: { name: "A Person", currentEmployer: "Acme" },
    roles: [{ id: "r1", employer: "Acme", title: "Architect", current: true }],
    items
  };
}

const GOOD = () =>
  snapshot([
    item("a1", true, "Verified text"),
    item("a2", false, `${SECRET} text`)
  ]);

function fakeApi({
  docs = [{ key: "sas" }],
  fail = [],
  notServed = [],
  snap = GOOD(),
  header = { title: "Architect", employer: "Acme" }
} = {}) {
  return {
    async exportCall(connection, call, params) {
      if (fail.includes(call))
        throw new Error(`Export of ${call} failed (HTTP 500)`);
      if (notServed.includes(call))
        throw new Error("NOT_ALLOWED: Unknown call.");
      if (call === "SourceController.getDocs") return docs;
      if (call === "ResumeSnapshotService.getSnapshot") return snap;
      if (call === "ResumeController.getHeader") return header;
      return { call, params };
    },
    async graphqlCall() {
      return {
        data: {
          uiapi: {
            query: {
              Skill__c: {
                edges: [{ node: { Id: "keep" } }, { node: { Id: "drop" } }]
              }
            }
          }
        },
        errors: []
      };
    },
    async unverifiedIds() {
      return new Set(["drop"]);
    }
  };
}

function setup(t, request) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "read-main-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const requestFile = path.join(dir, "request.json");
  fs.writeFileSync(
    requestFile,
    typeof request === "string" ? request : JSON.stringify(request)
  );
  const results = path.join(dir, "op.site-export.out", "results.json");
  const lines = [];
  const log = {
    log: (line) => lines.push(line),
    error: (line) => lines.push(line)
  };
  const run = (api, orgId = "00D000000000001") =>
    runMain([requestFile, results], {
      signIn: () => ({ orgId }),
      api,
      calls: CALLS,
      log
    });
  return { dir, requestFile, results, lines, run, log };
}

const REQUEST = {
  version: 1,
  expandDocs: true,
  reads: [
    { call: "ResumeController.getHeader" },
    { call: "SourceController.getDocs" },
    { call: "graphql", query: QUERY }
  ]
};

test("every read and document is in the results, and no unverified item or row is", async (t) => {
  const { results, lines, run } = setup(t, REQUEST);
  assert.equal(await run(fakeApi()), 0);
  const text = fs.readFileSync(results, "utf8");
  const output = JSON.parse(text);
  assert.deepEqual(Object.keys(output), [
    "version",
    "orgId",
    "readAt",
    "results",
    "snapshot"
  ]);
  assert.equal(output.orgId, "00D000000000001");
  assert.ok(!Number.isNaN(Date.parse(output.readAt)));
  const keys = Object.keys(output.results);
  assert.equal(keys.length, 4);
  for (const key of [
    "ResumeController.getHeader",
    "SourceController.getDocs",
    'SourceController.getDoc|{"docKey":"sas"}'
  ]) {
    assert.ok(keys.includes(key), key);
  }
  const graphql =
    output.results[keys.find((key) => key.startsWith("graphql|"))];
  assert.deepEqual(graphql.data.uiapi.query.Skill__c.edges, [
    { node: { Id: "keep" } }
  ]);
  assert.deepEqual(
    output.snapshot.items.map((entry) => entry.id),
    ["a1"]
  );
  assert.ok(!text.includes(SECRET));
  assert.ok(!lines.join("\n").includes(SECRET));
  assert.ok(!lines.join("\n").includes("Verified text"));
  assert.match(
    lines[0],
    /4 read, 1 of them documents\. Resume snapshot: 1 items kept, 1 dropped, 0 roles dropped\./
  );
});

test("a role with only unverified bullets is dropped, and the current role stays", async (t) => {
  const hidden = {
    id: "HIDDEN-ROLE-ID",
    employer: "HIDDEN-EMPLOYER",
    title: "HIDDEN-TITLE",
    start: "2019-01-01",
    end: "2020-01-01",
    current: false
  };
  const snap = snapshot([
    item("a1", true, "Verified text"),
    {
      ...item("a2", false, `${SECRET} text`),
      type: "bullet",
      roleId: hidden.id
    }
  ]);
  snap.roles.push(hidden);
  const { results, lines, run } = setup(t, REQUEST);
  assert.equal(await run(fakeApi({ snap })), 0);
  const text = fs.readFileSync(results, "utf8");
  const said = lines.join("\n");
  for (const value of [SECRET, hidden.id, hidden.employer, hidden.title]) {
    assert.ok(!text.includes(value), value);
    assert.ok(!said.includes(value), value);
  }
  // The current role has no kept bullet and stays.
  assert.deepEqual(
    JSON.parse(text).snapshot.roles.map((role) => role.id),
    ["r1"]
  );
  assert.match(said, /1 items kept, 1 dropped, 1 roles dropped\./);
});

test("a failed, unserved or unreadable read leaves no results file, not even an old one", async (t) => {
  const failures = [
    fakeApi({ fail: ["ResumeController.getHeader"] }),
    fakeApi({ fail: ["SourceController.getDoc"] }),
    fakeApi({ notServed: ["ResumeController.getHeader"] }),
    fakeApi({ fail: ["ResumeSnapshotService.getSnapshot"] }),
    fakeApi({ docs: [{ key: "../x" }] }),
    fakeApi({ snap: snapshot([item("a2", false, `${SECRET} text`)]) })
  ];
  for (const api of failures) {
    const { results, lines, run } = setup(t, REQUEST);
    fs.mkdirSync(path.dirname(results), { recursive: true });
    fs.writeFileSync(results, "old");
    assert.equal(await run(api), 1, lines.join("\n"));
    assert.equal(fs.existsSync(results), false);
    assert.ok(!lines.join("\n").includes(SECRET));
  }
});

test("a role is shown only when one record holds its title and its employer", () => {
  const role = { title: 'The "Lead" & Architect', employer: "Acme" };
  const title = ' The "Lead" &amp; Architect ';
  const shown = [
    { a: { work: [{ title, employer: "Acme " }] } },
    { a: [{ title, company: { name: "Acme" } }] },
    { a: { employer: "Acme", position: { title } } }
  ];
  for (const results of shown) {
    assert.deepEqual(unshownRoles([role], results), []);
  }
  const hidden = [
    // Part of a longer string is not the role.
    { a: { title: `Was ${role.title}`, employer: "Acme" } },
    { a: { title, employer: "Acme Holdings" } },
    // Two records of one list, or two reads, are not one record.
    { a: { work: [{ title }, { employer: "Acme" }] } },
    { a: { headline: title, work: [{ employer: "Acme" }] } },
    { a: { title }, b: { employer: "Acme" } },
    // A key is not something a page shows.
    { a: { [role.title]: "Acme" } }
  ];
  for (const results of hidden) {
    assert.deepEqual(unshownRoles([role], results), [role]);
  }
  const alone = { title: role.title, employer: null };
  assert.deepEqual(unshownRoles([alone], { a: { title } }), []);
  assert.deepEqual(unshownRoles([alone], { a: { text: `${title}s` } }), [
    alone
  ]);
});

test("the fixture reads show every role of the fixture snapshot", () => {
  const fixture = (name) =>
    JSON.parse(fs.readFileSync(path.join(WEB, "fixtures", name), "utf8"));
  const { roles } = fixture("resume-snapshot.json");
  assert.equal(roles.length, 11);
  assert.deepEqual(unshownRoles(roles, fixture("reads.json")), []);
});

test("every query the site plans today is accepted", () => {
  const lwc = path.join(REPO, "packages/portfolio-site/main/default/lwc");
  const written = fs
    .readdirSync(lwc, { recursive: true })
    .filter((file) => file.endsWith(".js") && !file.includes("__tests__"))
    .flatMap((file) =>
      graphqlQueries(fs.readFileSync(path.join(lwc, file), "utf8"))
    )
    .filter((query) => !UNEXPORTED_QUERIES.has(query.name))
    .map((query) => query.text);
  const filed = Object.keys(
    JSON.parse(fs.readFileSync(path.join(WEB, "fixtures/reads.json"), "utf8"))
  )
    .filter((key) => key.startsWith("graphql|"))
    .map((key) => JSON.parse(key.slice("graphql|".length)).query);
  assert.ok(written.length >= 4 && filed.length >= 4);
  for (const query of [...written, ...filed]) {
    assert.ok(isSingleQuery(query), query);
    assert.ok(!namesUnfiltered(query), query);
  }
});

test("a query that names rows this read cannot filter is refused", () => {
  // Every object with a verified tick is filtered or refused. Testimonials carry no tick.
  const packages = path.join(REPO, "packages");
  const wanted = new Set(["Testimonial__c", "Testimonials__r"]);
  for (const entry of fs.readdirSync(packages, { recursive: true })) {
    const file = String(entry);
    if (path.basename(file) !== "Is_Verified__c.field-meta.xml") continue;
    const object = file.split(path.sep).at(-3);
    if (VERIFIED_OBJECTS.includes(object)) continue;
    wanted.add(object);
    const fields = path.join(packages, path.dirname(file));
    for (const field of fs.readdirSync(fields)) {
      const xml = fs.readFileSync(path.join(fields, field), "utf8");
      const child = xml.match(/<relationshipName>(\w+)<\/relationshipName>/);
      if (child) wanted.add(`${child[1]}__r`);
    }
  }
  assert.deepEqual([...wanted].sort(), [...UNFILTERED_NAMES].sort());

  const ask = (selection) => ({
    version: 1,
    expandDocs: false,
    reads: [
      {
        call: "graphql",
        query: `query{uiapi{query{${selection}{edges{node{Id}}}}}}`
      }
    ]
  });
  for (const name of UNFILTERED_NAMES) {
    for (const selection of [
      name,
      `a:${name}`,
      `${name.toUpperCase()}(first:1)`
    ]) {
      const { request, problems } = checkMainRequest(ask(selection), CALLS);
      assert.equal(request, null, selection);
      assert.deepEqual(problems, [
        "reads[0] asks for rows this read cannot filter"
      ]);
    }
  }
  assert.ok(checkMainRequest(ask("Skill__c"), CALLS).request);
  // A name inside a comment or a string is not a name.
  assert.ok(!namesUnfiltered('{ a(t: "Testimonial__c") } # Testimonial__c'));
});

test("only a document that is one query passes", () => {
  const accepted = [
    "{ a }",
    "query { a }",
    '\uFEFF# mutation M\r\n,query A($p: T = {x: "}"}) @d(a: [1]) { a(w: "mutation {") } # }',
    'query { a(t: """ } mutation M { \\""" """) }'
  ];
  for (const text of accepted) assert.ok(isSingleQuery(text), text);
  const refused = [
    "mutation M { uiapi { x } }",
    "#\rmutation M\n{ uiapi { x } }",
    "query A{a} mutation M{b}",
    "{a} mutation M{b}",
    "{a} {b}",
    "query A { a } x",
    "subscription { a }",
    "query A { a } fragment F on T { b }",
    "fragment F on T { b } query A { ...F }",
    "query A { a ",
    "query A { a } }",
    "query A { a(x: ] }",
    'query A { a(x: "}) }',
    'query A { a(x: """ ) }',
    'query A { a(x: "\r") }',
    "query A",
    ""
  ];
  for (const text of refused) {
    assert.ok(!isSingleQuery(text), JSON.stringify(text));
  }
});

test("a mutation behind a comment is refused before sign in and not printed", async (t) => {
  const request = {
    version: 1,
    expandDocs: false,
    reads: [{ call: "graphql", query: "#\rmutation PLANTED\n{ uiapi { x } }" }]
  };
  const { requestFile, results, lines, log } = setup(t, request);
  const signIn = () => assert.fail("signed in for a refused request");
  assert.equal(
    await runMain([requestFile, results], { signIn, calls: CALLS, log }),
    2
  );
  assert.equal(fs.existsSync(results), false);
  assert.ok(!lines.join("\n").includes("PLANTED"));
});

test("no error from the org or the sign in reaches the log", async (t) => {
  const planted = "00DPLANTED!token.value";
  const thrower = (message, extra) => async () => {
    throw Object.assign(new Error(message), extra);
  };
  const header = `Export of ResumeController.getHeader {"p":"${planted}"} failed`;
  const only = (call) => ({ ...REQUEST, expandDocs: false, reads: [call] });
  const headerRead = only({ call: "ResumeController.getHeader" });
  const graphqlRead = only({ call: "graphql", query: QUERY });
  const cases = [
    [
      headerRead,
      { exportCall: thrower(`${header} (APEX_ERROR: ${planted})`) },
      "Reading ResumeController.getHeader failed (APEX_ERROR)."
    ],
    [
      headerRead,
      { exportCall: thrower(`${header} (HTTP 503)`) },
      "Reading ResumeController.getHeader failed (HTTP 503)."
    ],
    [
      headerRead,
      { exportCall: thrower(planted, { cause: { code: "ECONNRESET" } }) },
      "Reading ResumeController.getHeader failed (ECONNRESET)."
    ],
    [
      graphqlRead,
      { graphqlCall: thrower(`GraphQL query failed: ${planted}`) },
      "Reading graphql failed."
    ],
    [
      graphqlRead,
      { unverifiedIds: thrower(planted, { code: planted }) },
      "Reading the unverified Ids failed."
    ],
    [
      REQUEST,
      { exportCall: thrower(planted) },
      "Reading SourceController.getDocs failed."
    ]
  ];
  for (const [request, broken, line] of cases) {
    const { results, lines, run } = setup(t, request);
    assert.equal(await run({ ...fakeApi(), ...broken }), 1);
    assert.deepEqual(lines, [line]);
    assert.equal(fs.existsSync(results), false);
  }

  const list = setup(t, REQUEST);
  // A list whose own reading throws, past every call the api wraps.
  const docs = [
    {
      get key() {
        throw new Error(planted);
      }
    }
  ];
  assert.equal(await list.run(fakeApi({ docs })), 1);
  assert.deepEqual(list.lines, ["Reading the document list failed."]);

  const signed = setup(t, REQUEST);
  const signIn = () => JSON.parse(planted);
  const argv = [signed.requestFile, signed.results];
  const options = { signIn, calls: CALLS, log: signed.log };
  assert.equal(await runMain(argv, options), 1);
  assert.deepEqual(signed.lines, ["Signing in to the org failed."]);
  assert.equal(fs.existsSync(signed.results), false);
});

test("the command's last catch prints a fixed line", (t) => {
  const { dir, requestFile, results } = setup(t, REQUEST);
  // A folder where the results file goes makes the first step throw, path and all.
  fs.mkdirSync(results, { recursive: true });
  const run = spawnSync(
    process.execPath,
    [path.join(WEB, "build/read-main.mjs"), requestFile, results],
    { cwd: dir, encoding: "utf8" }
  );
  assert.equal(run.status, 1);
  assert.equal(`${run.stdout}${run.stderr}`.trim(), "The read failed.");
});

test("a read with no result fails the run, and a null result does not", async (t) => {
  const answering = (result) => {
    const api = fakeApi();
    return {
      ...api,
      exportCall: (connection, call, params) =>
        call === "FooterController.getLinks"
          ? Promise.resolve(result)
          : api.exportCall(connection, call, params)
    };
  };
  const request = {
    ...REQUEST,
    reads: [
      ...REQUEST.reads,
      { call: "FooterController.getLinks", params: { a: "PLANTED" } }
    ]
  };
  const missing = setup(t, request);
  assert.equal(await missing.run(answering(undefined)), 1);
  assert.deepEqual(missing.lines, [
    "Reading FooterController.getLinks returned nothing."
  ]);
  assert.equal(fs.existsSync(missing.results), false);

  const empty = setup(t, request);
  assert.equal(
    await empty.run({ ...fakeApi(), graphqlCall: async () => ({}) }),
    1
  );
  assert.deepEqual(empty.lines, ["Reading graphql returned nothing."]);

  const nothing = setup(t, request);
  assert.equal(await nothing.run(answering(null)), 0, nothing.lines.join("\n"));
  const output = JSON.parse(fs.readFileSync(nothing.results, "utf8"));
  assert.equal(
    output.results['FooterController.getLinks|{"a":"PLANTED"}'],
    null
  );
});

test("a kept role the public reads do not show fails the run and is not named", async (t) => {
  const snap = snapshot([item("a1", true, "Verified text")]);
  snap.roles.push({
    id: "QUIET-ROLE-ID",
    employer: "QUIET-EMPLOYER",
    title: "Architect",
    current: true
  });
  const { results, lines, run } = setup(t, REQUEST);
  assert.equal(await run(fakeApi({ snap })), 1);
  assert.equal(fs.existsSync(results), false);
  assert.deepEqual(lines, [
    "1 resume snapshot roles are not shown by the public reads."
  ]);
  for (const value of ["QUIET", "Architect", "Acme"]) {
    assert.ok(!lines[0].includes(value), value);
  }
});

test("a snapshot that breaks its contract says nothing about its items", async (t) => {
  const broken = snapshot([
    item(SECRET, false, `${SECRET} one`),
    item(SECRET, false, `${SECRET} two`)
  ]);
  const { results, lines, run } = setup(t, REQUEST);
  assert.equal(await run(fakeApi({ snap: broken })), 1);
  assert.deepEqual(lines, ["The resume snapshot does not match its contract."]);
  assert.equal(fs.existsSync(results), false);
});

test("an unknown org Id fails the run", async (t) => {
  const { results, run } = setup(t, REQUEST);
  assert.equal(await run(fakeApi(), ""), 1);
  assert.equal(fs.existsSync(results), false);
});

test("a request with a call off the allowlist, a mutation or a left out list is refused before sign in", async (t) => {
  const bad = [
    { version: 1, expandDocs: false, reads: [{ call: "Other.call" }] },
    {
      version: 1,
      expandDocs: false,
      reads: [{ call: "ResumeSnapshotService.getSnapshot" }]
    },
    {
      version: 1,
      expandDocs: false,
      reads: [{ call: "ContactFormController.submitContact" }]
    },
    {
      version: 1,
      expandDocs: false,
      reads: [{ call: "graphql", query: "mutation M { uiapi { x } }" }]
    },
    { version: 1, expandDocs: false, reads: [], leftOut: [] },
    { version: 2, expandDocs: false, reads: [] },
    "not json"
  ];
  for (const request of bad) {
    const { requestFile, results, log } = setup(t, request);
    const signIn = () => assert.fail("signed in for a refused request");
    assert.equal(
      await runMain([requestFile, results], { signIn, calls: CALLS, log }),
      2,
      JSON.stringify(request)
    );
    assert.equal(fs.existsSync(results), false);
  }
});

test("a key main fixtures do not hold is still read", () => {
  const { problems } = checkMainRequest(
    {
      version: 1,
      expandDocs: false,
      reads: [
        { call: "ResumeController.getResume", params: { persona: "Someone" } }
      ]
    },
    CALLS
  );
  assert.deepEqual(problems, []);
});

test("the results path rule of the preview read holds here", async (t) => {
  const { dir, requestFile, log } = setup(t, REQUEST);
  for (const results of [
    path.join(dir, "results.json"),
    path.join(dir, "op.site-export.out", "other.json"),
    undefined
  ]) {
    assert.equal(
      await runMain([requestFile, results], { calls: CALLS, log }),
      2
    );
  }
});

/** Every file the command imports, and every specifier that is neither a file nor built in. */
function importChain(entry) {
  const files = new Set();
  const packages = [];
  const queue = [entry];
  // A static import or a re-export, then require and a dynamic import with a literal name.
  const specifiers =
    /^(?:import\s*|(?:import|export)\b[^'";=()]*?\bfrom\s*)['"]([^'"]+)['"]|\b(?:require|import)\(\s*['"]([^'"]+)['"]/gm;
  while (queue.length) {
    const file = queue.pop();
    if (files.has(file)) continue;
    files.add(file);
    for (const match of fs.readFileSync(file, "utf8").matchAll(specifiers)) {
      const specifier = match[1] || match[2];
      if (specifier.startsWith("."))
        queue.push(path.resolve(path.dirname(file), specifier));
      else if (
        !specifier.startsWith("node:") &&
        !builtinModules.includes(specifier)
      )
        packages.push(`${file}: ${specifier}`);
    }
  }
  return { files: [...files], packages };
}

test("the read needs no installed package", (t) => {
  const { files, packages } = importChain(
    path.join(WEB, "build/read-main.mjs")
  );
  assert.deepEqual(packages, []);
  // And it loads from a copy of those files alone, with no node_modules anywhere above them.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "read-main-chain-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const file of [
    ...files,
    path.join(REPO, "package.json"),
    path.join(WEB, "package.json")
  ]) {
    const target = path.join(dir, path.relative(REPO, file));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(file, target);
  }
  const entry = pathToFileURL(path.join(dir, "web/build/read-main.mjs")).href;
  execFileSync(process.execPath, [
    "--input-type=module",
    "-e",
    `await import(${JSON.stringify(entry)})`
  ]);
});

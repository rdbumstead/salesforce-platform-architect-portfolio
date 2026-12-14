// Tests for scripts/sign-retry.js and for how the workflows use it.
// Run: node --test scripts/sign-retry.test.js
// No network, no docker and no GlassOps. The command is a fake, the clock and the sleep are
// fake, and the three checks of the Sigstore services are a stub. One test runs a real child
// process to prove the exit code and the output pass through.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const yaml = require("js-yaml");
const {
  EXIT,
  DEFAULT_GAPS,
  parseArgs,
  gapAfter,
  isSigningFailure,
  redact,
  probeOne,
  main
} = require("./sign-retry.js");

const ROOT = path.join(__dirname, "..");
const SIGN_ERROR =
  'sign: permit: sign: cosign sign-blob failed: error during command execution: Post "https://rekor.sigstore.dev/api/v1/log/entries": giving up after 4 attempt(s)';

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "sign-retry-"));
}

/** A gate result file as the GlassOps gate writes it, with one permit check. */
function gateResult(status, detail) {
  return {
    status: status === "pass" ? "pass" : "error",
    checks: [
      { name: "guard", status: "pass", detail: "production" },
      { name: "permit", status, detail }
    ]
  };
}

/**
 * A fake world. `script` lists what each try does: "pass", "sign" (signing error), "deny"
 * (exit 1), "other" (exit 2 with a guard error), "pass-no-permit". The clock only moves when
 * the code sleeps, so a test shows the waits the code asked for.
 */
function world(script, { total = 3600, gaps } = {}) {
  const dir = tempDir();
  const gateJson = path.join(dir, "gate.json");
  const permit = path.join(dir, "permit.json");
  const state = { clock: 1_000_000, sleeps: [], tries: 0, probes: 0 };
  const deps = {
    now: () => state.clock,
    sleep: async (ms) => {
      state.sleeps.push(ms / 1000);
      state.clock += ms;
    },
    probeAll: async () => {
      state.probes += 1;
      return [
        { name: "rekor log info", status: 200, body: "{}" },
        { name: "rekor entry write", status: 503, body: "upstream down" },
        { name: "fulcio configuration", status: 200, body: "{}" }
      ];
    },
    runOnce: async () => {
      const kind = script[Math.min(state.tries, script.length - 1)];
      state.tries += 1;
      const startedReal = Date.now();
      if (kind === "pass") {
        fs.writeFileSync(permit, '{"id":"abc"}');
        return { code: 0, output: "gate: pass", startedReal };
      }
      if (kind === "pass-no-permit")
        return { code: 0, output: "gate: pass", startedReal };
      if (kind === "deny") {
        fs.writeFileSync(
          gateJson,
          JSON.stringify(gateResult("fail", "denied"))
        );
        return { code: 1, output: "denied", startedReal };
      }
      if (kind === "other") {
        fs.writeFileSync(
          gateJson,
          JSON.stringify({
            checks: [{ name: "guard", status: "error", detail: "wrong org" }]
          })
        );
        return { code: 2, output: "guard: wrong org", startedReal };
      }
      fs.writeFileSync(
        gateJson,
        JSON.stringify(gateResult("error", SIGN_ERROR))
      );
      return { code: 2, output: SIGN_ERROR, startedReal };
    }
  };
  const argv = [
    "--label",
    "unit",
    "--gate-json",
    gateJson,
    "--permit",
    permit,
    "--evidence-dir",
    path.join(dir, "tries"),
    "--total",
    String(total),
    ...(gaps ? ["--gaps", gaps.join(",")] : []),
    "--",
    "fake-gate"
  ];
  return { dir, state, deps, argv, evidence: path.join(dir, "tries") };
}

function quiet(t) {
  t.mock.method(console, "log", () => {});
  t.mock.method(console, "warn", () => {});
  t.mock.method(console, "error", () => {});
}

test("a first try that passes returns 0 and never waits", async (t) => {
  quiet(t);
  const w = world(["pass"]);
  assert.strictEqual(await main(w.argv, {}, w.deps), 0);
  assert.strictEqual(w.state.tries, 1);
  assert.deepStrictEqual(w.state.sleeps, []);
  assert.strictEqual(w.state.probes, 0, "no network check when nothing failed");
});

test("it retries a signing failure with growing gaps and passes when signing comes back", async (t) => {
  quiet(t);
  const w = world(["sign", "sign", "sign", "pass"]);
  assert.strictEqual(await main(w.argv, {}, w.deps), 0);
  assert.strictEqual(w.state.tries, 4);
  assert.deepStrictEqual(w.state.sleeps, [30, 60, 120]);
});

test("each failed try saves the exit code, the full message and the status and reply of the checks", async (t) => {
  quiet(t);
  const w = world(["sign", "sign", "pass"]);
  await main(w.argv, {}, w.deps);
  const files = fs.readdirSync(w.evidence).sort();
  assert.deepStrictEqual(files, ["unit-try-1.json", "unit-try-2.json"]);
  const saved = JSON.parse(
    fs.readFileSync(path.join(w.evidence, files[0]), "utf8")
  );
  assert.strictEqual(saved.exit, 2);
  assert.strictEqual(saved.try, 1);
  assert.match(saved.permitMessage, /rekor\.sigstore\.dev/);
  const write = saved.probes.find(
    (probe) => probe.name === "rekor entry write"
  );
  assert.strictEqual(write.status, 503);
  assert.strictEqual(write.body, "upstream down");
});

test("when signing never comes back it stops at the total, fails closed and says so", async (t) => {
  const errors = [];
  t.mock.method(console, "log", () => {});
  t.mock.method(console, "warn", () => {});
  t.mock.method(console, "error", (line) => errors.push(String(line)));
  const w = world(["sign"], { total: 3600 });
  const summary = path.join(w.dir, "summary.md");
  const code = await main(w.argv, { GITHUB_STEP_SUMMARY: summary }, w.deps);
  assert.strictEqual(code, EXIT.GAVE_UP);
  assert.notStrictEqual(code, 0);
  const waited = w.state.sleeps.reduce((sum, seconds) => sum + seconds, 0);
  assert.strictEqual(waited, 3600, "it waits exactly the total and no longer");
  assert.ok(
    w.state.tries >= 8 && w.state.tries <= 20,
    `tries ${w.state.tries}`
  );
  assert.strictEqual(fs.readdirSync(w.evidence).length, w.state.tries);
  assert.ok(
    errors.some((line) => /Signing is down for unit/.test(line)),
    "plain error annotation"
  );
  const text = fs.readFileSync(summary, "utf8");
  assert.match(text, /Signing is down for unit/);
  assert.match(text, /Nothing was changed in production/);
});

test("the gaps grow, then the last gap repeats, and the last wait is cut to what is left", async (t) => {
  quiet(t);
  const w = world(["sign"], { total: 2000 });
  await main(w.argv, {}, w.deps);
  assert.deepStrictEqual(w.state.sleeps, [30, 60, 120, 240, 480, 600, 470]);
  const long = world(["sign"], { total: 3600 });
  await main(long.argv, {}, long.deps);
  assert.deepStrictEqual(
    long.state.sleeps,
    [30, 60, 120, 240, 480, 600, 600, 600, 600, 270]
  );
  assert.strictEqual(gapAfter(1, DEFAULT_GAPS), 30);
  assert.strictEqual(gapAfter(99, DEFAULT_GAPS), 600);
});

test("a deny is not retried and keeps the gate's own exit code", async (t) => {
  quiet(t);
  const w = world(["deny", "pass"]);
  assert.strictEqual(await main(w.argv, {}, w.deps), 1);
  assert.strictEqual(w.state.tries, 1);
  assert.deepStrictEqual(w.state.sleeps, []);
});

test("an exit 2 that is not a signing failure is not retried", async (t) => {
  quiet(t);
  const w = world(["other", "pass"]);
  assert.strictEqual(await main(w.argv, {}, w.deps), 2);
  assert.strictEqual(w.state.tries, 1);
});

test("a command that exits 0 without a fresh PERMIT fails closed", async (t) => {
  quiet(t);
  const w = world(["pass-no-permit"]);
  assert.strictEqual(await main(w.argv, {}, w.deps), EXIT.GAVE_UP);
  assert.strictEqual(w.state.tries, 1);
});

test("only exit 2 with a signing message counts as a signing failure", () => {
  assert.strictEqual(
    isSigningFailure(2, null, SIGN_ERROR),
    true,
    "the output decides with no result file"
  );
  assert.strictEqual(isSigningFailure(2, null, "guard: wrong org"), false);
  assert.strictEqual(
    isSigningFailure(1, gateResult("error", SIGN_ERROR), SIGN_ERROR),
    false
  );
  assert.strictEqual(isSigningFailure(0, null, SIGN_ERROR), false);
  assert.strictEqual(
    isSigningFailure(2, gateResult("error", "no id token permission"), ""),
    false
  );
});

test("a check that cannot reach the network is saved as no answer and the loop goes on", async () => {
  const stub = async () => {
    throw new Error("getaddrinfo ENOTFOUND rekor.sigstore.dev");
  };
  const result = await probeOne(
    {
      name: "rekor log info",
      method: "GET",
      url: "https://rekor.sigstore.dev/api/v1/log"
    },
    stub
  );
  assert.strictEqual(result.status, 0);
  assert.match(result.error, /ENOTFOUND/);
});

test("secret values are removed from what is saved", () => {
  const out = redact("token abcdefgh12345678 and more", {
    GITHUB_TOKEN: "abcdefgh12345678"
  });
  assert.strictEqual(out, "token *** and more");
  assert.strictEqual(redact("x".repeat(9000), {}).length, 4000);
});

test("a bad command line is refused", () => {
  assert.throws(
    () => parseArgs(["--label", "a", "--gate-json", "g"]),
    /lone --/
  );
  assert.throws(
    () => parseArgs(["--label", "a b", "--gate-json", "g", "--", "x"]),
    /plain/
  );
  assert.throws(() => parseArgs(["--label", "a", "--", "x"]), /gate-json/);
  assert.throws(
    () =>
      parseArgs([
        "--label",
        "a",
        "--gate-json",
        "g",
        "--gaps",
        "1,x",
        "--",
        "x"
      ]),
    /gaps/
  );
});

test("a real child process passes its exit code and its output through", async (t) => {
  const written = [];
  const io = {
    stdout: { write: (chunk) => written.push(String(chunk)) },
    stderr: { write: () => {} }
  };
  t.mock.method(console, "error", () => {});
  const dir = tempDir();
  const code = await main(
    [
      "--label",
      "real",
      "--gate-json",
      path.join(dir, "none.json"),
      "--evidence-dir",
      dir,
      "--",
      process.execPath,
      "-e",
      "console.log('hello from the gate'); process.exit(1)"
    ],
    process.env,
    { io }
  );
  assert.strictEqual(code, 1);
  assert.ok(written.join("").includes("hello from the gate"));
});

test("a real child that signs badly then well is tried again", async (t) => {
  quiet(t);
  const dir = tempDir();
  const counter = path.join(dir, "count");
  const permit = path.join(dir, "permit.json");
  const script = `const fs=require('fs');const n=fs.existsSync(${JSON.stringify(counter)})?Number(fs.readFileSync(${JSON.stringify(counter)},'utf8')):0;fs.writeFileSync(${JSON.stringify(counter)},String(n+1));if(n<2){console.error('cosign sign-blob failed: rekor.sigstore.dev');process.exit(2)}fs.writeFileSync(${JSON.stringify(permit)},'{}');`;
  const sleeps = [];
  const code = await main(
    [
      "--label",
      "real",
      "--gate-json",
      path.join(dir, "none.json"),
      "--permit",
      permit,
      "--evidence-dir",
      dir,
      "--",
      process.execPath,
      "-e",
      script
    ],
    {},
    {
      io: { stdout: { write() {} }, stderr: { write() {} } },
      sleep: async (ms) => sleeps.push(ms / 1000),
      probeAll: async () => [{ name: "rekor log info", status: 200 }]
    }
  );
  assert.strictEqual(code, 0);
  assert.deepStrictEqual(sleeps, [30, 60]);
});

// The wiring. Each place a workflow signs must go through the retry, and each job must be
// allowed to run as long as the wait, or the job would be cut off in the middle of it.
const read = (file) =>
  fs.readFileSync(path.join(ROOT, file), "utf8").replace(/\r\n/g, "\n");

test("no workflow calls the gate without the retry", () => {
  for (const file of [
    ".github/workflows/deploy.yml",
    ".github/workflows/smoke.yml",
    ".github/workflows/keep-alive.yml"
  ]) {
    const text = read(file);
    assert.doesNotMatch(
      text,
      /^\s*"\$\{GATE\[@\]\}" gate /m,
      `${file} has a bare gate call`
    );
  }
  const deploy = read(".github/workflows/deploy.yml");
  assert.strictEqual(
    (deploy.match(/node scripts\/sign-retry\.js --label /g) || []).length,
    4,
    "the deploy gate, the event, the docs cache and the code cache"
  );
});

test("each retry names the gate result and the PERMIT file it reads", () => {
  const deploy = read(".github/workflows/deploy.yml");
  const calls = deploy.match(/node scripts\/sign-retry\.js [^\n]*/g) || [];
  assert.strictEqual(calls.length, 4);
  for (const call of calls) {
    assert.match(call, /--gate-json \S+/);
    assert.match(call, /--permit \.glassops\/permit\.json/);
    assert.match(call, / -- "\$\{GATE\[@\]\}" gate /);
  }
});

test("the jobs that wait are allowed to", () => {
  const jobs = yaml.load(read(".github/workflows/deploy.yml")).jobs;
  assert.ok(jobs.glassops["timeout-minutes"] >= 240, "glassops");
  for (const name of ["events", "docs-cache", "code-cache"]) {
    assert.ok(jobs[name]["timeout-minutes"] >= 90, name);
  }
});

test("the saved tries are kept as an artifact by every job that waits", () => {
  const jobs = yaml.load(read(".github/workflows/deploy.yml")).jobs;
  for (const name of ["glassops", "events", "docs-cache", "code-cache"]) {
    const step = jobs[name].steps.find(
      (entry) =>
        entry.uses &&
        entry.uses.startsWith("actions/upload-artifact") &&
        /signing-tries/.test(entry.with.path)
    );
    assert.ok(step, `${name} uploads signing-tries`);
    assert.match(String(step.if), /always\(\)/);
  }
});

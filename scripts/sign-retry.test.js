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

/** Runs a wait that never ends, with extra flags, and returns the alert and the summary text. */
async function runOut(t, extraFlags, env = {}) {
  const errors = [];
  t.mock.method(console, "log", () => {});
  t.mock.method(console, "warn", () => {});
  t.mock.method(console, "error", (line) => errors.push(String(line)));
  const w = world(["sign"], { total: 600 });
  const summary = path.join(w.dir, "summary.md");
  const argv = [...extraFlags, ...w.argv];
  const code = await main(
    argv,
    { GITHUB_STEP_SUMMARY: summary, ...env },
    w.deps
  );
  return {
    code,
    alert: errors.find((line) => /Signing is down for unit/.test(line)),
    summary: fs.readFileSync(summary, "utf8")
  };
}

test("a call with no flag keeps the wording that nothing was changed in production", async (t) => {
  const out = await runOut(t, []);
  assert.strictEqual(out.code, EXIT.GAVE_UP);
  assert.match(out.alert, /Nothing was changed in production\./);
  assert.match(out.summary, /Nothing was changed in production\./);
  assert.doesNotMatch(out.alert, /behind Salesforce/);
});

test("after the deploy the run out alert says the live site may be behind Salesforce and which job to rerun", async (t) => {
  const out = await runOut(t, ["--after-deploy"], { GITHUB_JOB: "events" });
  assert.strictEqual(out.code, EXIT.GAVE_UP);
  for (const text of [out.alert, out.summary]) {
    assert.match(text, /Salesforce may already have the new deploy/);
    assert.match(text, /live site may be behind Salesforce/);
    assert.match(text, /Rerun the job events/);
    assert.doesNotMatch(text, /Nothing was changed in production/);
  }
  // Still a failure, and still tells the reader how long it waited and what it saw.
  assert.match(out.alert, /after \d+ tries over \d+ minutes/);
  assert.match(out.alert, /Last check from this runner/);
});

test("the after deploy flag works anywhere before the command and needs no value", () => {
  const base = ["--label", "a", "--gate-json", "g"];
  const first = parseArgs(["--after-deploy", ...base, "--", "x"]);
  const middle = parseArgs([
    "--label",
    "a",
    "--after-deploy",
    "--gate-json",
    "g",
    "--total",
    "90",
    "--",
    "x"
  ]);
  assert.strictEqual(first.afterDeploy, true);
  assert.strictEqual(middle.afterDeploy, true);
  assert.strictEqual(middle.total, 90);
  assert.strictEqual(middle.gateJson, "g");
  assert.strictEqual(parseArgs([...base, "--", "x"]).afterDeploy, false);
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
    6,
    "the operations gate and the deploy gate before the deploy, the policy gate, then the fallback gates of the event, the docs cache and the code cache"
  );
});

test("each retry names the gate result and the PERMIT file it reads", () => {
  const deploy = read(".github/workflows/deploy.yml");
  const calls = deploy.match(/node scripts\/sign-retry\.js [^\n]*/g) || [];
  assert.strictEqual(calls.length, 6);
  for (const call of calls) {
    assert.match(call, /--gate-json \S+/);
    assert.match(call, /--permit (\.glassops\/permit\.json|"\$OPS_PERMIT")/);
    assert.match(call, / -- "\$\{GATE\[@\]\}" gate /);
  }
  // The operations gate writes its PERMIT to the file the wrapper checks.
  const ops = calls.find((call) => call.includes("--label ops "));
  assert.ok(ops, "an operations gate");
  assert.match(ops, /--permit "\$OPS_PERMIT" -- /);
  assert.match(ops, /gate --ops "\$DEPLOY_OPERATIONS" --permit "\$OPS_PERMIT"/);
});

// Every PERMIT a deploy run needs is signed before production changes, so a signing outage
// stops the run before the deploy and never leaves the event or the caches behind it.
test("the deploy run signs the operations PERMIT before the deploy gate and the deploy", () => {
  const deploy = read(".github/workflows/deploy.yml");
  const doc = yaml.load(deploy);
  const step = doc.jobs.glassops.steps.find((entry) => entry.id === "glassops");
  const script = step.run;
  const opsGate = script.indexOf('gate --ops "$DEPLOY_OPERATIONS"');
  const deployGate = script.indexOf("gate --target prod");
  const deployCall = script.indexOf("deploy --target prod --config");
  assert.ok(opsGate > 0, "the operations gate");
  assert.ok(opsGate < deployGate, "the operations gate comes first");
  assert.ok(deployGate < deployCall, "both gates come before the deploy");
  assert.match(
    script,
    /if \[ "\$OPS_GATE_EXIT" = "0" \]; then\n\s+node scripts\/sign-retry\.js --label gate /
  );
  assert.match(
    script.slice(deployGate, script.indexOf("\n", deployGate)),
    /--ops-permit "\$OPS_PERMIT"/
  );
});

test("the operations PERMIT covers exactly the operations the later jobs run", () => {
  const deploy = read(".github/workflows/deploy.yml");
  const doc = yaml.load(deploy);
  const listed = doc.env.DEPLOY_OPERATIONS.split(",");
  assert.deepStrictEqual(listed.sort(), [
    "publish-event",
    "refresh-code-cache",
    "refresh-docs-cache"
  ]);
  assert.strictEqual(doc.env.OPS_PERMIT, ".glassops/ops/deploy-ops.json");
  const prod = yaml.load(read(".github/glassops/prod.yaml"));
  for (const name of listed) {
    assert.ok(prod.operations[name], `prod.yaml declares ${name}`);
  }
  const upload = doc.jobs.glassops.steps.find(
    (entry) => entry.with && entry.with.name === "glassops-ops-permit"
  );
  assert.ok(upload, "the glassops job keeps the operations PERMIT");
  assert.match(String(upload.if), /always\(\)/);
  assert.strictEqual(
    doc.jobs.glassops.outputs.ops_permit,
    "${{ steps.glassops.outputs.ops_permit }}"
  );
  const gateRun = doc.jobs.glassops.steps.find(
    (entry) => entry.id === "glassops"
  ).run;
  assert.match(
    gateRun,
    /if \[ "\$OPS_GATE_EXIT" = "0" \] && \[ -f "\$OPS_PERMIT" \]; then\s+echo "ops_permit=true" >> "\$GITHUB_OUTPUT"/
  );
  for (const name of ["events", "docs-cache", "code-cache"]) {
    const steps = doc.jobs[name].steps;
    const get = steps.findIndex(
      (entry) =>
        entry.uses &&
        entry.uses.startsWith("actions/download-artifact") &&
        entry.with.name === "glassops-ops-permit"
    );
    assert.ok(get > 0, `${name} downloads the operations PERMIT`);
    assert.strictEqual(steps[get].with.path, ".glassops/ops");
    assert.strictEqual(steps[get]["continue-on-error"], true);
    // Downloads only when the glassops job says it signed one, so a run with nothing to
    // deploy shows no missing artifact error.
    assert.match(
      String(steps[get].if),
      /needs\.glassops\.outputs\.ops_permit == 'true'/
    );
    assert.ok(
      [].concat(doc.jobs[name].needs).includes("glassops"),
      `${name} needs the glassops job to read its output`
    );
    const run = steps
      .slice(get + 1)
      .find((entry) => entry.run && /op /.test(entry.run));
    assert.ok(run, `${name} runs its operation after the download`);
    assert.match(run.run, /if \[ -f "\$OPS_PERMIT" \]; then/);
    assert.match(run.run, /P=\(--permit "\$OPS_PERMIT"\)/);
    assert.match(run.run, /op \S+ --config "\$GLASSOPS_CONFIG" "\$\{P\[@\]\}"/);
  }
});

test("prod.yaml waits for the log and keeps the operations PERMIT past the deploy PERMIT", () => {
  const prod = yaml.load(read(".github/glassops/prod.yaml"));
  const hours = (value) => {
    const match = /^(\d+)(m|h)$/.exec(String(value));
    assert.ok(match, `a duration: ${value}`);
    return Number(match[1]) / (match[2] === "m" ? 60 : 1);
  };
  const wait = hours(prod.policy.permit.sign_wait);
  assert.ok(wait > 0, "sign_wait is set");
  // The retry never stops a running gate, it only starts another try while its limit lasts,
  // so the wait inside each gate before the deploy must stay under that limit.
  const deploy = read(".github/workflows/deploy.yml");
  for (const label of ["ops", "gate", "policy"]) {
    const call = new RegExp(
      `sign-retry\\.js --label ${label} --total (\\d+) `
    ).exec(deploy);
    assert.ok(call, `the ${label} gate has an outer limit`);
    assert.ok(
      wait * 3600 < Number(call[1]),
      `sign_wait stays under the ${label} retry limit`
    );
  }
  assert.ok(
    hours(prod.policy.operations.ttl) >=
      hours(prod.policy.permit_ttl) + wait + 1,
    "operations.ttl covers the deploy PERMIT, the signing wait and a margin"
  );
});

test("every workflow runs the same GlassOps image", () => {
  const digests = new Set();
  for (const file of fs.readdirSync(path.join(ROOT, ".github", "workflows"))) {
    const text = read(path.join(".github", "workflows", file));
    // A pin may name its tag before the digest (glassops:1.7.0@sha256:...). The digest decides.
    for (const match of text.matchAll(
      /ghcr\.io\/glassops-platform\/glassops(?::[0-9A-Za-z.-]+)?@(sha256:[0-9a-f]{64})/g
    )) {
      digests.add(match[1]);
    }
  }
  assert.strictEqual(digests.size, 1, [...digests].join(", "));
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

/** The sign-retry calls in a workflow, each with the label it names. */
function retryCalls(file) {
  return (read(file).match(/node scripts\/sign-retry\.js [^\n]*/g) || []).map(
    (call) => ({ call, label: (/--label (\S+)/.exec(call) || [])[1] })
  );
}

// A step that runs before production changes keeps the default wording. A step that runs after
// the deploy job says the live site may be behind Salesforce, so it must pass --after-deploy.
test("the steps that run after the deploy pass --after-deploy and the ones before it do not", () => {
  const deploy = retryCalls(".github/workflows/deploy.yml");
  const after = ["events", '"$OPERATION"', '"$OPERATION"'];
  const flagged = deploy.filter((entry) => /--after-deploy/.test(entry.call));
  assert.deepStrictEqual(
    flagged.map((entry) => entry.label),
    after
  );
  for (const entry of deploy.filter(
    (e) => e.label === "ops" || e.label === "gate" || e.label === "policy"
  )) {
    assert.doesNotMatch(entry.call, /--after-deploy/, entry.label);
  }
  // keep-alive and smoke gate an event or a heartbeat before their own operation, and change
  // nothing in production themselves.
  for (const file of [
    ".github/workflows/keep-alive.yml",
    ".github/workflows/smoke.yml"
  ]) {
    for (const entry of retryCalls(file)) {
      assert.doesNotMatch(entry.call, /--after-deploy/, file);
    }
  }
});

test("the site publish gate in ops.yml waits for signing for 30 minutes, before the publish, and keeps its tries", () => {
  const text = read(".github/workflows/ops.yml");
  const calls = retryCalls(".github/workflows/ops.yml");
  assert.strictEqual(calls.length, 1);
  assert.match(calls[0].call, /--label ops --total 1800 /);
  assert.match(
    calls[0].call,
    /--gate-json \.glassops\/results\/ops\/gate\.json/
  );
  assert.match(calls[0].call, /--permit \.glassops\/permit\.json/);
  assert.match(calls[0].call, / -- "\$\{GATE\[@\]\}" gate --ops publish-site /);
  assert.doesNotMatch(calls[0].call, /--after-deploy/);
  assert.doesNotMatch(
    text,
    /^\s*"\$\{G(ATE)?\[@\]\}" gate /m,
    "no bare gate call"
  );
  assert.ok(
    text.indexOf("sign-retry.js") < text.indexOf("op publish-site"),
    "the gate comes before the publish"
  );
  const job = yaml.load(text).jobs["publish-site"];
  assert.ok(
    job["timeout-minutes"] >= 60,
    "the job may wait as long as the gate"
  );
  const upload = job.steps.find(
    (step) =>
      step.uses &&
      step.uses.startsWith("actions/upload-artifact") &&
      /signing-tries/.test(step.with.path)
  );
  assert.ok(upload, "ops.yml uploads signing-tries");
  assert.match(String(upload.if), /always\(\)/);
});

// The site publish signs its PERMIT with Sigstore as ops.yml on main, the way the heartbeat does,
// so the job holds no PERMIT key and only the gate gets the sign in token.
test("the site publish signs with Sigstore as ops.yml on main and holds no PERMIT key", () => {
  const permit = yaml.load(read(".github/glassops/ops.yaml")).policy.permit;
  assert.strictEqual(permit.signing, "sigstore");
  assert.strictEqual(
    permit.identity,
    "https://github.com/rdbumstead/salesforce-platform-architect-portfolio/.github/workflows/ops.yml@refs/heads/main"
  );
  assert.strictEqual(
    permit.issuer,
    "https://token.actions.githubusercontent.com"
  );
  const text = read(".github/workflows/ops.yml");
  const job = yaml.load(text).jobs["publish-site"];
  assert.strictEqual(job.permissions["id-token"], "write");
  assert.doesNotMatch(text, /GLASSOPS_PERMIT_KEY/);
  assert.match(
    text,
    /GATE=\("\$\{G\[@\]:0:3\}" -e ACTIONS_ID_TOKEN_REQUEST_URL -e ACTIONS_ID_TOKEN_REQUEST_TOKEN "\$\{G\[@\]:3\}"\)/
  );
  assert.match(
    text,
    /"\$\{G\[@\]\}" op publish-site /,
    "the op runs without the token"
  );
});

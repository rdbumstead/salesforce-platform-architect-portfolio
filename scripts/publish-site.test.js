// Tests for scripts/publish-site.js. Run: node --test scripts/publish-site.test.js
// No network and no sf: the sf runner and the clock are fakes. The last tests read the
// GlassOps configs and deploy.yml, because a PERMIT binds the exec step's run text exactly.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { EXIT, parseArgs, jsonFrom, main } = require("./publish-site.js");

const SITE = "0DBfj0000000001GAA";
const JOB = "0DFfj0000000001GAA";

/** A fake sf. `statuses` are the BackgroundOperation reads in order. */
function fakeSf({ site = SITE, publishOut, statuses = ["Complete"] } = {}) {
  const calls = [];
  let reads = 0;
  const run = (args) => {
    calls.push(args);
    if (args[0] === "data" && args[3].includes("FROM Network")) {
      const records = site ? [{ Id: site }] : [];
      return {
        status: 0,
        stdout: JSON.stringify({ status: 0, result: { records } })
      };
    }
    if (args[0] === "api") {
      return {
        status: 0,
        stdout:
          publishOut ??
          JSON.stringify({ id: site, jobId: JOB, name: "Portfolio" })
      };
    }
    if (args[0] === "data" && args[3].includes("FROM BackgroundOperation")) {
      const Status = statuses[Math.min(reads, statuses.length - 1)];
      reads += 1;
      return {
        status: 0,
        stdout: JSON.stringify({ status: 0, result: { records: [{ Status }] } })
      };
    }
    throw new Error(`unexpected sf call ${args.join(" ")}`);
  };
  return { run, calls };
}

function runMain(argv, sf, env = {}) {
  const lines = [];
  const waits = [];
  const code = main(argv, {
    run: sf.run,
    wait: (s) => waits.push(s),
    log: (l) => lines.push(l),
    env
  });
  return { code, lines, waits };
}

test("takes the org from SF_TARGET_ORG, the alias a GlassOps exec step sets", () => {
  assert.strictEqual(
    parseArgs([], { SF_TARGET_ORG: "glassops-target" }).targetOrg,
    "glassops-target"
  );
  assert.strictEqual(
    parseArgs(["--target-org", "portfolio"], { SF_TARGET_ORG: "x" }).targetOrg,
    "portfolio"
  );
});

test("refuses no org, unknown flags and characters that could leave the SOQL string", () => {
  assert.strictEqual(runMain([], fakeSf()).code, EXIT.USAGE);
  assert.strictEqual(
    runMain(["--target-org", "p", "--nope"], fakeSf()).code,
    EXIT.USAGE
  );
  assert.strictEqual(
    runMain(["--target-org", "p", "--name", "x' OR Name != '"], fakeSf()).code,
    EXIT.USAGE
  );
  assert.strictEqual(
    runMain(["--target-org", "p", "--api-version", "v65"], fakeSf()).code,
    EXIT.USAGE
  );
});

test("publishes, then polls until Complete", () => {
  const sf = fakeSf({ statuses: ["Queued", "Running", "Complete"] });
  const { code, lines, waits } = runMain(["--target-org", "portfolio"], sf);
  assert.strictEqual(code, EXIT.OK);
  assert.deepStrictEqual(sf.calls[1], [
    "api",
    "request",
    "rest",
    `/services/data/v65.0/connect/communities/${SITE}/publish`,
    "--method",
    "POST",
    "--body",
    "{}",
    "--target-org",
    "portfolio"
  ]);
  assert.ok(lines[0].includes(JOB));
  assert.deepStrictEqual(lines.slice(1), [
    "Publish status: Queued",
    "Publish status: Running",
    "Publish status: Complete"
  ]);
  assert.deepStrictEqual(waits, [10, 10]);
  for (const call of sf.calls)
    assert.ok(call.includes("portfolio"), "every call names the org");
});

test("a job that ends Error, Failed or Canceled fails the run", () => {
  for (const status of ["Error", "Failed", "Canceled"]) {
    const { code, lines } = runMain(
      ["--target-org", "p"],
      fakeSf({ statuses: [status] })
    );
    assert.strictEqual(code, EXIT.FAILED);
    assert.ok(lines.at(-1).includes(status));
  }
});

test("a job still running at the timeout fails the run", () => {
  const { code, lines, waits } = runMain(
    ["--target-org", "p", "--timeout", "30", "--interval", "10"],
    fakeSf({ statuses: ["Running"] })
  );
  assert.strictEqual(code, EXIT.FAILED);
  assert.strictEqual(waits.length, 2);
  assert.match(lines.at(-1), /within 30 seconds/);
});

test("a missing site, an error answer or no job id is a read failure", () => {
  assert.strictEqual(
    runMain(["--target-org", "p"], fakeSf({ site: null })).code,
    EXIT.READ_FAILED
  );
  const error = JSON.stringify([
    { errorCode: "INSUFFICIENT_ACCESS", message: "no" }
  ]);
  assert.strictEqual(
    runMain(["--target-org", "p"], fakeSf({ publishOut: error })).code,
    EXIT.READ_FAILED
  );
  const noJob = JSON.stringify({ id: SITE, name: "Portfolio" });
  assert.strictEqual(
    runMain(["--target-org", "p"], fakeSf({ publishOut: noJob })).code,
    EXIT.READ_FAILED
  );
  assert.strictEqual(
    runMain(["--target-org", "p"], fakeSf({ publishOut: "" })).code,
    EXIT.READ_FAILED
  );
});

test("reads the JSON after a notice sf prints first", () => {
  const out = `Warning: This command is in beta.\n${JSON.stringify({ jobId: JOB })}\n`;
  assert.strictEqual(jsonFrom(out, "x").jobId, JOB);
  const { code } = runMain(["--target-org", "p"], fakeSf({ publishOut: out }));
  assert.strictEqual(code, EXIT.OK);
});

// The PERMIT binds the SHA-256 of the exec step's run text, so the text in each GlassOps
// pipeline and the --exec-command the gate gets must match byte for byte.
const ROOT = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");

function pipelineRun(file, target) {
  const text = read(file);
  const block = text.slice(text.indexOf("\npipelines:"));
  assert.ok(block.length > 1, `${file} has a pipelines block`);
  const run = block.match(/^\s+run: (.+)$/m);
  const stepTarget = block.match(/^\s+target: (.+)$/m);
  assert.ok(run && stepTarget, `${file} has an exec step with run and target`);
  assert.strictEqual(stepTarget[1].trim(), target);
  return run[1].trim();
}

test("the publish run text is the same in prod.yaml, ci-scratch.yaml and the deploy gate", () => {
  const prod = pipelineRun(".github/glassops/prod.yaml", "prod");
  const scratch = pipelineRun(".github/glassops/ci-scratch.yaml", "ci-scratch");
  const deploy = read(".github/workflows/deploy.yml");
  const env = deploy.match(/^\s+GLASSOPS_PUBLISH_RUN: (.+)$/m);
  assert.ok(env, "deploy.yml sets GLASSOPS_PUBLISH_RUN");
  assert.strictEqual(prod, env[1].trim());
  assert.strictEqual(scratch, prod);
  assert.match(
    deploy,
    /gate --target prod --config "\$GLASSOPS_CONFIG" --exec-command "\$GLASSOPS_PUBLISH_RUN"/
  );
  assert.match(prod, /^node scripts\/publish-site\.js$/);
});

test("the scratch rehearsal runs the same text as production for every step and operation", () => {
  const steps = (file, target) => {
    const text = read(file).replace(/\r\n/g, "\n");
    const block = text.slice(text.indexOf("\npipelines:\n"));
    return Object.fromEntries(
      [
        ...block.matchAll(
          new RegExp(
            `\\n {2}([a-z-]+):\\n {4}- step: exec\\n {6}run: (.+)\\n {6}target: ${target}(?=\\n)`,
            "g"
          )
        )
      ].map((m) => [m[1], m[2].trim()])
    );
  };
  const prod = steps(".github/glassops/prod.yaml", "prod");
  const scratch = steps(".github/glassops/ci-scratch.yaml", "ci-scratch");
  assert.deepStrictEqual(Object.keys(scratch), [
    "publish",
    "reserve",
    "drawings",
    "event",
    "docs-cache",
    "code-cache",
    "agent",
    // The scratch org's own step. Production has none, so it is not compared below.
    "guest"
  ]);
  for (const name of ["publish", "reserve", "drawings"])
    assert.strictEqual(scratch[name], prod[name], name);
  // The agent step runs a scratch text of its own on purpose (no agent user, source tracking).
  // scripts/release-agent-wiring.test.js pins both texts.
  assert.notStrictEqual(scratch.agent, prod.agent);
  // Each scratch step that stands in for an operation runs that operation's run text.
  const prodText = read(".github/glassops/prod.yaml").replace(/\r\n/g, "\n");
  const operations = {
    event: "publish-event",
    "docs-cache": "refresh-docs-cache",
    "code-cache": "refresh-code-cache"
  };
  for (const [step, operation] of Object.entries(operations)) {
    const op = prodText.match(
      new RegExp(`\\n {2}${operation}:\\n(?: {4}.+\\n)*? {4}run: (.+)\\n`)
    );
    assert.ok(op, `prod.yaml declares ${operation} with a run`);
    assert.strictEqual(scratch[step], op[1].trim(), step);
  }
  const pr = read(".github/workflows/pr.yml");
  assert.match(
    pr,
    /for STEP in reserve drawings event docs-cache code-cache; do/
  );
  assert.match(
    pr,
    /run "\$STEP" --config \.github\/glassops\/ci-scratch\.yaml --results-dir "\.glassops\/results\/\$STEP"/
  );
});

test("every exec step in prod.yaml has its run text in deploy.yml and is bound at the gate", () => {
  const prod = read(".github/glassops/prod.yaml").replace(/\r\n/g, "\n");
  const deploy = read(".github/workflows/deploy.yml").replace(/\r\n/g, "\n");
  const block = prod.slice(prod.indexOf("\npipelines:\n"));
  const steps = [
    ...block.matchAll(
      /\n {2}([a-z]+):\n {4}- step: exec\n {6}run: (.+)\n {6}target: prod(?=\n)/g
    )
  ];
  assert.deepStrictEqual(
    steps.map((m) => m[1]),
    ["publish", "reserve", "drawings", "agent"]
  );
  const gate = deploy.match(
    /gate --target prod --config "\$GLASSOPS_CONFIG"((?: --exec-command "\$[A-Z_]+")+)/
  );
  assert.ok(gate, "deploy.yml gates with --exec-command");
  for (const [, name, run] of steps) {
    const variable = `GLASSOPS_${name.toUpperCase()}_RUN`;
    const env = deploy.match(new RegExp(`^ {2}${variable}: (.+)$`, "m"));
    assert.ok(env, `deploy.yml sets ${variable}`);
    assert.strictEqual(env[1].trim(), run.trim(), `${name} run text`);
    assert.ok(
      gate[1].includes(`--exec-command "$${variable}"`),
      `${name} is bound at the gate`
    );
    assert.match(
      deploy,
      new RegExp(
        `run ${name} --config "\\$GLASSOPS_CONFIG" --results-dir \\.glassops/results/${name}`
      )
    );
  }
});

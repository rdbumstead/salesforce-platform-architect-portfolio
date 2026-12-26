// Tests for the safety rules in prod.yaml, the smoke command verify runs and the governance drills
// that prove the rules deny. Run: node --test scripts/gate-rules.test.js
// No network and no org. The drill tests run scripts/governance-drill.sh and the verdict step of
// drill.yml in bash with a fake glassops. They need bash, git and jq.

const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync, spawnSync } = require("child_process");
const yaml = require("js-yaml");
const { check, problem, TRIES } = require("./verify-smoke.js");

const ROOT = path.join(__dirname, "..");
const read = (file) =>
  fs.readFileSync(path.join(ROOT, file), "utf8").replace(/\r\n/g, "\n");
const load = (file) => yaml.load(read(file));
const prod = () => load(".github/glassops/prod.yaml");
const deploy = () => load(".github/workflows/deploy.yml");
const drill = () => load(".github/workflows/drill.yml");
const NO_ORG = {
  "code-analysis": "analyzer_max_severity",
  "deleted-metadata": "destructive_needs_label"
};

test("prod.yaml sets every rule on purpose", () => {
  const { policy, verify } = prod();
  assert.strictEqual(policy.rules.coverage_min, 90);
  assert.strictEqual(policy.rules.analyzer_max_severity, 2);
  assert.deepStrictEqual(policy.rules.destructive_needs_label, {
    label: "deploy:destructive",
    tiers: ["prod"]
  });
  assert.deepStrictEqual(policy.rules.separation_of_duties, {
    tiers: ["prod"],
    approval: { environment: "glassops-deploy" }
  });
  // Left off on purpose (ADR-044, point 10).
  assert.strictEqual(policy.windows, undefined);
  assert.strictEqual(policy.blackouts, undefined);
  assert.strictEqual(verify.smoke, "node scripts/verify-smoke.js");
});

// GlassOps never looks the document up, so a reference to a decision that is not there would
// still be signed and published.
test("each decision named in prod.yaml is an ADR that talks about its rule", () => {
  const { decisions, rules, agents } = prod().policy;
  assert.deepStrictEqual(decisions, { coverage_min: "ADR-044" });
  const adrs = fs.readdirSync(path.join(ROOT, "docs/adr"));
  for (const [rule, reference] of Object.entries(decisions)) {
    assert.ok(rule in rules, rule);
    const number = reference.match(/^ADR-(\d{3})$/)[1];
    const [file, ...rest] = adrs.filter((name) =>
      name.startsWith(`${number}-`)
    );
    assert.ok(file, reference);
    assert.deepStrictEqual(rest, []);
    assert.ok(read(`docs/adr/${file}`).includes(`\`${rule}\``), rule);
  }
  // Left off on purpose. A version older than 1.10 also refuses it.
  assert.strictEqual(agents, undefined);
});

test("the coverage line is the one the scratch org run asks of the whole org", () => {
  const scratch = load(".github/glassops/ci-scratch.yaml");
  assert.strictEqual(
    prod().policy.rules.coverage_min,
    scratch.test.coverage.org_min
  );
});

test("the gate judges the same scan as npm run scan", () => {
  const { analyze, policy } = prod();
  const { scan } = JSON.parse(read("package.json")).scripts;
  assert.strictEqual(analyze.enabled, true);
  // With no selector sf runs the Recommended rules. All of them would add the Graph Engine, which
  // fails on this repository, and GlassOps then refuses the whole scan.
  assert.doesNotMatch(scan, /--rule-selector/);
  assert.strictEqual(analyze.rule_selector, "Recommended");
  assert.ok(scan.includes(`--config-file ${analyze.config_file} `));
  assert.ok(fs.existsSync(path.join(ROOT, analyze.config_file)));
  assert.strictEqual(analyze.target.length, 1);
  assert.ok(scan.includes(`--target ${analyze.target[0]} `));
  assert.ok(
    scan.endsWith(`--severity-threshold ${policy.rules.analyzer_max_severity}`)
  );
});

test("the code analysis drill adds only the folder with its finding to that scan", () => {
  const { analyze } = prod();
  const folder = "drills/code-analysis";
  assert.deepStrictEqual(
    load(".github/glassops/drill-code-analysis.yaml").analyze,
    { ...analyze, target: [...analyze.target, folder] }
  );
  assert.match(read(`${folder}/DrillFinding.cls`), /setEndpoint\('http:\/\//);
  // Outside every package, so it can never deploy or reach the other scans.
  const { packageDirectories } = JSON.parse(read("sfdx-project.json"));
  for (const entry of packageDirectories) {
    assert.ok(entry.path.startsWith("packages/"), entry.path);
  }
  assert.ok(!folder.startsWith(`${analyze.target[0]}/`));
});

// The ruleset takes in whole PMD categories, which rates every rule in it Moderate. A rule left
// that way can never fail the scan or the gate, however bad the finding is.
test("the High and Critical rules keep a severity the scan and the gate stop at", () => {
  const { rules } = load("config/code-analyzer.yml");
  const limit = prod().policy.rules.analyzer_max_severity;
  for (const name of [
    "ApexCSRF",
    "ApexBadCrypto",
    "ApexCRUDViolation",
    "ApexInsecureEndpoint",
    "ApexOpenRedirect",
    "ApexSOQLInjection",
    "ApexSuggestUsingNamedCred",
    "ApexUnitTestMethodShouldHaveIsTestAnnotation",
    "ApexUnitTestShouldNotUseSeeAllDataTrue",
    "ApexXSSFromEscapeFalse",
    "ApexXSSFromURLParam",
    "EagerlyLoadedDescribeSObjectResult",
    "EmptyCatchBlock",
    "OverrideBothEqualsAndHashcode"
  ]) {
    assert.ok(rules.pmd[name].severity <= limit, name);
  }
});

// Unused classes keep their findings until they are deleted. The list may only shrink.
test("the ruleset lets only the unused classes past a High rule", () => {
  // Spacing is folded, because the formatter wraps long tags.
  const ruleset = read("config/ruleset.xml").replace(/\s+/g, " ");
  const xpaths = [
    ...ruleset.matchAll(/name="violationSuppressXPath" value="([^"]*)"/g)
  ].map((match) => match[1]);
  // Every suppression is one this test has read.
  assert.strictEqual(
    xpaths.length,
    ruleset.split("violationSuppress").length - 1
  );
  const named = xpaths.flatMap((xpath) => {
    assert.match(
      xpath,
      /^ancestor-or-self::UserClass\[@SimpleName = \('\w+'(, '\w+')*\)\]$/
    );
    return [...xpath.matchAll(/'(\w+)'/g)].map((match) => match[1]);
  });
  const unused = [
    "LightningForgotPasswordController",
    "LightningForgotPasswordControllerTest",
    "LightningLoginFormControllerTest",
    "LightningSelfRegisterController",
    "LightningSelfRegisterControllerTest",
    "PortfolioAgentService"
  ];
  assert.deepStrictEqual([...new Set(named)].sort(), unused);
  // A rule left out of its category runs only through a rule of its own below it.
  for (const [, name] of ruleset.matchAll(/<exclude name="(\w+)"/g)) {
    if (name === "GlobalVariable") continue;
    assert.match(ruleset, new RegExp(`category/apex/\\w+\\.xml/${name}"`));
  }
});

test("the analyzer image is the same GlassOps release, pinned by digest", () => {
  const release = (image) =>
    image.match(
      /^ghcr\.io\/glassops-platform\/[a-z-]+:([^@]+)@sha256:[0-9a-f]{64}$/
    )[1];
  for (const { env } of [deploy(), drill()]) {
    assert.strictEqual(
      release(env.GLASSOPS_ANALYZER_IMAGE),
      release(env.GLASSOPS_IMAGE)
    );
  }
  assert.strictEqual(
    drill().env.GLASSOPS_ANALYZER_IMAGE,
    deploy().env.GLASSOPS_ANALYZER_IMAGE
  );
  // The pull request's scan uses it too. scripts/code-scan.test.js checks how.
  assert.strictEqual(
    load(".github/workflows/pr.yml").env.GLASSOPS_ANALYZER_IMAGE,
    deploy().env.GLASSOPS_ANALYZER_IMAGE
  );
});

// Without --config-file, sf and GlassOps both read a code-analyzer file in the root folder. One
// there would be a second set of rules that nothing here checks.
test("the only analyzer config is the one the scans name", () => {
  for (const name of ["code-analyzer.yml", "code-analyzer.yaml"])
    assert.ok(!fs.existsSync(path.join(ROOT, name)), name);
});

test("the deploy job can read the label and when it was added", () => {
  const { permissions } = deploy().jobs.glassops;
  for (const scope of ["pull-requests", "issues", "actions"]) {
    assert.strictEqual(permissions[scope], "read", scope);
  }
});

// ---------------------------------------------------------------------------------------------
// The smoke command.

const REFUSAL = JSON.stringify({
  errorCode: "UNAUTHORIZED",
  correlationId: "c-1"
});
const answer = (status, body) => ({ status, text: async () => body });
const quiet = { wait: async () => {}, log: () => {} };

test("only the API's own refusal passes the smoke", () => {
  assert.strictEqual(problem(401, REFUSAL), null);
  assert.match(problem(200, REFUSAL), /status 200/);
  assert.match(problem(503, "down"), /status 503/);
  assert.match(problem(401, "<html>"), /not JSON/);
  assert.match(problem(401, '[{"errorCode":"INVALID_SESSION_ID"}]'), /format/);
  assert.match(problem(401, "null"), /format/);
});

test("the smoke tries again after a fault and stops at the first good answer", async () => {
  const answers = [
    () => Promise.reject(new TypeError("fetch failed")),
    () => answer(500, "no"),
    () => answer(401, REFUSAL)
  ];
  let calls = 0;
  const fetchImpl = async () => answers[calls++]();
  assert.strictEqual(await check({ ...quiet, fetchImpl }), true);
  assert.strictEqual(calls, 3);
});

test("the smoke fails when the API never answers for itself", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return answer(500, "no");
  };
  assert.strictEqual(await check({ ...quiet, fetchImpl }), false);
  assert.strictEqual(calls, TRIES);
});

// ---------------------------------------------------------------------------------------------
// The drills.

test("each drill has a config, a rule it must fail and only that rule on", () => {
  const doc = drill();
  // js-yaml reads the bare key on as the string on.
  const { options } = doc.on.workflow_dispatch.inputs.drill;
  const verdict = doc.jobs.drill.steps.find((step) => step.id === "verdict");
  for (const name of options) {
    const config = load(`.github/glassops/drill-${name}.yaml`);
    const [, rule] = verdict.run.match(
      new RegExp(`${name}\\) EXPECTED=(\\w+)`)
    );
    if (NO_ORG[name]) {
      assert.strictEqual(rule, NO_ORG[name]);
      assert.deepStrictEqual(Object.keys(config.policy.rules), [rule]);
      assert.deepStrictEqual(config.targets, { drill: { tier: "drill" } });
      assert.strictEqual(config.environments, undefined);
    } else {
      assert.ok(config.environments.drill, name);
    }
  }
  for (const name of Object.keys(NO_ORG)) assert.ok(options.includes(name));
});

test("a no org drill uses production's own value for its rule", () => {
  const { rules } = prod().policy;
  const analysis = load(".github/glassops/drill-code-analysis.yaml").policy;
  const deleted = load(".github/glassops/drill-deleted-metadata.yaml").policy;
  assert.strictEqual(
    analysis.rules.analyzer_max_severity,
    rules.analyzer_max_severity
  );
  assert.strictEqual(
    deleted.rules.destructive_needs_label.label,
    rules.destructive_needs_label.label
  );
});

const BASH =
  process.platform === "win32" ? "C:/Program Files/Git/bin/bash.exe" : "bash";
const slash = (text) => text.replace(/\\/g, "/");

const FAKE_GLASSOPS = `#!/usr/bin/env bash
echo "$*" >> "$CALLS"
case "$1" in
  plan) exit "$FAKE_PLAN" ;;
  analyze) exit "$FAKE_ANALYZE" ;;
  gate) printf '%s' "$FAKE_PERMIT" > .glassops/permit.json; exit "$FAKE_GATE" ;;
esac
exit 0
`;

// Stands in for docker. It writes down the variables the container would get and the image, then
// runs the drill script the way the container does.
const FAKE_DOCKER = `#!/usr/bin/env bash
while [ $# -gt 0 ]; do
  case "$1" in
    -e) echo "$2" >> "$PASSED"; shift 2 ;;
    -c) COMMAND="$2"; shift 2 ;;
    *) case "$1" in *image*) echo "image $1" >> "$PASSED" ;; esac; shift ;;
  esac
done
sh -c "$COMMAND"
`;

function runDrill(t, name, env = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "gate-rules-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const dir = path.join(base, "work");
  const git = (...args) =>
    execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: "pipe" });
  const write = (file, text, mode) => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text, { mode });
  };
  execFileSync("git", ["init", "--quiet", dir]);
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  git("config", "commit.gpgsign", "false");
  git("config", "core.hooksPath", path.join(base, "no-hooks"));
  write("scripts/governance-drill.sh", read("scripts/governance-drill.sh"));
  write("bin/glassops", FAKE_GLASSOPS, 0o755);
  write("bin/docker", FAKE_DOCKER, 0o755);
  git("add", "-A");
  git("commit", "--quiet", "-m", "main");
  const main = git("rev-parse", "HEAD").trim();
  git("update-ref", "refs/remotes/origin/main", main);
  write("fault.txt", "fault\n");
  git("add", "-A");
  git("commit", "--quiet", "-m", "the fault");

  const file = (key) => slash(path.join(base, `${key}.txt`));
  for (const key of ["output", "summary", "calls", "passed"]) {
    fs.writeFileSync(file(key), "");
  }
  const steps = drill().jobs.drill.steps;
  const results = ["glassops", "verdict"].map((id) => {
    const step = steps.find((entry) => entry.id === id);
    const script = path.join(base, `${id}.sh`);
    fs.writeFileSync(script, `export PATH="$PWD/bin:$PATH"\n${step.run}`);
    return spawnSync(BASH, ["-e", slash(script)], {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        DRILL: name,
        DRILL_CONFIG: `.github/glassops/drill-${name}.yaml`,
        GLASSOPS_IMAGE: "plain-image",
        GLASSOPS_ANALYZER_IMAGE: "analyzer-image",
        GITHUB_WORKSPACE: slash(dir),
        GITHUB_OUTPUT: file("output"),
        GITHUB_STEP_SUMMARY: file("summary"),
        CALLS: file("calls"),
        PASSED: file("passed"),
        FAKE_PLAN: "0",
        FAKE_ANALYZE: "0",
        FAKE_GATE: "1",
        FAKE_PERMIT: JSON.stringify({
          id: "d1",
          allow: false,
          checks: [{ rule: NO_ORG[name] || "coverage_min", outcome: "fail" }]
        }),
        ...env
      }
    });
  });
  const lines = (key) =>
    fs.readFileSync(file(key), "utf8").split("\n").filter(Boolean);
  return {
    main,
    code: results[1].status,
    text: results.map((run) => run.stdout + run.stderr).join(""),
    calls: lines("calls"),
    passed: lines("passed"),
    outputs: lines("output")
  };
}

for (const name of Object.keys(NO_ORG)) {
  test(`the ${name} drill makes no org, gets no secret and ends in the right deny`, (t) => {
    const run = runDrill(t, name);
    assert.strictEqual(run.code, 0, run.text);
    const config = `.github/glassops/drill-${name}.yaml`;
    assert.deepStrictEqual(run.calls, [
      `plan --config ${config} --from ${run.main} --to HEAD`,
      `analyze --config ${config}`,
      `gate --target drill --config ${config} --no-connect`,
      `report --config ${config} --summary .glassops/summary.md`
    ]);
    assert.ok(run.outputs.includes("deny_id=d1"));
    assert.deepStrictEqual(
      run.passed.filter((entry) => /^SF/.test(entry)),
      []
    );
    assert.ok(run.passed.includes("DRILL_ORG"));
    assert.ok(
      run.passed.includes(
        name === "code-analysis" ? "image analyzer-image" : "image plain-image"
      )
    );
  });

  test(`the ${name} drill fails when the gate allows or denies for another reason`, (t) => {
    const allowed = { id: "p1", allow: true, checks: [] };
    const other = {
      id: "d2",
      allow: false,
      checks: [{ rule: "plan_not_empty", outcome: "fail" }]
    };
    for (const env of [
      { FAKE_GATE: "0", FAKE_PERMIT: JSON.stringify(allowed) },
      { FAKE_PERMIT: JSON.stringify(other) },
      { FAKE_PLAN: "2" },
      { FAKE_ANALYZE: "2" }
    ]) {
      const run = runDrill(t, name, env);
      assert.strictEqual(run.code, 1, JSON.stringify(env));
      assert.deepStrictEqual(run.outputs, []);
    }
  });
}

test("a scratch org drill still creates, validates and deletes its org", (t) => {
  const run = runDrill(t, "low-coverage");
  assert.strictEqual(run.code, 0, run.text);
  assert.deepStrictEqual(
    run.calls.map((call) => call.split(" ").slice(0, 2).join(" ")),
    [
      "env create",
      "plan --target",
      "validate --target",
      "gate --target",
      "report --config",
      "env delete"
    ]
  );
  assert.ok(run.passed.includes("SFDX_JWT_KEY"));
  assert.ok(run.passed.includes("image plain-image"));
});

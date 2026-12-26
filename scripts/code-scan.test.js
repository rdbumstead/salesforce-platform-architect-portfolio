// Tests for scripts/code-scan.js. Run: node --test scripts/code-scan.test.js
// No Docker and no network: the docker call is a fake that writes the files GlassOps would.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const yaml = require("js-yaml");
const {
  EXIT,
  CONFIG,
  RESULT,
  FINDINGS,
  severityLimit,
  dockerArgs,
  main
} = require("./code-scan.js");

const ROOT = path.join(__dirname, "..");
const read = (file) =>
  fs.readFileSync(path.join(ROOT, file), "utf8").replace(/\r\n/g, "\n");
const IMAGE = `ghcr.io/glassops-platform/glassops-analyzer:1.9.0@sha256:${"a".repeat(64)}`;

const passed = (...counts) => ({
  status: "pass",
  facts: Object.fromEntries(
    counts.map((count, index) => [`analyze.sev${index + 1}`, count])
  ),
  checks: []
});

const finding = (severity, rule, startLine = 7) => ({
  rule,
  engine: "pmd",
  severity,
  primaryLocationIndex: 0,
  locations: [{ file: "packages/a/classes/Foo.cls", startLine }],
  message: "Bad\n  thing"
});

/** Runs main in a temporary project with a fake docker. Returns the exit code, lines and calls. */
function scan({ result, violations, status = 0, env, config, stale } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "code-scan-"));
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  const lines = [];
  const calls = [];
  try {
    write(CONFIG, config ?? read(CONFIG));
    if (stale) write(RESULT, JSON.stringify(stale));
    const code = main({
      root,
      env: env || { GLASSOPS_ANALYZER_IMAGE: IMAGE },
      log: (line) => lines.push(line),
      run: (command, args) => {
        calls.push([command, ...args]);
        if (result) write(RESULT, JSON.stringify(result));
        if (violations) write(FINDINGS, JSON.stringify({ violations }));
        return { status };
      }
    });
    return { code, lines, calls, root };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test("a scan with nothing at High or Critical passes and shows every count", () => {
  const { code, lines, calls } = scan({ result: passed(0, 0, 3112, 6, 96) });
  assert.strictEqual(code, EXIT.OK);
  assert.strictEqual(calls.length, 1);
  assert.match(lines[0], /^Code scan passed\./);
  assert.match(lines[0], /severity 3: 3112/);
});

test("one High or one Critical finding fails and is listed with its file, line and rule", () => {
  for (const [severity, counts] of [
    [1, [1, 0, 4, 0, 0]],
    [2, [0, 1, 4, 0, 0]]
  ]) {
    const { code, lines } = scan({
      result: passed(...counts),
      violations: [finding(severity, "ApexCRUDViolation"), finding(3, "Quiet")]
    });
    assert.strictEqual(code, EXIT.FOUND);
    assert.strictEqual(
      lines[0],
      `  severity ${severity}  packages/a/classes/Foo.cls:7  pmd/ApexCRUDViolation  Bad thing`
    );
    assert.ok(!lines.some((line) => line.includes("Quiet")));
    assert.match(lines.at(-1), /^::error::The code scan found 1 at severity 2/);
  }
});

test("findings fail the scan even when their list cannot be read", () => {
  const { code, lines } = scan({ result: passed(0, 2, 0, 0, 0) });
  assert.strictEqual(code, EXIT.FOUND);
  assert.match(lines[0], /could not be read/);
});

test("a long list is cut and says how many are left", () => {
  const violations = Array.from({ length: 130 }, (_, i) =>
    finding(2, "ApexCRUDViolation", i + 1)
  );
  const { code, lines } = scan({
    result: passed(0, 130, 0, 0, 0),
    violations
  });
  assert.strictEqual(code, EXIT.FOUND);
  assert.strictEqual(lines.length, 102);
  assert.strictEqual(lines[100], "  and 30 more.");
});

test("a scan that did not finish is never a pass", () => {
  const cases = [
    { status: 2, result: passed(0, 0, 0, 0, 0) },
    { status: null },
    { status: 0 },
    { result: { status: "empty", checks: [{ detail: "analyze is off." }] } },
    { result: { status: "error", checks: [{ detail: "an engine failed" }] } },
    { result: { status: "pass", facts: {} } },
    { result: passed(0, 0, 0, 0) },
    { result: { status: "pass", facts: { "analyze.sev1": "0" } } }
  ];
  for (const options of cases) {
    const { code, lines } = scan(options);
    assert.strictEqual(code, EXIT.UNFINISHED, JSON.stringify(options));
    assert.match(lines.at(-1), /^::error::The code scan did not finish/);
  }
});

test("an older result is removed first, so it can never stand in for this scan", () => {
  const { code } = scan({ stale: passed(0, 0, 0, 0, 0) });
  assert.strictEqual(code, EXIT.UNFINISHED);
});

test("no image, or one not pinned by digest, stops before docker runs", () => {
  for (const image of [
    undefined,
    "",
    "ghcr.io/glassops-platform/glassops-analyzer:1.9.0",
    `--privileged ${IMAGE}`
  ]) {
    const { code, calls } = scan({ env: { GLASSOPS_ANALYZER_IMAGE: image } });
    assert.strictEqual(code, EXIT.USAGE);
    assert.strictEqual(calls.length, 0);
  }
});

test("a config with no limit, or with analyze off, stops before docker runs", () => {
  for (const config of [
    "analyze: { enabled: true }\n",
    "policy: { rules: { analyzer_max_severity: 9 } }\nanalyze: { enabled: true }\n",
    "policy: { rules: { analyzer_max_severity: 2 } }\nanalyze: { enabled: false }\n"
  ]) {
    const { code, calls } = scan({ config });
    assert.strictEqual(code, EXIT.UNFINISHED);
    assert.strictEqual(calls.length, 0);
  }
});

test("the limit is the production gate's own", () => {
  assert.strictEqual(severityLimit(yaml.load(read(CONFIG))), 2);
});

test("it makes the same analyze call deploy.yml makes, with no secret and no variable", () => {
  const args = dockerArgs("IMAGE", "ROOT");
  const deploy = read(".github/workflows/deploy.yml")
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.includes('"$GLASSOPS_ANALYZER_IMAGE" analyze'));
  assert.strictEqual(
    ["docker", ...args].join(" "),
    deploy
      .replaceAll('"', "")
      .replace("$GITHUB_WORKSPACE", "ROOT")
      .replace("$GLASSOPS_ANALYZER_IMAGE", "IMAGE")
      .replace("$GLASSOPS_CONFIG", CONFIG)
  );
  assert.ok(!args.includes("-e") && !args.includes("--env"));
});

test("the quality check scans this way, with no setup action and no secret", () => {
  const pr = yaml.load(read(".github/workflows/pr.yml"));
  const deploy = yaml.load(read(".github/workflows/deploy.yml"));
  assert.strictEqual(
    pr.env.GLASSOPS_ANALYZER_IMAGE,
    deploy.env.GLASSOPS_ANALYZER_IMAGE
  );
  const job = pr.jobs["quality-check"];
  const runs = job.steps
    .flatMap((step) => (step.run || "").split("\n"))
    .map((line) => line.trim());
  assert.ok(runs.includes("node scripts/code-scan.js"));
  assert.doesNotMatch(
    JSON.stringify(job),
    /setup-salesforce-action|secrets\.|continue-on-error/
  );
});

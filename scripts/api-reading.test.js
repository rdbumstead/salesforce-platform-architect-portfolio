"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const {
  parseArgs,
  parseSince,
  describe,
  main,
  reading,
  READ_TIMEOUT_MS
} = require("./api-reading.js");

const ROOT = path.join(__dirname, "..");
const read = (file) =>
  fs.readFileSync(path.join(ROOT, file), "utf8").replace(/\r\n/g, "\n");

const cliLimits = (remaining, max = 15000) => ({
  status: 0,
  stdout: JSON.stringify({
    status: 0,
    result: [{ name: "DailyApiRequests", max, remaining }]
  }),
  stderr: ""
});

const harness = (runResult) => {
  const lines = [];
  const files = {};
  const calls = [];
  return {
    lines,
    files,
    calls,
    deps: {
      env: { GITHUB_STEP_SUMMARY: "summary", GITHUB_OUTPUT: "output" },
      log: (line) => lines.push(line),
      run: (file, args) => {
        calls.push([file, ...args]);
        if (runResult instanceof Error) throw runResult;
        return runResult;
      },
      appendFile: (file, text) => {
        files[file] = (files[file] || "") + text;
      }
    }
  };
};

test("parseArgs reads the org, the start reading and the label", () => {
  const options = parseArgs([
    "--target-org",
    "portfolio",
    "--since",
    "9000",
    "--label",
    "PR validation"
  ]);
  assert.strictEqual(options.targetOrg, "portfolio");
  assert.strictEqual(options.since, 9000);
  assert.strictEqual(options.label, "PR validation");
});

test("parseSince treats an empty value as no start reading", () => {
  assert.strictEqual(parseSince(""), null);
});

test("parseSince refuses a negative or fractional count", () => {
  assert.throws(() => parseSince("-1"), /whole number/);
  assert.throws(() => parseSince("1.5"), /whole number/);
});

test("describe says how many requests were used since the start", () => {
  const result = describe(
    { api: { remaining: 8800, max: 15000 } },
    { since: 9000, label: "PR validation" }
  );
  assert.strictEqual(
    result.line,
    "PR validation: API reading: 8800 of 15000 left. 200 used since the start reading of 9000."
  );
  assert.deepStrictEqual(result.outputs, {
    remaining: 8800,
    max: 15000,
    used: 200
  });
});

test("describe explains a count that rose because old requests dropped out", () => {
  const result = describe(
    { api: { remaining: 9100, max: 15000 } },
    { since: 9000, label: "" }
  );
  assert.match(result.line, /100 more left than the start reading of 9000/);
  assert.strictEqual(result.outputs.used, -100);
});

test("describe without a start reading gives the count only", () => {
  const result = describe(
    { api: { remaining: 8800, max: 15000 } },
    { since: null, label: "" }
  );
  assert.strictEqual(result.line, "API reading: 8800 of 15000 left.");
  assert.strictEqual(result.outputs.used, undefined);
});

test("main reads through sf, logs one line and writes the summary and outputs", async () => {
  const h = harness(cliLimits(8800));
  const code = await main(
    ["--target-org", "portfolio", "--since", "9000", "--label", "PR"],
    h.deps
  );
  assert.strictEqual(code, 0);
  assert.deepStrictEqual(h.calls, [
    ["sf", "org", "list", "limits", "--target-org", "portfolio", "--json"]
  ]);
  assert.deepStrictEqual(h.lines, [
    "PR: API reading: 8800 of 15000 left. 200 used since the start reading of 9000."
  ]);
  assert.strictEqual(h.files.summary, `${h.lines[0]}\n`);
  assert.strictEqual(h.files.output, "remaining=8800\nmax=15000\nused=200\n");
});

test("main exits 0 when the limits cannot be read", async () => {
  const h = harness({ status: 1, stdout: "not json", stderr: "" });
  const code = await main(["--target-org", "portfolio"], h.deps);
  assert.strictEqual(code, 0);
  assert.match(
    h.lines[0],
    /^API reading not taken: the sf answer was not JSON\.$/
  );
  assert.strictEqual(h.files.output, undefined);
});

test("main exits 0 on a wrong argument", async () => {
  const h = harness(cliLimits(8800));
  const code = await main(["--since", "lots"], h.deps);
  assert.strictEqual(code, 0);
  assert.match(h.lines[0], /^API reading not taken: --since must be/);
  assert.strictEqual(h.calls.length, 0);
});

test("main exits 0 with no org and no token", async () => {
  const h = harness(cliLimits(8800));
  h.deps.env = {};
  const code = await main([], h.deps);
  assert.strictEqual(code, 0);
  assert.match(h.lines[0], /give --target-org/);
});

test("main uses SF_TARGET_ORG, which a GlassOps exec step sets", async () => {
  const h = harness(cliLimits(7000));
  h.deps.env = { SF_TARGET_ORG: "glassops-prod" };
  await main(["--label", "Deploy"], h.deps);
  assert.deepStrictEqual(h.calls[0].slice(4, 6), [
    "--target-org",
    "glassops-prod"
  ]);
  assert.deepStrictEqual(h.lines, ["Deploy: API reading: 7000 of 15000 left."]);
});

test("reading never throws, even when the runner does", async () => {
  const h = harness(new Error("spawn failed"));
  h.deps.env = { SF_TARGET_ORG: "glassops-prod" };
  await assert.doesNotReject(reading(["--label", "Deploy"], h.deps));
  assert.match(h.lines[0], /^API reading not taken: spawn failed$/);
});

test("the sf read has a time limit of a minute", () => {
  assert.strictEqual(READ_TIMEOUT_MS, 60000);
});

// The wiring. Each end reading only reports, so it must never fail its job or its step.
test("the scratch org job reads the count again at its end, from what the create read", () => {
  const pr = read(".github/workflows/pr.yml");
  const steps = pr.split("- name: Read the API Count at the End").slice(1);
  assert.strictEqual(steps.length, 1, "pr.yml has one end reading");
  const block = steps[0].slice(0, steps[0].indexOf("\n\n"));
  assert.match(
    block,
    /if: always\(\) && steps\.create_org\.outputs\.remaining != ''/
  );
  assert.match(block, /continue-on-error: true/);
  assert.match(
    block,
    /SINCE: \$\{\{ steps\.create_org\.outputs\.remaining \}\}/
  );
  assert.match(
    block,
    /node scripts\/api-reading\.js --target-org portfolio --label "[^"]+" --since "\$SINCE"/
  );
  // The login lives and dies in the container, and the workspace is mounted read only.
  assert.match(block, /docker run --rm /);
  assert.match(block, /-v "\$GITHUB_WORKSPACE:\/work:ro"/);
  assert.match(block, /> \/tmp\/devhub\.key\n/);
  // env create reads the reserve, and the step writes the count this reading starts from.
  assert.strictEqual(pr.match(/id: create_org\n/g).length, 1);
  assert.match(pr, /env\.reserve\.api_remaining/);
  assert.match(pr, /echo "remaining=\$REMAINING" >> "\$GITHUB_OUTPUT"/);
});

test("the publish and event scripts read the count after their own exit code is set", () => {
  for (const file of ["scripts/publish-site.js", "scripts/publish-event.js"]) {
    const text = read(file);
    const entry = text.slice(text.indexOf("if (require.main === module)"));
    assert.match(entry, /const code = main\(\);/, file);
    assert.match(entry, /require\("\.\/api-reading\.js"\)\s*\.reading\(/, file);
    assert.match(entry, /\.finally\(\(\) => process\.exit\(code\)\)/, file);
  }
});

test("the reserve check runs the same commands as before", () => {
  const prod = read(".github/glassops/prod.yaml");
  const deploy = read(".github/workflows/deploy.yml");
  assert.match(prod, /run: node scripts\/api-reserve\.js --label GlassOps\n/);
  assert.match(
    deploy,
    /GLASSOPS_RESERVE_RUN: node scripts\/api-reserve\.js --label GlassOps\n/
  );
  assert.doesNotMatch(prod, /api-reading/);
  assert.doesNotMatch(deploy, /api-reading/);
});

// Tests that every reusable workflow call grants what the called workflow's jobs ask for.
// Run: node --test scripts/workflow-permissions.test.js
// GitHub checks this before a run starts, even for a called job that would be skipped. A called
// job that asks for more than its caller grants stops the whole run with a startup failure, and
// no job, test or log says why. deploy.yml hit that when site.yml gained a job with actions read.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const yaml = require("js-yaml");

const ROOT = path.join(__dirname, "..");
const DIR = ".github/workflows";
const load = (file) =>
  yaml.load(
    fs.readFileSync(path.join(ROOT, file), "utf8").replace(/\r\n/g, "\n")
  );

const LEVEL = { none: 0, read: 1, write: 2 };
const SCOPES = [
  "actions",
  "attestations",
  "checks",
  "contents",
  "deployments",
  "discussions",
  "id-token",
  "issues",
  "models",
  "packages",
  "pages",
  "pull-requests",
  "repository-projects",
  "security-events",
  "statuses"
];

/**
 * A permissions value as a map of scope to level. read-all and write-all set every scope, and
 * a map leaves every scope it does not name at none. undefined stays undefined, so the caller
 * can fall back to the workflow's own block.
 */
function levels(value) {
  if (value === undefined || value === null) return undefined;
  if (value === "read-all" || value === "write-all") {
    const level = value === "read-all" ? "read" : "write";
    return Object.fromEntries(SCOPES.map((scope) => [scope, level]));
  }
  if (typeof value === "object") {
    const map = Object.fromEntries(SCOPES.map((scope) => [scope, "none"]));
    for (const [scope, level] of Object.entries(value)) map[scope] = level;
    return map;
  }
  throw new Error(`Unknown permissions value ${JSON.stringify(value)}`);
}

/** The scopes where `asked` goes above `granted`. */
function overreach(asked, granted) {
  return Object.entries(asked)
    .filter(([scope, level]) => LEVEL[level] > LEVEL[granted[scope] || "none"])
    .map(
      ([scope, level]) =>
        `${scope}: ${level} (granted ${granted[scope] || "none"})`
    );
}

const files = fs
  .readdirSync(path.join(ROOT, DIR))
  .filter((f) => /\.ya?ml$/.test(f));
const workflows = Object.fromEntries(
  files.map((f) => [`./${DIR}/${f}`, load(`${DIR}/${f}`)])
);

/** Every local reusable workflow call: caller file, job, called file and what the call grants. */
const calls = [];
for (const [file, workflow] of Object.entries(workflows)) {
  for (const [job, spec] of Object.entries(workflow.jobs || {})) {
    if (typeof spec.uses !== "string" || !spec.uses.startsWith(`./${DIR}/`))
      continue;
    const granted = levels(spec.permissions) || levels(workflow.permissions);
    calls.push({ file, job, called: spec.uses, granted });
  }
}

test("the workflows make at least the two calls deploy.yml is known to make", () => {
  const deployCalls = calls
    .filter((c) => c.file.endsWith("/deploy.yml"))
    .map((c) => c.called);
  assert.ok(deployCalls.includes(`./${DIR}/site.yml`));
  assert.ok(deployCalls.includes(`./${DIR}/smoke.yml`));
});

for (const call of calls) {
  test(`${path.basename(call.file)} job ${call.job} grants what ${path.basename(call.called)} asks for`, () => {
    const called = workflows[call.called];
    assert.ok(called, `${call.called} does not exist`);
    assert.ok(
      call.granted,
      `${call.file} job ${call.job} names no permissions and neither does its workflow, so the call gets the repository default`
    );
    const top = levels(called.permissions);
    const problems = [];
    for (const [job, spec] of Object.entries(called.jobs || {})) {
      const asked = levels(spec.permissions) || top;
      if (!asked) continue;
      const over = overreach(asked, call.granted);
      if (over.length) problems.push(`${job} asks for ${over.join(", ")}`);
    }
    assert.deepStrictEqual(
      problems,
      [],
      `GitHub would not start a run of ${call.file}`
    );
  });
}

test("the check sees an overreach the way GitHub does", () => {
  const granted = levels({ contents: "read" });
  assert.deepStrictEqual(
    overreach(levels({ contents: "read", actions: "read" }), granted),
    ["actions: read (granted none)"]
  );
  assert.deepStrictEqual(overreach(levels({ contents: "read" }), granted), []);
  assert.deepStrictEqual(
    overreach(levels("read-all"), levels("write-all")),
    []
  );
});

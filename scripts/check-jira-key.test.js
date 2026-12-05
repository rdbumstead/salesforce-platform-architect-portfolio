// Tests for the Jira key check. Run with: node --test scripts/check-jira-key.test.js

const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const { spawnSync } = require("child_process");

const {
  hasKey,
  checkPullRequest,
  checkBranch,
  branchesFromPrePush
} = require("./check-jira-key.js");

const SCRIPT = path.join(__dirname, "check-jira-key.js");
const SHA = "a".repeat(40);
const ZERO = "0".repeat(40);

test("finds a key in a branch name or a title", () => {
  assert.ok(hasKey("feat/SPAP-125-jira-keys"));
  assert.ok(hasKey("ci: check keys (R30-4, SPAP-125)"));
  assert.ok(!hasKey("feat/spap-125-lower-case"));
  assert.ok(!hasKey("feat/XSPAP-125"));
  assert.ok(!hasKey("SPAP-"));
});

test("a pull request passes on a key in the branch or the title", () => {
  assert.ok(checkPullRequest({ branch: "ci/SPAP-125-keys", title: "Keys" }).ok);
  assert.ok(
    checkPullRequest({ branch: "ci/keys", title: "Keys (SPAP-125)" }).ok
  );
});

test("a pull request passes on the no-jira label, as a string or a label object", () => {
  assert.ok(
    checkPullRequest({
      branch: "chore/bump",
      title: "Bump",
      labels: ["no-jira"]
    }).ok
  );
  assert.ok(
    checkPullRequest({
      branch: "chore/bump",
      title: "Bump",
      labels: [{ name: "no-jira" }]
    }).ok
  );
});

test("a Dependabot pull request passes without a key", () => {
  assert.ok(
    checkPullRequest({
      branch: "dependabot/npm_and_yarn/terser-5",
      title: "Bump"
    }).ok
  );
});

test("a pull request with no key and no label fails and says how to fix it", () => {
  const result = checkPullRequest({
    branch: "fix/site",
    title: "Fix the site",
    labels: ["ci"]
  });
  assert.strictEqual(result.ok, false);
  assert.match(result.reason, /no-jira/);
  assert.match(result.reason, /SPAP-125/);
});

test("a branch passes with a key, the no-jira/ prefix, or as main", () => {
  assert.ok(checkBranch("feat/SPAP-125-keys").ok);
  assert.ok(checkBranch("no-jira/bump-terser").ok);
  assert.ok(checkBranch("main").ok);
  assert.strictEqual(checkBranch("feat/keys").ok, false);
});

test("pre-push input yields the pushed branches and skips deletes and tags", () => {
  const input = [
    `refs/heads/feat/a ${SHA} refs/heads/feat/a ${ZERO}`,
    `(delete) ${ZERO} refs/heads/old ${SHA}`,
    `refs/tags/v1 ${SHA} refs/tags/v1 ${ZERO}`,
    ""
  ].join("\n");
  assert.deepStrictEqual(branchesFromPrePush(input), ["feat/a"]);
});

function run(args, options) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: "utf8",
    ...options
  });
}

test("the pull request mode exits 0 on a pass and 1 on a failure", () => {
  const env = {
    ...process.env,
    PR_BRANCH: "fix/site",
    PR_TITLE: "Fix",
    PR_LABELS: "[]"
  };
  assert.strictEqual(run([], { env }).status, 1);
  assert.strictEqual(
    run([], { env: { ...env, PR_TITLE: "Fix (SPAP-125)" } }).status,
    0
  );
  assert.strictEqual(
    run([], { env: { ...env, PR_LABELS: '["no-jira"]' } }).status,
    0
  );
  assert.strictEqual(
    run([], { env: { ...env, PR_LABELS: "not json" } }).status,
    1
  );
});

test("the pre-push mode refuses a branch with no key", () => {
  const bad = `refs/heads/fix/site ${SHA} refs/heads/fix/site ${ZERO}\n`;
  const good = `refs/heads/fix/SPAP-125-site ${SHA} refs/heads/fix/SPAP-125-site ${ZERO}\n`;
  const refused = run(["--pre-push"], { input: bad });
  assert.strictEqual(refused.status, 1);
  assert.match(refused.stderr, /git branch -m/);
  assert.strictEqual(run(["--pre-push"], { input: good }).status, 0);
  assert.strictEqual(run(["--pre-push"], { input: "" }).status, 0);
});

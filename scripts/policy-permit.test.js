// Tests for the policy PERMIT path in deploy.yml: a merge that changes prod.yaml and no metadata
// waits for the approval, gets a PERMIT of kind policy and moves the deployed tag.
// Run: node --test scripts/policy-permit.test.js
// The first tests read deploy.yml and prod.yaml. The rest take the plan step and the GlassOps
// step out of deploy.yml and run them in bash, in a throwaway git repository with a fake docker,
// so what they check is what the runner runs. No network and no org. They need bash, git and jq.

const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync, spawnSync } = require("child_process");
const yaml = require("js-yaml");

const ROOT = path.join(__dirname, "..");
const read = (file) =>
  fs.readFileSync(path.join(ROOT, file), "utf8").replace(/\r\n/g, "\n");
const deployText = () => read(".github/workflows/deploy.yml");
const jobs = () => yaml.load(deployText()).jobs;
const CONFIG = ".github/glassops/prod.yaml";
const TAG = "glassops/deployed/prod";

test("a push that changes only prod.yaml starts the deploy workflow", () => {
  const doc = yaml.load(deployText());
  // js-yaml reads the bare key on as the string on.
  assert.ok(doc.on.push.paths.includes(CONFIG));
  assert.strictEqual(doc.env.GLASSOPS_CONFIG, CONFIG);
  assert.strictEqual(doc.env.GLASSOPS_TAG, TAG);
});

test("prod.yaml keeps prior_policy on, which a policy PERMIT needs", () => {
  const prod = yaml.load(read(CONFIG));
  assert.strictEqual(prod.policy.prior_policy, true);
});

// The policy of a deploy is prod.yaml. A Rego file or a protected path would be policy too, and
// then the trigger, the plan step and this test all have to name it.
test("prod.yaml is the only policy file production reads", () => {
  const prod = yaml.load(read(CONFIG));
  assert.strictEqual(prod.policy.rego, undefined);
  assert.strictEqual(prod.policy.protected_paths, undefined);
});

test("the glassops job runs for a policy change, under the same approval", () => {
  const { plan, glassops } = jobs();
  assert.strictEqual(plan.outputs.policy, "${{ steps.plan.outputs.policy }}");
  assert.strictEqual(
    glassops.if,
    "needs.plan.outputs.changes == 'true' || needs.plan.outputs.policy == 'true'"
  );
  assert.strictEqual(glassops.environment, "glassops-deploy");
  assert.strictEqual(
    glassops.outputs.policy_moved,
    "${{ steps.glassops.outputs.policy_moved }}"
  );
});

test("the tag is pushed after a policy move, and nothing else in the job runs for one", () => {
  const steps = jobs().glassops.steps;
  const push = steps.find((step) => step.name === "Push the Deployed Tag");
  assert.strictEqual(
    push.if,
    "always() && (steps.glassops.outputs.deployed == 'true' || steps.glassops.outputs.policy_moved == 'true')"
  );
  for (const name of [
    "Render Mermaid Diagrams",
    "Deploy Mermaid Drawings",
    "Publish the Site",
    "Release the Agent"
  ]) {
    const step = steps.find((entry) => entry.name === name);
    assert.match(
      String(step.if),
      /steps\.glassops\.outputs\.deployed == 'true'/,
      name
    );
    assert.doesNotMatch(String(step.if), /policy_moved/, name);
  }
});

// GLASSOPS_PUSH_TAG=false stops the warning about a push the container cannot make. It is only
// safe while a later step pushes the tag, because the next plan starts from it.
test("deploy leaves the tag push to the step that makes it", () => {
  const steps = jobs().glassops.steps;
  const deploy = steps.findIndex((step) => step.id === "glassops");
  const push = steps.findIndex((step) => step.name === "Push the Deployed Tag");
  assert.match(
    steps[deploy].run,
    /G=\(docker run --rm -e GLASSOPS_PUSH_TAG=false\n/
  );
  assert.ok(push > deploy);
  assert.match(steps[push].run, /node scripts\/push-tag\.js "\$GLASSOPS_TAG"/);
});

// GitHub adds success() to a condition with no status function, and that is false when any job
// earlier in the chain was skipped. The manual job is skipped on every normal deploy, so a job
// after it without one never runs, and nothing says so.
test("every job after the manual one says what it does when a job before it was skipped", () => {
  const all = jobs();
  const before = (name) => {
    const seen = new Set();
    const queue = [all[name].needs || []].flat();
    while (queue.length) {
      const next = queue.pop();
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push(...[all[next].needs || []].flat());
    }
    return seen;
  };
  const after = Object.keys(all).filter((name) => before(name).has("manual"));
  assert.ok(after.includes("apex-tests") && after.includes("jest-tests"));
  assert.deepStrictEqual(
    after.filter((name) => !/\b(always|cancelled)\(\)/.test(all[name].if)),
    []
  );
});

test("the after deploy tests run only when the deploy job deployed something", () => {
  const all = jobs();
  for (const name of ["apex-tests", "jest-tests"]) {
    assert.strictEqual(
      all[name].if,
      "${{ !cancelled() && needs.deploy.result == 'success' && needs.deploy.outputs.deployed == 'true' }}",
      name
    );
  }
});

test("the site builds after a policy move only when docs changed too", () => {
  const all = jobs();
  assert.ok(all.site.needs.includes("glassops"));
  assert.ok(all.site.needs.includes("docs-cache"));
  assert.match(
    all.site.if,
    /&& \(needs\.glassops\.outputs\.policy_moved != 'true' \|\| needs\.docs-cache\.outputs\.changed == 'true'\)$/
  );
  assert.strictEqual(
    all["docs-cache"].outputs.changed,
    "${{ steps.docs.outputs.changed }}"
  );
});

// ---------------------------------------------------------------------------------------------
// The steps themselves, run in bash.

const BASH =
  process.platform === "win32" ? "C:/Program Files/Git/bin/bash.exe" : "bash";

// The fake GlassOps. It logs each call and writes the result files the step reads.
const FAKE_DOCKER = `#!/usr/bin/env bash
while [ $# -gt 0 ] && [ "$1" != "image" ]; do shift; done
shift
echo "$*" >> "$CALLS"
mkdir -p .glassops/results/ops .glassops/ops
case "$1" in
  plan) printf '{"status":"%s"}' "$FAKE_PLAN" > .glassops/results/plan.json ;;
  analyze)
    [ -n "$FAKE_ANALYZE_RESULT" ] && printf '%s' "$FAKE_ANALYZE_RESULT" > .glassops/results/analyze.json
    exit "$FAKE_ANALYZE" ;;
  gate)
    case "$*" in
      *--ops\\ *) printf '{"id":"ops","allow":true}' > "$OPS_PERMIT"; exit 0 ;;
    esac
    printf '{"id":"p1","kind":"%s","allow":%s}' "$FAKE_KIND" "$([ "$FAKE_GATE" = 0 ] && echo true || echo false)" > .glassops/permit.json
    exit "$FAKE_GATE" ;;
  deploy)
    printf '{"status":"pass","facts":{"deploy.policy_move":%s}}' "$FAKE_MOVE" > .glassops/results/deploy.json
    exit "$FAKE_DEPLOY" ;;
esac
exit 0
`;

// The real retry is tested on its own (sign-retry.test.js). This one only runs the command.
const FAKE_RETRY = `const { spawnSync } = require("child_process");
const command = process.argv.slice(process.argv.indexOf("--") + 1);
const bash = ${JSON.stringify(BASH)};
const run = spawnSync(bash, ["bin/" + command[0], ...command.slice(1)], { stdio: "inherit" });
process.exit(run.status === null ? 9 : run.status);
`;

function repo(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "policy-permit-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const origin = path.join(base, "origin.git");
  const dir = path.join(base, "work");
  const git = (...args) =>
    execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: "pipe" });
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  };
  execFileSync("git", ["init", "--quiet", "--bare", origin]);
  execFileSync("git", ["init", "--quiet", dir]);
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  git("config", "commit.gpgsign", "false");
  git("config", "core.hooksPath", path.join(base, "no-hooks"));
  git("remote", "add", "origin", origin);
  write(CONFIG, "coverage_min: 75\n");
  write(".github/workflows/deploy.yml", "one\n");
  write("scripts/sign-retry.js", FAKE_RETRY);
  write("bin/docker", FAKE_DOCKER);
  fs.chmodSync(path.join(dir, "bin/docker"), 0o755);
  const commit = (message) => {
    git("add", "-A");
    git("commit", "--quiet", "-m", message);
  };
  commit("deployed");
  const tag = () => {
    git("tag", "-f", TAG);
    git("push", "--quiet", "--force", "origin", `refs/tags/${TAG}`);
  };
  return { base, dir, write, commit, tag };
}

/** Runs one step of deploy.yml in the repository. Returns its exit code, outputs and calls. */
function runStep(where, job, id, env) {
  const step = jobs()[job].steps.find((entry) => entry.id === id);
  // The one expression left in these scripts names the run, for a call this path never makes.
  const script = step.run.replace(/\$\{\{[^}]*\}\}/g, "x");
  const file = (name) => path.join(where.base, `${name}.txt`);
  for (const name of ["output", "summary", "calls"]) {
    fs.writeFileSync(file(name), "");
  }
  fs.writeFileSync(
    path.join(where.base, "step.sh"),
    `export PATH="$PWD/bin:$PATH"\n${script}`
  );
  const slash = (text) => text.replace(/\\/g, "/");
  const run = spawnSync(BASH, ["-e", slash(path.join(where.base, "step.sh"))], {
    cwd: where.dir,
    encoding: "utf8",
    env: {
      ...process.env,
      GITHUB_OUTPUT: slash(file("output")),
      GITHUB_STEP_SUMMARY: slash(file("summary")),
      GITHUB_WORKSPACE: slash(where.dir),
      CALLS: slash(file("calls")),
      GLASSOPS_IMAGE: "image",
      GLASSOPS_ANALYZER_IMAGE: "image",
      FAKE_ANALYZE: "0",
      FAKE_ANALYZE_RESULT:
        '{"status":"pass","facts":{"analyze.sev1":0,"analyze.sev2":0}}',
      GLASSOPS_CONFIG: CONFIG,
      GLASSOPS_TAG: TAG,
      DEPLOY_OPERATIONS: "publish-event",
      OPS_PERMIT: ".glassops/ops/deploy-ops.json",
      SF_PORTFOLIO_ORG_ID: "00D000000000001",
      GLASSOPS_PERMIT_KEY: "test",
      FAKE_PLAN: "empty",
      FAKE_KIND: "policy",
      FAKE_GATE: "0",
      FAKE_DEPLOY: "0",
      FAKE_MOVE: "true",
      BEFORE: "",
      ...env
    }
  });
  const outputs = {};
  for (const line of fs.readFileSync(file("output"), "utf8").split("\n")) {
    const at = line.indexOf("=");
    if (at > 0) outputs[line.slice(0, at)] = line.slice(at + 1);
  }
  const calls = fs
    .readFileSync(file("calls"), "utf8")
    .split("\n")
    .filter(Boolean);
  return {
    code: run.status,
    text: `${run.stdout}${run.stderr}`,
    outputs,
    calls,
    names: calls.map((call) => call.split(" ")[0])
  };
}

const plan = (where, env) => runStep(where, "plan", "plan", env);

test("the plan step reports a policy change when only prod.yaml moved since the tag", (t) => {
  const where = repo(t);
  where.tag();
  where.write(CONFIG, "coverage_min: 90\n");
  where.commit("policy");
  const run = plan(where, {});
  assert.strictEqual(run.code, 0, run.text);
  assert.strictEqual(run.outputs.changes, "false");
  assert.strictEqual(run.outputs.policy, "true");
});

test("a policy change waits for the next push when an earlier run did not move the tag", (t) => {
  const where = repo(t);
  where.tag();
  where.write(CONFIG, "coverage_min: 90\n");
  where.commit("policy, not approved");
  where.write("docs/a.md", "later\n");
  where.commit("docs");
  assert.strictEqual(plan(where, {}).outputs.policy, "true");
});

test("a docs or workflow change asks for no approval", (t) => {
  const where = repo(t);
  where.tag();
  where.write("docs/a.md", "text\n");
  where.write(".github/workflows/deploy.yml", "two\n");
  where.commit("docs and a workflow");
  const run = plan(where, {});
  assert.strictEqual(run.code, 0, run.text);
  assert.strictEqual(run.outputs.changes, "false");
  assert.strictEqual(run.outputs.policy, "false");
});

test("a change with metadata and policy keeps the normal deploy path", (t) => {
  const where = repo(t);
  where.tag();
  where.write(CONFIG, "coverage_min: 90\n");
  where.commit("both");
  const run = plan(where, { FAKE_PLAN: "pass" });
  assert.strictEqual(run.outputs.changes, "true");
  assert.strictEqual(run.outputs.policy, "false");
});

test("with no deployed tag there is no policy change to move", (t) => {
  const where = repo(t);
  where.write(CONFIG, "coverage_min: 90\n");
  where.commit("policy");
  const run = plan(where, {});
  assert.strictEqual(run.code, 0, run.text);
  assert.strictEqual(run.outputs.policy, "false");
});

/** A repository with a policy change, ready for the GlassOps step. */
function policyRepo(t) {
  const where = repo(t);
  where.tag();
  where.write(CONFIG, "coverage_min: 90\n");
  where.commit("policy");
  return where;
}
const glassops = (where, env) =>
  runStep(where, "glassops", "glassops", {
    FROM: "tag",
    POLICY: "true",
    ...env
  });

test("a policy change is gated and moves the tag, and nothing is deployed", (t) => {
  const run = glassops(policyRepo(t), {});
  assert.strictEqual(run.code, 0, run.text);
  assert.deepStrictEqual(run.names, ["plan", "gate", "deploy", "report"]);
  assert.strictEqual(run.outputs.policy_moved, "true");
  assert.strictEqual(run.outputs.deployed, "false");
  assert.strictEqual(run.outputs.ops_permit, undefined);
  assert.strictEqual(run.outputs.permit_id, undefined);
  // The policy gate binds no exec step and no operations PERMIT, because none runs under it.
  assert.doesNotMatch(run.calls[1], /--exec-command|--ops/);
});

test("a denied policy change fails the job and never calls deploy", (t) => {
  const run = glassops(policyRepo(t), { FAKE_GATE: "1" });
  assert.strictEqual(run.code, 1);
  assert.deepStrictEqual(run.names, ["plan", "gate", "report"]);
  assert.strictEqual(run.outputs.policy_moved, undefined);
});

test("a deploy that does not report the move fails the job", (t) => {
  for (const env of [{ FAKE_DEPLOY: "1" }, { FAKE_MOVE: "false" }]) {
    const run = glassops(policyRepo(t), env);
    assert.strictEqual(run.code, 1, JSON.stringify(env));
    assert.strictEqual(run.outputs.policy_moved, undefined);
    assert.strictEqual(run.outputs.deployed, "false");
  }
});

test("an empty plan with no policy change is never gated", (t) => {
  const run = glassops(policyRepo(t), { POLICY: "false" });
  assert.strictEqual(run.code, 0, run.text);
  assert.deepStrictEqual(run.names, ["plan", "report"]);
});

test("a plan with metadata takes the full path even when the policy flag is set", (t) => {
  const run = glassops(policyRepo(t), {
    FAKE_PLAN: "pass",
    FAKE_KIND: "",
    FAKE_MOVE: "false"
  });
  assert.strictEqual(run.code, 0, run.text);
  assert.deepStrictEqual(run.names, [
    "plan",
    "analyze",
    "validate",
    "gate",
    "gate",
    "run",
    "deploy",
    "verify",
    "report"
  ]);
  assert.strictEqual(run.outputs.deployed, "true");
  assert.strictEqual(run.outputs.policy_moved, undefined);
});

// The gate skips analyzer_max_severity when it has no analyzer counts, so a missing or failed
// analyzer run has to stop the job itself, or the rule would be off without anyone knowing.
test("a deploy stops before validate when the analyzer did not finish", (t) => {
  const broken = [
    { FAKE_ANALYZE: "2", FAKE_ANALYZE_RESULT: '{"status":"error","facts":{}}' },
    { FAKE_ANALYZE: "2", FAKE_ANALYZE_RESULT: "" },
    { FAKE_ANALYZE_RESULT: "" },
    { FAKE_ANALYZE_RESULT: '{"status":"empty","facts":{}}' },
    { FAKE_ANALYZE_RESULT: '{"status":"pass","facts":{}}' }
  ];
  for (const env of broken) {
    const run = glassops(policyRepo(t), {
      FAKE_PLAN: "pass",
      FAKE_KIND: "",
      FAKE_MOVE: "false",
      ...env
    });
    assert.strictEqual(run.code, 1, JSON.stringify(env));
    assert.deepStrictEqual(run.names, ["plan", "analyze", "report"]);
    assert.strictEqual(run.outputs.deployed, "false");
    assert.match(run.text, /::error::The Code Analyzer did not finish/);
  }
});

test("the analyzer container gets no variable from the job", () => {
  const step = jobs().glassops.steps.find((entry) => entry.id === "glassops");
  const calls = step.run
    .split("\n")
    .filter((line) => line.includes('"$GLASSOPS_ANALYZER_IMAGE"'));
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(
    calls[0].trim(),
    'docker run --rm -v "$GITHUB_WORKSPACE:/work" -w /work "$GLASSOPS_ANALYZER_IMAGE" analyze --config "$GLASSOPS_CONFIG" --ci local'
  );
});

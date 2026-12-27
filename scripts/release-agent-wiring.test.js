// Tests for how scripts/release-agent.js is wired into the pipelines.
// Run: node --test scripts/release-agent-wiring.test.js
// No org, no git and no network. They read .forceignore, the GlassOps configs and the two
// workflows. The deploy's PERMIT binds the SHA-256 of the agent step's run text, so prod.yaml and
// the gate's --exec-command must match byte for byte, and the agent user must reach one step only.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const yaml = require("js-yaml");
const { FOLDERS, parseArgs } = require("./release-agent.js");

const ROOT = path.join(__dirname, "..");
const read = (file) =>
  fs.readFileSync(path.join(ROOT, file), "utf8").replace(/\r\n/g, "\n");

const PROD_RUN = 'node scripts/release-agent.js --from "$AGENT_RELEASE_FROM"';
const SCRATCH_RUN =
  "node scripts/release-agent.js --without-agent-user --ignore-conflicts";
const MANUAL_RUN =
  'node scripts/release-agent.js --target-org portfolio --expect-org-id "$SF_PORTFOLIO_ORG_ID"';
const AGENT_TAG = "agent/deployed/prod";
const SOURCE = "packages/portfolio-site/main/default";
// Trusts the mounted checkout for the script's git calls inside the container.
const SAFE_DIRECTORY =
  "-e GIT_CONFIG_COUNT=1 -e GIT_CONFIG_KEY_0=safe.directory -e GIT_CONFIG_VALUE_0=/work";

/** The run text of one exec step of a GlassOps config's pipelines block. */
function pipelineRun(file, name, target) {
  const text = read(file);
  const block = text.slice(text.indexOf("\npipelines:\n"));
  const match = block.match(
    new RegExp(
      `\\n {2}${name}:\\n {4}- step: exec\\n {6}run: (.+)\\n {6}target: ${target}(?=\\n)`
    )
  );
  assert.ok(match, `${file} has a ${name} exec step on ${target}`);
  return match[1];
}

/** One job of a workflow, from its key to the next job key. */
function jobText(text, name) {
  const start = text.indexOf(`\n  ${name}:\n`);
  assert.ok(start > 0, `a ${name} job`);
  const next = text.slice(start + 1).search(/\n {2}[a-z_-]+:\n/);
  return text.slice(start, next < 0 ? undefined : start + 1 + next);
}

const deployText = () => read(".github/workflows/deploy.yml");
const deployDoc = () => yaml.load(deployText());
const step = (job, name) => {
  const found = job.steps.find((s) => s.name === name);
  assert.ok(found, `a step named ${name}`);
  return found;
};

test("the agent run text is the same in prod.yaml and the deploy gate, byte for byte", () => {
  const prod = pipelineRun(".github/glassops/prod.yaml", "agent", "prod");
  assert.strictEqual(prod, PROD_RUN);
  const deploy = deployText();
  const env = deploy.match(/^ {2}GLASSOPS_AGENT_RUN: (.+)$/m);
  assert.ok(env, "deploy.yml sets GLASSOPS_AGENT_RUN");
  assert.strictEqual(env[1], prod);
  // The parsed value as well, so YAML quoting cannot change what the gate hashes.
  assert.strictEqual(deployDoc().env.GLASSOPS_AGENT_RUN, prod);
  assert.match(
    deploy,
    /gate --target prod --config "\$GLASSOPS_CONFIG" (?:--exec-command "\$GLASSOPS_[A-Z]+_RUN" )*--exec-command "\$GLASSOPS_AGENT_RUN"/
  );
});

test("publish is still the first pipeline in prod.yaml and ci-scratch.yaml", () => {
  for (const file of [
    ".github/glassops/prod.yaml",
    ".github/glassops/ci-scratch.yaml"
  ]) {
    const doc = yaml.load(read(file));
    assert.strictEqual(Object.keys(doc.pipelines)[0], "publish", file);
  }
});

test("the scratch agent step runs with no agent user and conflicts ignored, flags the script knows", () => {
  const scratch = pipelineRun(
    ".github/glassops/ci-scratch.yaml",
    "agent",
    "ci-scratch"
  );
  assert.strictEqual(scratch, SCRATCH_RUN);
  const args = scratch.split(" ").slice(2);
  const options = parseArgs(args, { SF_TARGET_ORG: "scratch" });
  assert.strictEqual(options.withoutAgentUser, true);
  assert.strictEqual(options.ignoreConflicts, true);
  assert.strictEqual(options.from, null);
});

test("the production run text parses, and needs the agent user", () => {
  const args = ["--from", "0123456789abcdef0123456789abcdef01234567"];
  const options = parseArgs(args, {
    SF_TARGET_ORG: "prod",
    SF_AGENT_USERNAME: "agent.user@example.invalid"
  });
  assert.strictEqual(options.withoutAgentUser, false);
  assert.strictEqual(options.from, args[1]);
  // The empty tree, which the plan job uses when the agent has no tag yet, is a valid --from.
  assert.strictEqual(
    parseArgs(["--from", "4b825dc642cb6eb9a060e54bf8d69288fbee4904"], {
      SF_TARGET_ORG: "prod",
      SF_AGENT_USERNAME: "agent.user@example.invalid"
    }).from,
    "4b825dc642cb6eb9a060e54bf8d69288fbee4904"
  );
  assert.throws(() => parseArgs(args, { SF_TARGET_ORG: "prod" }));
});

test(".forceignore leaves out exactly the script's four folders", () => {
  const lines = read(".forceignore")
    .split("\n")
    .map((line) => line.trim());
  for (const folder of FOLDERS)
    assert.ok(lines.includes(`**/${folder}/**`), `.forceignore has ${folder}`);
  const agentLines = lines.filter((line) =>
    /^\*\*\/(bots|genAi[A-Za-z]+)\/\*\*$/.test(line)
  );
  assert.deepStrictEqual(
    agentLines,
    FOLDERS.map((folder) => `**/${folder}/**`)
  );
});

test("the plan job finds agent changes from the agent's own tag, or the empty tree", () => {
  const doc = deployDoc();
  assert.strictEqual(doc.env.AGENT_TAG, AGENT_TAG);
  assert.notStrictEqual(doc.env.AGENT_TAG, doc.env.GLASSOPS_TAG);
  assert.deepStrictEqual(
    doc.env.AGENT_PATHS.split(" "),
    FOLDERS.map((folder) => `${SOURCE}/${folder}`)
  );
  const plan = doc.jobs.plan;
  assert.strictEqual(plan.outputs.agent, "${{ steps.agent.outputs.changed }}");
  assert.strictEqual(
    plan.outputs.agent_from,
    "${{ steps.agent.outputs.from }}"
  );
  const run = step(plan, "Agent Changes").run;
  assert.match(
    run,
    /refs\/tags\/agent\/deployed\/\*:refs\/tags\/agent\/deployed\/\*/
  );
  assert.match(
    run,
    /git rev-parse -q --verify "refs\/tags\/\$AGENT_TAG\^\{commit\}"/
  );
  assert.match(run, /git hash-object -t tree \/dev\/null/);
  assert.match(run, /git diff --quiet "\$FROM" HEAD -- \$AGENT_PATHS/);
});

test("the agent step runs after the publish, only after a verified deploy that changed the agent", () => {
  const job = deployDoc().jobs.glassops;
  const names = job.steps.map((s) => s.name);
  const agentAt = names.indexOf("Release the Agent");
  assert.ok(agentAt > names.indexOf("Publish the Site"), "after the publish");
  assert.ok(
    agentAt > names.indexOf("Push the Deployed Tag"),
    "after the main tag moves"
  );
  assert.ok(
    agentAt < names.indexOf("Pack the Evidence"),
    "before the evidence is packed"
  );
  const agent = job.steps[agentAt];
  assert.strictEqual(agent.id, "agent");
  assert.strictEqual(agent["continue-on-error"], true);
  assert.strictEqual(
    agent.if,
    "${{ !cancelled() && steps.glassops.outcome == 'success' && steps.glassops.outputs.deployed == 'true' && needs.plan.outputs.agent == 'true' }}"
  );
  assert.strictEqual(
    agent.env.AGENT_RELEASE_FROM,
    "${{ needs.plan.outputs.agent_from }}"
  );
  assert.match(
    agent.run,
    /run agent --config "\$GLASSOPS_CONFIG" --results-dir \.glassops\/results\/agent/
  );
  assert.ok(agent.run.includes("-e SF_AGENT_USERNAME -e AGENT_RELEASE_FROM"));
  assert.ok(agent.run.includes(SAFE_DIRECTORY));
  assert.strictEqual(job.outputs.agent, "${{ steps.agent.outputs.result }}");
  // The publish keeps its own condition, so a failed agent step can never skip it.
  assert.strictEqual(
    step(job, "Publish the Site").if,
    "success() && steps.glassops.outputs.deployed == 'true'"
  );
});

test("the agent's tag moves only after the script exits 0", () => {
  const run = step(deployDoc().jobs.glassops, "Release the Agent").run;
  const success = run.indexOf("if [ $RUN_EXIT -eq 0 ]; then");
  const tag = run.indexOf('git tag -f "$AGENT_TAG" HEAD');
  const push = run.indexOf('node scripts/push-tag.js "$AGENT_TAG"');
  const failure = run.indexOf('echo "result=failed, glassops run exit');
  assert.ok(success > 0 && tag > success && push > tag && failure > push);
  assert.strictEqual(run.split('git tag -f "$AGENT_TAG"').length, 2);
  for (const code of ["1", "2", "3", "4", "*"])
    assert.ok(
      run.includes(`\n  ${code}) echo "::error::`),
      `exit ${code} has a message`
    );
});

test("only the two agent steps get SF_AGENT_USERNAME, and pr.yml never does", () => {
  const deploy = deployText();
  const doc = deployDoc();
  const readers = [];
  for (const [jobName, job] of Object.entries(doc.jobs)) {
    if (job.env && "SF_AGENT_USERNAME" in job.env)
      readers.push(`${jobName} job env`);
    for (const s of job.steps || [])
      if (s.env && "SF_AGENT_USERNAME" in s.env)
        readers.push(`${jobName}: ${s.name}`);
  }
  assert.deepStrictEqual(readers, [
    "glassops: Release the Agent",
    "manual: Release the Agent"
  ]);
  assert.ok(!("SF_AGENT_USERNAME" in doc.env));
  assert.strictEqual(deploy.split("secrets.SF_AGENT_USERNAME").length, 3);
  assert.strictEqual(deploy.split("-e SF_AGENT_USERNAME").length, 2);
  assert.doesNotMatch(
    read(".github/workflows/pr.yml"),
    /secrets\.SF_AGENT_USERNAME|-e SF_AGENT_USERNAME|SF_AGENT_USERNAME:/
  );
});

test("the run ends red in deploy-status when the agent release failed", () => {
  const job = deployDoc().jobs["deploy-status"];
  assert.ok(job.needs.includes("glassops"));
  const summary = step(job, "Generate Deployment Summary");
  assert.strictEqual(summary.env.AGENT, "${{ needs.glassops.outputs.agent }}");
  assert.match(summary.run, /AGENT_FAILED=true/);
  assert.match(
    summary.run,
    /if \[ "\$AGENT_FAILED" = true \]; then\n[^\n]+\n\s+exit 1/
  );
});

test("a run by hand has an agent mode that releases on its own login", () => {
  const doc = deployDoc();
  const options = doc.on.workflow_dispatch.inputs.deployment_mode.options;
  assert.deepStrictEqual(options, ["delta", "full", "destructive", "agent"]);
  const manual = doc.jobs.manual;
  assert.match(manual.if, /inputs\.deployment_mode == 'agent'/);
  assert.strictEqual(manual.permissions.contents, "write");
  const release = step(manual, "Release the Agent");
  assert.strictEqual(release.if, "inputs.deployment_mode == 'agent'");
  assert.ok(release.run.includes(MANUAL_RUN));
  assert.strictEqual(
    step(manual, "Execute Deployment").if,
    "inputs.deployment_mode != 'agent'"
  );
  // The manual job never signs a PERMIT.
  assert.doesNotMatch(jobText(deployText(), "manual"), /id-token/);
});

test("the pull request runs the script's tests and releases the agent to the scratch org", () => {
  const pr = read(".github/workflows/pr.yml");
  const doc = yaml.load(pr);
  const checks = step(doc.jobs["quality-check"], "Agent Release Script").run;
  assert.ok(checks.includes("node --test scripts/release-agent.test.js"));
  assert.ok(
    checks.includes("node --test scripts/release-agent-wiring.test.js")
  );
  const scratch = step(
    doc.jobs["scratch-org-test"],
    "Deploy & Test (Scratch Mode - FULL)"
  ).run;
  const deployAt = scratch.indexOf("deploy --target ci-scratch --permit");
  const agentAt = scratch.indexOf(
    "run agent --config .github/glassops/ci-scratch.yaml --results-dir .glassops/results/agent --ci local"
  );
  assert.ok(
    deployAt >= 0 && agentAt > deployAt,
    "the release runs after the deploy"
  );
  assert.ok(scratch.includes(SAFE_DIRECTORY));
});

test("the shared temp folder of the scratch job is outside the project and mounted wherever it is used", () => {
  const job = yaml.load(read(".github/workflows/pr.yml")).jobs[
    "scratch-org-test"
  ];
  // sf skips files under a dot folder in a project. With the temp folder in the checkout, the
  // new org's settings did not deploy, and the job fell back without running a test.
  const folder = job.env.GLASSOPS_TMPDIR;
  assert.match(folder, /^\/[a-z-]+$/);
  assert.notStrictEqual(folder, "/work");
  const runs = job.steps.map((entry) => entry.run || "").join("\n");
  const uses = runs.split('-e TMPDIR="$GLASSOPS_TMPDIR"').length - 1;
  const mounts =
    runs.split(
      '-e TMPDIR="$GLASSOPS_TMPDIR" -v "$RUNNER_TEMP/glassops-tmp:$GLASSOPS_TMPDIR"'
    ).length - 1;
  assert.ok(uses >= 9, `${uses} commands share the folder`);
  assert.strictEqual(mounts, uses);
  assert.ok(
    step(job, "Create Scratch Org (GlassOps)").run.includes(
      'mkdir -p "$RUNNER_TEMP/glassops-tmp"'
    )
  );
});

test("no workflow command glues an argument list to the word beside it", () => {
  // ci-scratch"${C[@]}" turns the target and --config into one argument, and the command after it
  // is then read wrong. Bash accepts it, so only a run would show it.
  const folder = ".github/workflows";
  const glued = [];
  for (const file of fs.readdirSync(path.join(ROOT, folder)))
    read(`${folder}/${file}`)
      .split("\n")
      .forEach((line, index) => {
        if (/[^\s(]"\$\{\w+\[@\]\}"|"\$\{\w+\[@\]\}"[^\s)]/.test(line))
          glued.push(`${file}:${index + 1}`);
      });
  assert.deepStrictEqual(glued, []);
});

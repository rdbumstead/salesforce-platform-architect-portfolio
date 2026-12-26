// Tests for the pull request preview under a read PERMIT. Run: node --test scripts/site-preview.test.js
// They read .github/workflows/site-preview.yml, .github/workflows/site.yml and
// .github/glassops/site-read.yaml, and fail when the three drift apart or when a job gains more
// than it needs. Site Preview Read starts on workflow_run from main, so it must never check
// out, install or run the pull request's code. It makes the PERMIT, runs the read and uploads
// the results as data. The pull request's own run builds and deploys the preview.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const yaml = require("js-yaml");

const ROOT = path.join(__dirname, "..");
const read = (file) =>
  fs.readFileSync(path.join(ROOT, file), "utf8").replace(/\r\n/g, "\n");

const PREVIEW_FILE = ".github/workflows/site-preview.yml";
const SITE_FILE = ".github/workflows/site.yml";
const CONFIG_FILE = ".github/glassops/site-read.yaml";
const preview = yaml.load(read(PREVIEW_FILE));
const site = yaml.load(read(SITE_FILE));
const config = yaml.load(read(CONFIG_FILE));
const REPO = "rdbumstead/salesforce-platform-architect-portfolio";
const IDENTITY = `https://github.com/${REPO}/.github/workflows/site-preview.yml@refs/heads/main`;

/** The only scripts the trusted workflow runs, all from main's checkout. */
const TRUSTED_SCRIPTS = [
  "web/build/preview-reads.mjs",
  "scripts/export-needs-production.js"
];
/** The only actions the trusted workflow uses. */
const TRUSTED_ACTIONS = [
  "actions/checkout@v4",
  "actions/setup-node@v4",
  "actions/download-artifact@v4",
  "actions/upload-artifact@v4"
];

const jobText = (job) => JSON.stringify(preview.jobs[job]);
const steps = (doc, job) => doc.jobs[job].steps;
const step = (doc, job, name) => {
  const found = steps(doc, job).find((s) => s.name === name || s.id === name);
  assert.ok(found, `${job} has no step ${name}`);
  return found;
};
const allPreviewSteps = () =>
  Object.entries(preview.jobs).flatMap(([job, body]) =>
    body.steps.map((s) => ({ job, ...s }))
  );

test("Site Preview Read starts only when a Static Site run is requested", () => {
  assert.deepStrictEqual(Object.keys(preview.on), ["workflow_run"]);
  assert.deepStrictEqual(preview.on.workflow_run.workflows, [site.name]);
  assert.deepStrictEqual(preview.on.workflow_run.types, ["requested"]);
  assert.deepStrictEqual(preview.permissions, {});
});

test("only pull requests from this repository are read", () => {
  for (const job of ["request", "answer"]) {
    const condition = preview.jobs[job].if;
    assert.match(condition, /workflow_run\.event == 'pull_request'/, job);
    assert.match(
      condition,
      /workflow_run\.head_repository\.full_name == github\.repository/,
      job
    );
  }
  assert.deepStrictEqual(preview.jobs.read.needs, ["request"]);
});

test("a pull request opened by a bot or from a fork gets no read on either side", () => {
  const run = step(preview, "request", "pr").run;
  assert.match(run, /if \[ "\$USER_TYPE" != "User" \]; then\n\s*stop none /);
  assert.match(
    run,
    /if \[ "\$REPO" != "\$GITHUB_REPOSITORY" \]; then\n\s*stop none /
  );
  assert.match(run, /\.user\.type\]/);
  const gate =
    /github\.event\.pull_request\.head\.repo\.full_name == github\.repository/;
  const person = /github\.event\.pull_request\.user\.type != 'Bot'/;
  assert.match(site.jobs.build.env.PREVIEW_READ, gate);
  assert.match(site.jobs.build.env.PREVIEW_READ, person);
  assert.match(site.jobs.preview.if, gate);
  assert.match(site.jobs.preview.if, person);
  ["Plan the preview reads", "Upload the preview read request"].forEach(
    (name) =>
      assert.strictEqual(
        step(site, "build", name).if,
        "env.PREVIEW_READ == 'true'",
        name
      )
  );
});

test("the trusted workflow never checks out anything but main", () => {
  allPreviewSteps()
    .filter((s) => /^actions\/checkout@/.test(s.uses || ""))
    .forEach((s) => {
      const options = s.with || {};
      assert.strictEqual(
        options.ref,
        undefined,
        `${s.job}: ${s.name} sets a ref`
      );
      assert.strictEqual(
        options.repository,
        undefined,
        `${s.job}: ${s.name} sets a repository`
      );
      assert.strictEqual(
        options["persist-credentials"],
        false,
        `${s.job}: ${s.name}`
      );
    });
  const text = read(PREVIEW_FILE);
  const branchUses = text
    .split("\n")
    .filter((line) => line.includes("head_branch"));
  assert.deepStrictEqual(
    branchUses.map((line) => line.trim().split(":")[0]),
    ["group"],
    "the head branch names only the concurrency group"
  );
  const shaUses = text
    .split("\n")
    .filter((line) => line.includes("workflow_run.head_sha"));
  assert.deepStrictEqual(
    shaUses.map((line) => line.trim().split(":")[0]),
    ["PR_HEAD"]
  );
});

test("the trusted workflow installs nothing and runs only main's own scripts", () => {
  allPreviewSteps().forEach((s) => {
    if (s.uses) {
      assert.ok(
        TRUSTED_ACTIONS.includes(s.uses),
        `${s.job}: ${s.name} uses ${s.uses}`
      );
      if (s.uses.startsWith("actions/setup-node")) {
        assert.deepStrictEqual(
          Object.keys(s.with),
          ["node-version"],
          `${s.job}: ${s.name} keeps no cache`
        );
      }
      if (s.uses.startsWith("actions/download-artifact")) {
        assert.match(
          s.with.path,
          /^\$\{\{ runner\.temp \}\}\//,
          `${s.job}: ${s.name} downloads into the workspace`
        );
      }
    }
    const run = s.run || "";
    assert.doesNotMatch(
      run,
      /\b(npm|npx|yarn|pnpm|corepack)\b/,
      `${s.job}: ${s.name} installs or runs a package`
    );
    assert.doesNotMatch(
      run,
      /\bactions\/cache\b|\bcache\b/i,
      `${s.job}: ${s.name} touches a cache`
    );
    for (const match of run.matchAll(/\bnode\s+(?!-)(\S+)/g)) {
      const script = match[1];
      assert.ok(
        TRUSTED_SCRIPTS.includes(script),
        `${s.job}: ${s.name} runs ${script}`
      );
      assert.ok(
        fs.existsSync(path.join(ROOT, script)),
        `${script} is not in the repository`
      );
    }
  });
  const dockerRuns = allPreviewSteps().flatMap((s) =>
    [...(s.run || "").matchAll(/.*docker run\b.*/g)].map(
      (m) => `${s.job}: ${m[0].trim()}`
    )
  );
  assert.deepStrictEqual(
    dockerRuns,
    ["read: G=(docker run --rm"],
    "docker runs only the GlassOps image, once"
  );
  const gateRun = step(preview, "read", "read").run;
  assert.match(
    gateRun,
    /-v "\$GITHUB_WORKSPACE:\/work" -w \/work "\$GLASSOPS_IMAGE"\)/
  );
});

test("the read request is checked by main's script before the gate", () => {
  const names = steps(preview, "read").map((s) => s.name);
  const check = names.indexOf("Check the read request");
  const gate = names.indexOf("GlassOps gate, read and evidence");
  assert.ok(check >= 0 && gate > check);
  assert.strictEqual(
    step(preview, "read", "Check the read request").run,
    'node web/build/preview-reads.mjs check "$RUNNER_TEMP/request/request.json" "$READS_FILE"'
  );
});

/** The GlassOps release that signs read results. The read and the check that reads it agree. */
const SIGNED_READ_IMAGE =
  "ghcr.io/glassops-platform/glassops:1.10.0-rc.3@sha256:edaffbfbc7fe3141a726c0e7cf3d25e81865713cbadf908c11fd71f67ce3bfeb";

test("the GlassOps image is pinned by digest, the same in the read and in the check", () => {
  const pinned =
    /^ghcr\.io\/glassops-platform\/glassops(:[0-9][0-9A-Za-z.-]*)?@sha256:[0-9a-f]{64}$/;
  assert.match(preview.env.GLASSOPS_IMAGE, pinned);
  assert.match(site.jobs.preview.env.GLASSOPS_IMAGE, pinned);
  assert.strictEqual(preview.env.GLASSOPS_IMAGE, SIGNED_READ_IMAGE);
  assert.strictEqual(site.jobs.preview.env.GLASSOPS_IMAGE, SIGNED_READ_IMAGE);
  assert.strictEqual(preview.env.GLASSOPS_CONFIG, CONFIG_FILE);
});

test("every workflow pins the same image, so the read, the check, the gate and the deploy never mix images", () => {
  const dir = path.join(ROOT, ".github/workflows");
  const files = fs.readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));
  const pins = files.flatMap((f) =>
    (
      read(`.github/workflows/${f}`).match(
        /ghcr\.io\/glassops-platform\/glassops[:@][^\s"']*/g
      ) || []
    ).map((image) => ({ file: f, image }))
  );
  assert.deepStrictEqual(
    pins.filter((pin) => pin.image !== SIGNED_READ_IMAGE),
    []
  );
  assert.deepStrictEqual([...new Set(pins.map((pin) => pin.file))].sort(), [
    "deploy.yml",
    "drill.yml",
    "keep-alive.yml",
    "ops.yml",
    "pr.yml",
    "site-preview.yml",
    "site.yml",
    "smoke.yml"
  ]);
});

// The gate signs the PERMIT and the op signs the read statement, both with Sigstore, so both get
// the sign in token through one SIGN array. GlassOps strips it from the read script's own
// environment. evidence pack signs nothing and keeps the plain array.
test("the read job alone can sign, and the gate and op calls both get the sign in token", () => {
  const signers = Object.entries(preview.jobs)
    .filter(([, job]) => job.permissions && job.permissions["id-token"])
    .map(([name]) => name);
  assert.deepStrictEqual(signers, ["read"]);
  const run = step(preview, "read", "read").run;
  const withToken = run
    .split("\n")
    .filter((line) => line.includes("ACTIONS_ID_TOKEN_REQUEST_TOKEN"));
  assert.strictEqual(withToken.length, 1);
  assert.match(withToken[0], /^\s*SIGN=/);
  assert.match(run, /"\$\{SIGN\[@\]\}" gate --read site-export /);
  assert.match(run, /"\$\{SIGN\[@\]\}" op site-export /);
  assert.doesNotMatch(run, /"\$\{G\[@\]\}" (gate|op) /);
  assert.match(run, /"\$\{G\[@\]\}" evidence pack /);
});

test("the read logins live in the read job alone, with no deploy credential anywhere", () => {
  const text = jobText("read");
  assert.match(text, /secrets\.SF_PREVIEW_READ_AUTH_URL/);
  assert.match(text, /secrets\.SF_PREVIEW_INSPECT_AUTH_URL/);
  assert.strictEqual(preview.jobs.read.environment, "site-preview-read");
  Object.keys(preview.jobs).forEach((name) => {
    assert.doesNotMatch(
      jobText(name),
      /SFDX_|GLASSOPS_PERMIT_KEY|CLOUDFLARE|CF_ACCESS/,
      name
    );
    if (name !== "read") {
      assert.doesNotMatch(jobText(name), /secrets\./, name);
      assert.strictEqual(preview.jobs[name].environment, undefined, name);
    }
  });
});

test("only a reserve stop falls back, every other outcome fails the read job", () => {
  const run = step(preview, "read", "read").run;
  assert.match(
    run,
    /OUTCOME=\$\(node web\/build\/preview-reads\.mjs outcome --gate "\$GATE_EXIT" --op "\$OP_EXIT" --permit \.glassops\/permit\.json --result \.glassops\/results\/gate\.json\)/
  );
  const block = run.slice(
    run.indexOf('case "$OUTCOME" in'),
    run.indexOf("esac")
  );
  const arms = [...block.matchAll(/^\s*([^\s#][^\n]*?)\)\s*$/gm)].map(
    (m) => m[1]
  );
  assert.deepStrictEqual(arms, ["read", "reserve", "*"]);
  const lastArm = block.slice(block.lastIndexOf("*)"));
  assert.match(lastArm, /exit 1/);
  const results = step(preview, "read", "Upload the read results");
  assert.strictEqual(results.if, "steps.read.outputs.outcome == 'read'");
  assert.strictEqual(results.with["retention-days"], 1);
});

test("the answer takes the request and read results, so a failed job is a failed answer", () => {
  const answer = preview.jobs.answer;
  assert.deepStrictEqual(answer.needs, ["request", "read"]);
  assert.match(answer.if, /^always\(\) &&/);
  const decide = step(preview, "answer", "answer");
  assert.deepStrictEqual(
    {
      REQUEST: decide.env.REQUEST,
      STOP: decide.env.STOP,
      PRODUCTION: decide.env.PRODUCTION,
      READ: decide.env.READ,
      OUTCOME: decide.env.OUTCOME
    },
    {
      REQUEST: "${{ needs.request.result }}",
      STOP: "${{ needs.request.outputs.stop }}",
      PRODUCTION: "${{ needs.request.outputs.production }}",
      READ: "${{ needs.read.result }}",
      OUTCOME: "${{ needs.read.outputs.outcome }}"
    }
  );
  for (const flag of [
    "request",
    "stop",
    "reason",
    "production",
    "read",
    "outcome"
  ]) {
    assert.match(
      decide.run,
      new RegExp(`--${flag} "\\$${flag.toUpperCase()}"`),
      `the answer command is not given --${flag}`
    );
  }
  assert.match(decide.run, /^node web\/build\/preview-reads\.mjs answer /);
  const status = step(preview, "answer", "Post the Site preview read status");
  assert.match(status.run, /context="Site preview read"/);
  assert.match(
    status.run,
    /if \[ "\$OUTCOME" = "read" \] \|\| \[ "\$OUTCOME" = "reserve" \] \|\| \[ "\$OUTCOME" = "none" \]; then STATE=success; fi/
  );
  assert.match(status.run, /^STATE=failure$/m);
  assert.deepStrictEqual(answer.permissions, {
    contents: "read",
    statuses: "write"
  });
});

test("the request and the answer travel under the names both workflows use", () => {
  const upload = step(site, "build", "Upload the preview read request");
  assert.strictEqual(
    upload.with.name,
    "site-read-request-${{ github.run_attempt }}"
  );
  assert.strictEqual(upload.with["retention-days"], 1);
  const download = step(preview, "read", "Download the read request");
  assert.strictEqual(
    download.with.name,
    "site-read-request-${{ github.event.workflow_run.run_attempt }}"
  );
  assert.strictEqual(
    download.with["run-id"],
    "${{ github.event.workflow_run.id }}"
  );
  assert.match(
    step(preview, "request", "Wait for the read request").run,
    /NAME="site-read-request-\$PR_ATTEMPT"/
  );
  const answerName =
    "site-read-${{ github.event.workflow_run.id }}-${{ github.event.workflow_run.run_attempt }}";
  assert.strictEqual(
    step(preview, "read", "Upload the read results").with.name,
    answerName
  );
  assert.strictEqual(
    step(preview, "answer", "Upload the answer").with.name,
    answerName
  );
  const fetch = step(site, "preview", "Download the preview read");
  assert.strictEqual(
    fetch.with.name,
    "site-read-${{ github.run_id }}-${{ github.run_attempt }}"
  );
  assert.strictEqual(fetch.with["run-id"], "${{ steps.find.outputs.run }}");
});

test("the request file and the results file are the same in the workflow and the config", () => {
  const op = config.operations["site-export"];
  assert.strictEqual(op.read, true);
  assert.strictEqual(op.login, "site-build");
  assert.deepStrictEqual(op.run, [
    "node",
    "web/build/read-export.mjs",
    "{reads}",
    "{output}/results.json"
  ]);
  assert.strictEqual(preview.env.RESULTS_FILE, undefined);
  assert.deepStrictEqual(Object.keys(op.params), ["reads"]);
  assert.strictEqual(op.params.reads.data, true);
  assert.strictEqual(op.params.reads.format, "json");
  assert.ok(op.params.reads.max_bytes <= 1048576);
  assert.match(
    step(preview, "read", "read").run,
    /--param "reads=\$READS_FILE"/
  );
  assert.match(
    preview.env.READS_FILE,
    /^\.glassops\/site-read\/[a-z-]+\.json$/
  );
  assert.ok(fs.existsSync(path.join(ROOT, op.run[1])));
});

test("the config proves the read login, keeps the inspector apart and has no default login", () => {
  const prod = config.targets.prod;
  assert.strictEqual(prod.auth, undefined);
  const login = prod.logins["site-build"];
  assert.strictEqual(login.read_only.inspector, "inspector");
  assert.deepStrictEqual(login.read_only.apex, ["SiteExportResource"]);
  assert.deepStrictEqual(login.read_only.allow_write, []);
  assert.strictEqual(login.reserve.api_requests, 0.4);
  assert.strictEqual(prod.logins.inspector.read_only, undefined);
  Object.values(config.operations).forEach((op) =>
    assert.notStrictEqual(op.login, "inspector")
  );
});

test("read PERMITs are signed with Sigstore under the preview workflow on main", () => {
  const { permit, reads } = config.policy;
  assert.strictEqual(permit.signing, "sigstore");
  assert.strictEqual(permit.identity, IDENTITY);
  assert.strictEqual(reads.identity, IDENTITY);
  assert.strictEqual(permit.repository, REPO);
});

test("a pull request run of site.yml never signs in and never deploys from the build job", () => {
  const login = steps(site, "build").find((s) =>
    /setup-salesforce-action/.test(s.uses || "")
  );
  assert.match(login.if, /github\.event_name != 'pull_request'/);
  [
    "Build from Salesforce",
    "Check the Pages project",
    "Deploy to Cloudflare Pages"
  ].forEach((name) =>
    assert.match(
      step(site, "build", name).if,
      /github\.event_name != 'pull_request'/,
      name
    )
  );
  const names = steps(site, "build").map((s) => s.name);
  assert.ok(!names.includes("Does this preview need production data"));
  assert.ok(!names.includes("Check the API reserve for the preview"));
  // The page checks and Lighthouse run in their own jobs on the saved build. On a pull
  // request they only start from a dist that passed the leak scan, and neither job can sign in.
  assert.match(
    site.jobs["page-checks"].if,
    /needs\.build\.outputs\.dist == 'true'/
  );
  assert.match(
    site.jobs.lighthouse.if,
    /github\.event_name == 'pull_request' && needs\.build\.outputs\.dist == 'true'/
  );
  ["page-checks", "lighthouse"].forEach((name) => {
    const job = site.jobs[name];
    assert.deepStrictEqual(job.needs, ["build"], name);
    assert.strictEqual(job.environment, undefined, name);
    assert.strictEqual(job.permissions, undefined, name);
    assert.doesNotMatch(
      JSON.stringify(job),
      /setup-salesforce-action|secrets\.|id-token/,
      name
    );
  });
});

test("the Site preview job holds no login and builds with production data only on a read", () => {
  const job = site.jobs.preview;
  assert.strictEqual(job.name, "Site preview");
  // A failed page check or accessibility gate skips the preview, as it did inside the build job.
  assert.deepStrictEqual(job.needs, ["build", "page-checks", "lighthouse"]);
  assert.strictEqual(job.environment.name, "site-preview");
  assert.deepStrictEqual(job.permissions, {
    contents: "read",
    actions: "read"
  });
  const text = JSON.stringify(job);
  assert.doesNotMatch(
    text,
    /setup-salesforce-action|SFDX_|SF_PREVIEW_|SF_PORTFOLIO_ORG_ID|SITE_EDGE_/
  );
  const find = step(site, "preview", "find").run;
  assert.match(
    find,
    /git cat-file -e origin\/main:\.github\/workflows\/site-preview\.yml/
  );
  assert.match(find, /bootstrap=true/);
  assert.match(
    find,
    /node build\/preview-data\.mjs find --run "\$GITHUB_RUN_ID" --attempt "\$GITHUB_RUN_ATTEMPT"/
  );
  const prepare = step(site, "preview", "data");
  assert.strictEqual(prepare.env.PR, "${{ github.event.pull_request.number }}");
  assert.strictEqual(
    prepare.env.HEAD,
    "${{ github.event.pull_request.head.sha }}"
  );
  assert.match(
    prepare.run,
    /--run "\$GITHUB_RUN_ID" --attempt "\$GITHUB_RUN_ATTEMPT"/
  );
  const build = step(site, "preview", "Build the preview").run;
  const [readBranch, otherBranch] = build.split(/^\s*else\s*$/m);
  assert.match(readBranch, /if \[ "\$OUTCOME" = "read" \]; then/);
  assert.match(readBranch, /node build\/build\.mjs --prerender\n/);
  assert.match(readBranch, /\.fixture \? 1 : 0/);
  assert.doesNotMatch(
    readBranch,
    /--fixtures|\|\|\s*node build/,
    "a failed build with production data never rebuilds from fixtures"
  );
  assert.match(otherBranch, /node build\/build\.mjs --fixtures/);
  const leak = step(site, "preview", "Leak scan");
  assert.strictEqual(leak.run, "node build/leak-scan.mjs dist");
  assert.strictEqual(
    leak.env.SITE_ALLOWED_EMAILS,
    step(site, "build", "Leak scan").env.SITE_ALLOWED_EMAILS
  );
});

test("the smoke runs on whichever job deployed", () => {
  const smoke = site.jobs.smoke;
  assert.deepStrictEqual(smoke.needs, ["build", "preview"]);
  assert.match(smoke.if, /!cancelled\(\)/);
  assert.match(smoke.if, /needs\.preview\.outputs\.deployed == 'true'/);
  assert.strictEqual(
    smoke.env.SITE_BASE,
    "${{ needs.preview.outputs.url || needs.build.outputs.url }}"
  );
});

// GlassOps rc.1 signs what the read op writes in its own output folder. evidence pack copies the
// statement and bundle but not that folder, so the answer step copies all of it, plus the PERMIT
// the check needs. results.json never travels outside the signed folder.
test("the answer carries the signed statement, its bundle, the out folder and the PERMIT", () => {
  const run = step(preview, "read", "Write the answer").run;
  assert.match(
    run,
    /cp "\$R\/op\.site-export\.results\.json" "\$RUNNER_TEMP\/answer\/"/
  );
  assert.match(
    run,
    /cp "\$R\/op\.site-export\.results\.sigstore\.json" "\$RUNNER_TEMP\/answer\/"/
  );
  assert.match(
    run,
    /cp -R "\$R\/op\.site-export\.out" "\$RUNNER_TEMP\/answer\/op\.site-export\.out"/
  );
  assert.match(
    run,
    /cp \.glassops\/permit\.json "\$RUNNER_TEMP\/answer\/permit\.json"/
  );
  assert.doesNotMatch(run, /answer\/results\.json/);
});

// I decided a read that fails its signature or run binding check fails the preview.
// Nothing between the download and the data placement may soften that.
test("the preview checks the signed read before it places any production data", () => {
  const names = steps(site, "preview").map((s) => s.name);
  const order = [
    "Download the preview read",
    "Check what the answer claims",
    "Verify the signed read",
    "Check the run binding",
    "Place the preview data"
  ].map((n) => names.indexOf(n));
  assert.ok(
    order.every((i) => i >= 0),
    `missing a step in ${names.join(", ")}`
  );
  assert.deepStrictEqual(
    [...order].sort((a, b) => a - b),
    order
  );

  const verify = step(site, "preview", "Verify the signed read");
  const binding = step(site, "preview", "Check the run binding");
  [verify, binding].forEach((s) => {
    assert.match(s.if, /steps\.claim\.outputs\.signed == 'true'/);
    assert.strictEqual(s["continue-on-error"], undefined);
  });
  assert.match(
    verify.run,
    /git show origin\/main:\.github\/glassops\/site-read\.yaml/
  );
  assert.match(
    verify.run,
    /docker run --rm -e GITHUB_ACTIONS -e GITHUB_REPOSITORY /
  );
  assert.match(
    verify.run,
    /evidence verify-results \/answer\/op\.site-export\.results\.json/
  );
  assert.match(
    verify.run,
    /--permit \/answer\/permit\.json --pr "\$PR" --pr-head "\$HEAD"/
  );
  assert.match(verify.run, /exit 1/);
  assert.doesNotMatch(verify.run, /--network/);
  assert.strictEqual(
    binding.run,
    'node build/verify-read.mjs check --answer "$RUNNER_TEMP/site-read"'
  );
  assert.strictEqual(
    step(site, "preview", "Check what the answer claims").run,
    'node build/verify-read.mjs outcome --answer "$RUNNER_TEMP/site-read"'
  );
});

// Site Preview Read runs main's copy. Until main signs its results there is nothing to check, so
// the preview takes the fixtures instead of failing a check it could never pass.
test("a preview before main signs its read results builds from the fixtures", () => {
  const find = step(site, "preview", "Find the preview read").run;
  assert.match(
    find,
    /git show origin\/main:\.github\/glassops\/site-read\.yaml 2>\/dev\/null \| grep -qF '"\{output\}\/results\.json"'/
  );
  assert.match(find, /bootstrap=true/);
});

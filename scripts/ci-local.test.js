// Tests for scripts/ci-local.js. Run: node --test scripts/ci-local.test.js
// The drift test reads the quality-check job in .github/workflows/pr.yml and fails when a
// command there has no step in ci-local.js, so CI and the local runner cannot drift apart.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const yaml = require("js-yaml");
const { STEPS, SITE_PATHS, selectSteps, checkEnv } = require("./ci-local.js");

// CI_LOCAL_WORKFLOW points the test at another copy of the workflow, to show it fails on a new command.
const WORKFLOW =
  process.env.CI_LOCAL_WORKFLOW ||
  path.join(__dirname, "..", ".github", "workflows", "pr.yml");

/** A command line without its leading environment settings, or "" when there is nothing to run. */
function normalize(line) {
  let text = line.trim();
  if (!text || text.startsWith("#")) return "";
  // Leading NAME=value pairs, where a value may be quoted and may hold spaces.
  const env = /^[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S*)\s*/;
  while (env.test(text)) text = text.replace(env, "");
  // Installing dependencies is setup, not a check.
  if (text === "npm ci" || text.startsWith("npm install --prefix")) return "";
  return text;
}

function qualityCheckCommands() {
  const doc = yaml.load(fs.readFileSync(WORKFLOW, "utf8"));
  const steps = doc.jobs["quality-check"].steps;
  return steps
    .filter((step) => typeof step.run === "string")
    .flatMap((step) => step.run.split("\n"))
    .map(normalize)
    .filter(Boolean);
}

const stepCommands = STEPS.flatMap((step) =>
  step.commands.map((c) => c.ci).filter(Boolean)
);

test("the workflow has commands to compare", () => {
  assert.ok(qualityCheckCommands().length >= 10);
});

test("every quality-check command has a step in ci-local.js", () => {
  const missing = qualityCheckCommands().filter(
    (command) => !stepCommands.includes(command)
  );
  assert.deepStrictEqual(
    missing,
    [],
    `pr.yml runs commands that scripts/ci-local.js does not: ${missing.join(" | ")}`
  );
});

test("every step command with a CI text is still in the workflow", () => {
  const ci = qualityCheckCommands();
  const stale = stepCommands.filter((command) => !ci.includes(command));
  assert.deepStrictEqual(stale, []);
});

test("the steps run in the order of the workflow", () => {
  const ci = qualityCheckCommands();
  const positions = stepCommands.map((command) => ci.indexOf(command));
  assert.deepStrictEqual(
    positions,
    [...positions].sort((a, b) => a - b)
  );
});

test("a docs only change selects neither Jest nor the analyzer", () => {
  const names = selectSteps(["docs/guides/05-Maintenance-Guide.md"]).map(
    (s) => s.name
  );
  assert.ok(!names.includes("Jest"));
  assert.ok(!names.includes("Code analyzer"));
  assert.ok(names.includes("Internal references"));
  assert.ok(names.includes("Mermaid diagrams"));
  assert.ok(names.includes("Secret scan"));
});

test("a docs change selects the build status words step", () => {
  const names = selectSteps([
    "docs/adr/041-headless-static-front-end-on-cloudflare-pages.md"
  ]).map((s) => s.name);
  assert.ok(names.includes("Build status words"));
  assert.ok(
    selectSteps(["README.md"]).some((s) => s.name === "Build status words")
  );
  assert.ok(
    selectSteps(["STATUS.md"]).some((s) => s.name === "Build status words")
  );
  assert.ok(
    !selectSteps(["packages/portfolio-core/main/default/classes/Foo.cls"]).some(
      (s) => s.name === "Build status words"
    )
  );
});

test("the build status words step runs its test and then the check", () => {
  const step = STEPS.find((s) => s.name === "Build status words");
  assert.ok(step, "ci-local.js has no Build status words step");
  const commands = step.commands.map((c) => c.ci || c.local);
  assert.deepStrictEqual(commands, [
    "node --test scripts/check-build-status.test.js",
    "node scripts/check-build-status.js"
  ]);
});

test("a class change selects the analyzer", () => {
  const names = selectSteps([
    "packages/portfolio-core/main/default/classes/Foo.cls"
  ]).map((s) => s.name);
  assert.ok(names.includes("Code analyzer"));
  assert.ok(!names.includes("Jest"));
});

test("an LWC change selects Jest and the analyzer", () => {
  const names = selectSteps([
    "packages/portfolio-site/main/default/lwc/heroBanner/heroBanner.js"
  ]).map((s) => s.name);
  assert.ok(names.includes("Jest"));
  assert.ok(names.includes("Code analyzer"));
});

test("a spec change selects the API docs and Postman steps", () => {
  const names = selectSteps(["packages/integration-api/specs/papi.yaml"]).map(
    (s) => s.name
  );
  assert.ok(names.includes("API docs are current"));
  assert.ok(names.includes("Postman collection"));
});

test("checks run without the variables a git hook sets", () => {
  const env = checkEnv(
    {
      PATH: "/bin",
      GIT_DIR: "/repo/.git",
      GIT_INDEX_FILE: "/repo/.git/index",
      GIT_WORK_TREE: "/repo"
    },
    { EXTRA: "1" }
  );
  assert.strictEqual(env.PATH, "/bin");
  assert.strictEqual(env.EXTRA, "1");
  assert.strictEqual(env.GIT_DIR, undefined);
  assert.strictEqual(env.GIT_INDEX_FILE, undefined);
  assert.strictEqual(env.GIT_WORK_TREE, undefined);
});

test("the long file warning step runs its test and then the check", () => {
  const step = STEPS.find((s) => s.name === "Long file warning");
  assert.ok(step, "ci-local.js has no Long file warning step");
  const commands = step.commands.map((c) => c.ci || c.local);
  assert.deepStrictEqual(commands, [
    "node --test scripts/check-file-length.test.js",
    "node scripts/check-file-length.js"
  ]);
  assert.ok(selectSteps(["web/src/shims/api-client.js"]).includes(step));
});

// The site.yml build job steps that check a pull request. A new check step goes in this list
// and in ci-local.js together.
const SITE_WORKFLOW = path.join(
  __dirname,
  "..",
  ".github",
  "workflows",
  "site.yml"
);
const SITE_CHECK_STEPS = [
  "Unit tests and export coverage",
  "Build from fixtures",
  "Leak scan",
  "Overflow check",
  "Showcase check",
  "Alignment check"
];

function siteDoc() {
  return yaml.load(fs.readFileSync(SITE_WORKFLOW, "utf8"));
}

/** The commands a site.yml step runs, without shell control lines or notices. */
function siteStepCommands(step) {
  return step.run
    .split("\n")
    .map(normalize)
    .filter(Boolean)
    .filter((line) => !/^(if|then|else|fi|echo)\b/.test(line));
}

const siteCommands = STEPS.flatMap((step) =>
  step.commands.filter((c) => c.site)
);

test("every site.yml check step command has a Static site command in ci-local.js", () => {
  const steps = siteDoc().jobs.build.steps;
  SITE_CHECK_STEPS.forEach((name) => {
    const step = steps.find((s) => s.name === name);
    assert.ok(step, `site.yml has no build step named ${name}`);
    assert.strictEqual(step["working-directory"], "web");
    siteStepCommands(step).forEach((command) => {
      const mirror = siteCommands.find((c) => c.site === command);
      assert.ok(
        mirror,
        `site.yml runs "${command}" in ${name}, and ci-local.js does not`
      );
      assert.strictEqual(mirror.cwd, "web");
    });
  });
});

test("every Static site command is still in a site.yml check step", () => {
  const steps = siteDoc().jobs.build.steps.filter((s) =>
    SITE_CHECK_STEPS.includes(s.name)
  );
  const all = steps.flatMap(siteStepCommands);
  assert.deepStrictEqual(
    siteCommands.map((c) => c.site).filter((c) => !all.includes(c)),
    []
  );
});

test("the leak scan allows the same addresses as site.yml", () => {
  const step = siteDoc().jobs.build.steps.find((s) => s.name === "Leak scan");
  const mirror = siteCommands.find(
    (c) => c.site === "node build/leak-scan.mjs dist"
  );
  assert.strictEqual(
    mirror.env.SITE_ALLOWED_EMAILS,
    step.env.SITE_ALLOWED_EMAILS
  );
});

test("the Static site steps watch the paths that start site.yml on a pull request", () => {
  assert.deepStrictEqual(SITE_PATHS, siteDoc().on.pull_request.paths);
});

test("an LWC change selects the Static site step and never the layout step", () => {
  const names = selectSteps([
    "packages/portfolio-site/main/default/lwc/heroBanner/heroBanner.css"
  ]).map((s) => s.name);
  assert.ok(names.includes("Static site"));
  assert.ok(!names.includes("Static site layout"));
  assert.ok(
    !selectSteps(["packages/portfolio-core/main/default/classes/Foo.cls"]).some(
      (s) => s.name === "Static site"
    )
  );
});

test("the layout step runs showcase and alignment on the fixtures and on production figures, then the schema height check", () => {
  const step = STEPS.find((s) => s.name === "Static site layout");
  const commands = step.commands.map((c) => c.site || c.local);
  assert.deepStrictEqual(commands, [
    "npm run check:overflow",
    "npm run check:showcase",
    "npm run check:alignment",
    "node build/check-showcase.mjs --figures production",
    "node build/check-alignment.mjs --figures production",
    "node build/check-schema-height.mjs"
  ]);
  step.commands.forEach((c) => assert.strictEqual(c.cwd, "web"));
  // The production runs and the schema height check are not in site.yml, so they must stay
  // local and out of the drift test.
  step.commands
    .filter((c) => /--figures|check-schema-height/.test(c.local || ""))
    .forEach((c) => assert.strictEqual(c.site, undefined));
  assert.strictEqual(
    step.commands.filter((c) => c.local).length,
    3,
    "three local commands in the layout step"
  );
  assert.ok(
    fs.existsSync(
      path.join(__dirname, "..", "web", "build", "check-schema-height.mjs")
    ),
    "the schema height check is committed"
  );
  assert.ok(
    fs.existsSync(
      path.join(
        __dirname,
        "..",
        "web",
        "build",
        "check-production-figures.json"
      )
    ),
    "the saved production figures are committed"
  );
});

test("the layout step comes after the Static site step that builds dist", () => {
  const names = STEPS.map((s) => s.name);
  assert.ok(names.indexOf("Static site layout") > names.indexOf("Static site"));
  assert.ok(STEPS.find((s) => s.name === "Static site layout").allOnly);
});

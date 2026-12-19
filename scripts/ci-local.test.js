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
// The page checks run in one step, in a shell loop over a list of
// names. The test reads the names from that step, so a name added, dropped or renamed there is
// seen here without a copy of the list.
const PAGE_CHECKS_STEP =
  "Page checks side by side (overflow, showcase, alignment, sentences, sections)";
const SITE_CHECK_STEPS = [
  "Unit tests and export coverage",
  "Build from fixtures",
  "Leak scan",
  PAGE_CHECKS_STEP
];

function siteDoc() {
  return yaml.load(fs.readFileSync(SITE_WORKFLOW, "utf8"));
}

// The checks are split across the build, page-checks and lighthouse jobs, so a check is found in
// whichever job runs it, and a check dropped from every job still fails these tests.
function siteSteps() {
  return Object.values(siteDoc().jobs).flatMap((job) => job.steps || []);
}

/**
 * The page check names a combined step loops over, from its `checks="..."` line, and the
 * command each one runs. The step must run `node "build/check-$name.mjs"` in the loop, or the
 * names mean nothing.
 */
function pageCheckCommands(run) {
  const list = /^\s*checks="([^"]*)"\s*$/m.exec(run);
  assert.ok(list, 'the page checks step has no checks="..." line');
  assert.ok(
    /node "build\/check-\$name\.mjs"/.test(run),
    'the page checks step does not run node "build/check-$name.mjs"'
  );
  const names = list[1].split(/\s+/).filter(Boolean);
  assert.ok(names.length > 0, "the page checks step lists no checks");
  return names.map((name) => `node build/check-${name}.mjs`);
}

/**
 * A ci-local.js command as the node command it runs. A page check is `npm run check:<name>`,
 * which stands for the script in web/package.json. Anything else is returned as it is.
 */
function resolveNpmCheck(command, scripts) {
  const match = /^npm run (check:[\w-]+)$/.exec(command);
  if (!match) return command;
  assert.ok(scripts[match[1]], `web/package.json has no script ${match[1]}`);
  return scripts[match[1]];
}

/**
 * Compares the page checks in a combined step with the commands ci-local.js mirrors.
 * `missing` are checks the step runs and ci-local.js does not. `extra` are page check commands
 * ci-local.js runs from the site steps and the step does not.
 */
function comparePageChecks(run, mirrorCommands, scripts) {
  const inStep = pageCheckCommands(run);
  const mirrored = mirrorCommands.map((c) => resolveNpmCheck(c, scripts));
  return {
    missing: inStep.filter((c) => !mirrored.includes(c)),
    // Only `npm run check:<name>` commands are page checks. The other site commands have their
    // own steps in site.yml and are compared by the two tests above.
    extra: mirrorCommands
      .filter((c) => /^npm run check:[\w-]+$/.test(c))
      .map((c) => resolveNpmCheck(c, scripts))
      .filter((c) => !inStep.includes(c))
  };
}

const webScripts = JSON.parse(
  fs.readFileSync(path.join(__dirname, "..", "web", "package.json"), "utf8")
).scripts;

/** The commands a site.yml step runs, without shell control lines or notices. */
function siteStepCommands(step) {
  if (step.name === PAGE_CHECKS_STEP) return pageCheckCommands(step.run);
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
  const steps = siteSteps();
  SITE_CHECK_STEPS.forEach((name) => {
    const step = steps.find((s) => s.name === name);
    assert.ok(step, `site.yml has no step named ${name}`);
    assert.strictEqual(step["working-directory"], "web");
    siteStepCommands(step).forEach((command) => {
      const mirror = siteCommands.find(
        (c) => resolveNpmCheck(c.site, webScripts) === command
      );
      assert.ok(
        mirror,
        `site.yml runs "${command}" in ${name}, and ci-local.js does not`
      );
      assert.strictEqual(mirror.cwd, "web");
    });
  });
});

test("every Static site command is still in a site.yml check step", () => {
  const steps = siteSteps().filter((s) => SITE_CHECK_STEPS.includes(s.name));
  const all = steps.flatMap(siteStepCommands);
  assert.deepStrictEqual(
    siteCommands
      .map((c) => resolveNpmCheck(c.site, webScripts))
      .filter((c) => !all.includes(c)),
    []
  );
});

test("the page checks step runs the same check files the npm check scripts run", () => {
  const step = siteSteps().find((s) => s.name === PAGE_CHECKS_STEP);
  assert.ok(step, `site.yml has no step named ${PAGE_CHECKS_STEP}`);
  // The step name lists the checks too, so a renamed or dropped check shows in both places.
  const named = /\(([^)]*)\)\s*$/.exec(step.name)[1].split(/,\s*/);
  const looped = pageCheckCommands(step.run).map(
    (c) => /check-([\w-]+)\.mjs$/.exec(c)[1]
  );
  assert.deepStrictEqual(named, looped);
  looped.forEach((name) => {
    assert.strictEqual(
      webScripts[`check:${name}`],
      `node build/check-${name}.mjs`,
      `npm run check:${name} must run build/check-${name}.mjs, as the step does`
    );
    assert.ok(
      fs.existsSync(
        path.join(__dirname, "..", "web", "build", `check-${name}.mjs`)
      )
    );
  });
  assert.deepStrictEqual(
    comparePageChecks(
      step.run,
      siteCommands.map((c) => c.site),
      webScripts
    ),
    { missing: [], extra: [] }
  );
});

test("the page check comparison fails when a name is added to or dropped from either side", () => {
  const run = (names) =>
    `checks="${names}"\nfor name in $checks; do\n node "build/check-$name.mjs" --dist x\ndone`;
  const mirror = ["overflow", "showcase", "alignment"].map(
    (n) => `npm run check:${n}`
  );
  const scripts = {
    "check:overflow": "node build/check-overflow.mjs",
    "check:showcase": "node build/check-showcase.mjs",
    "check:alignment": "node build/check-alignment.mjs",
    "check:extra": "node build/check-extra.mjs"
  };
  const none = { missing: [], extra: [] };
  assert.deepStrictEqual(
    comparePageChecks(run("overflow showcase alignment"), mirror, scripts),
    none
  );
  // A check added to site.yml that ci-local.js does not mirror.
  assert.deepStrictEqual(
    comparePageChecks(
      run("overflow showcase alignment extra"),
      mirror,
      scripts
    ),
    { missing: ["node build/check-extra.mjs"], extra: [] }
  );
  // A check dropped from site.yml that ci-local.js still runs.
  assert.deepStrictEqual(
    comparePageChecks(run("overflow showcase"), mirror, scripts),
    { missing: [], extra: ["node build/check-alignment.mjs"] }
  );
  // A check renamed in site.yml only.
  assert.deepStrictEqual(
    comparePageChecks(run("overflow showcase layout"), mirror, scripts),
    {
      missing: ["node build/check-layout.mjs"],
      extra: ["node build/check-alignment.mjs"]
    }
  );
  // A check added to ci-local.js only.
  assert.deepStrictEqual(
    comparePageChecks(
      run("overflow showcase alignment"),
      [...mirror, "npm run check:extra"],
      scripts
    ),
    { missing: [], extra: ["node build/check-extra.mjs"] }
  );
  // An npm script that points at another file than the step runs.
  assert.deepStrictEqual(
    comparePageChecks(run("overflow showcase alignment"), mirror, {
      ...scripts,
      "check:showcase": "node build/check-other.mjs"
    }),
    {
      missing: ["node build/check-showcase.mjs"],
      extra: ["node build/check-other.mjs"]
    }
  );
  // A loop that stopped running the named file, or lost its list, is refused.
  assert.throws(() =>
    pageCheckCommands('checks="overflow"\nnode build/other.mjs')
  );
  assert.throws(() => pageCheckCommands("node build/check-overflow.mjs"));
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

test("the layout step runs the page checks, showcase and alignment on production figures, then the schema height check", () => {
  const step = STEPS.find((s) => s.name === "Static site layout");
  const commands = step.commands.map((c) => c.site || c.local);
  assert.deepStrictEqual(commands, [
    "npm run check:overflow",
    "npm run check:showcase",
    "npm run check:alignment",
    "npm run check:sentences",
    "npm run check:sections",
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

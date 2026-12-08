// Tests for scripts/release-agent.js. Run: node --test scripts/release-agent.test.js
// No org and no git: sf, git and, where a test needs it, the file system are fakes. The fake sf
// keeps the agent's state, so each test can check the order of the calls, what was printed and
// what the agent was left as.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const {
  EXIT,
  SF_CALL_TIMEOUT_MS,
  DEPLOY_MARGIN_MS,
  parseArgs,
  sameOrgId,
  jsonFrom,
  maskerFor,
  release,
  main
} = require("./release-agent.js");

const AGENT = "Portfolio_Guide_Agent";
const ORG_ID_18 = "00Dxx0000000001AAA";
const ORG_ID_15 = ORG_ID_18.slice(0, 15);
const VERSION = "0X9xx0000000001AAA";
// A stand in for the agent user. Not shaped like a real username on purpose, but it holds a plus
// sign so the escaped forms differ from the plain one.
const USERNAME = "AGENTUSER+VALUE7731";
const ENV = { SF_AGENT_USERNAME: USERNAME };

const roots = [];
test.after(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

/** A source folder with the four agent folders, and an empty folder for temp projects. */
function fixture({ botUser = false, tmpName = "tmp" } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "release-agent-test-"));
  roots.push(root);
  const source = path.join(root, "source");
  const bot = path.join(source, "bots", AGENT);
  fs.mkdirSync(bot, { recursive: true });
  fs.writeFileSync(
    path.join(bot, `${AGENT}.bot-meta.xml`),
    `<?xml version="1.0" encoding="UTF-8"?>\n<Bot xmlns="http://soap.sforce.com/2006/04/metadata">\n    <botSource>None</botSource>\n${botUser ? "    <botUser>someone</botUser>\n" : ""}</Bot>\n`
  );
  fs.writeFileSync(path.join(bot, "v1.botVersion-meta.xml"), "<BotVersion/>\n");
  for (const folder of [
    "genAiPlannerBundles",
    "genAiPlugins",
    "genAiFunctions"
  ]) {
    fs.mkdirSync(path.join(source, folder), { recursive: true });
    fs.writeFileSync(path.join(source, folder, "x.xml"), "<x/>\n");
  }
  const tmpRoot = path.join(root, tmpName);
  fs.mkdirSync(tmpRoot);
  return { root, source, tmpRoot };
}

/** The kind of an sf call. */
function kindOf(args) {
  if (args[0] === "org") return "org";
  if (args[0] === "data") return "read";
  if (args[0] === "project") return "deploy";
  if (args[0] === "api") {
    const file = args[args.indexOf("--body") + 1];
    return file.endsWith("inactive.json") ? "deactivate" : "activate";
  }
  return args.join(" ");
}

const steps = (calls) => calls.map(kindOf);

/**
 * A fake sf that keeps whether the agent exists, is active and has its user, and answers each
 * command from that state. `timeoutAt` names one step that runs out of time, and "confirm" is the
 * read after an activate.
 */
function fakeSf({
  exists = true,
  active = true,
  status = null,
  orgId = ORG_ID_18,
  deployStatus = "Succeeded",
  checkOnly = false,
  userAfterDeploy = true,
  activateWorks = true,
  activateSticks = true,
  deactivateWorks = true,
  deployOut = null,
  failures = [],
  timeoutAt = null,
  throwAt = null
} = {}) {
  const state = { exists, active, userSet: exists };
  const calls = [];
  const options = [];
  const projects = [];
  let activations = 0;
  const run = (args, opts = {}) => {
    calls.push(args);
    options.push(opts);
    const kind = kindOf(args);
    if (throwAt === kind) throw new Error(`boom for ${USERNAME}`);
    if (
      timeoutAt === kind ||
      (timeoutAt === "confirm" && kind === "read" && activations > 0)
    )
      return { status: null, stdout: "", stderr: "", timedOut: true };
    const ok = (result) => ({
      status: 0,
      stdout: JSON.stringify({ status: 0, result })
    });
    if (kind === "org") return ok({ id: orgId });
    if (kind === "read") {
      if (!state.exists) return ok({ records: [] });
      return ok({
        records: [
          {
            Id: "0Xxxx0000000001AAA",
            BotUserId: state.userSet ? "005xx0000000001AAA" : null,
            BotVersions: {
              records: [
                {
                  Id: VERSION,
                  VersionNumber: 1,
                  Status: status || (state.active ? "Active" : "Inactive")
                }
              ]
            }
          }
        ]
      });
    }
    if (kind === "deactivate" || kind === "activate") {
      const wantActive = kind === "activate";
      if (wantActive) activations += 1;
      const works = wantActive ? activateWorks : deactivateWorks;
      if (!works)
        return {
          status: 1,
          stdout: JSON.stringify({
            isActivated: !wantActive,
            messages: ["refused"],
            success: false
          })
        };
      if (!wantActive || activateSticks) state.active = wantActive;
      if (status && wantActive && activateSticks) status = "Active";
      if (status && !wantActive) status = "Inactive";
      return {
        status: 0,
        stdout: JSON.stringify({
          isActivated: wantActive,
          messages: [],
          success: true
        })
      };
    }
    if (kind === "deploy") {
      if (state.active) throw new Error("deployed while the agent was active");
      const botFile = path.join(
        opts.cwd,
        "force-app",
        "main",
        "default",
        "bots",
        AGENT,
        `${AGENT}.bot-meta.xml`
      );
      projects.push({
        bot: fs.readFileSync(botFile, "utf8"),
        project: fs.readFileSync(
          path.join(opts.cwd, "sfdx-project.json"),
          "utf8"
        ),
        folders: fs
          .readdirSync(path.join(opts.cwd, "force-app", "main", "default"))
          .sort(),
        env: opts.env
      });
      state.exists = true;
      // A source deploy from a bot with no user clears the user, as the real org does.
      state.userSet =
        userAfterDeploy && Boolean(opts.env && opts.env.SF_AGENT_USERNAME);
      if (deployOut !== null) return { status: 1, stdout: deployOut };
      return {
        status: 1,
        stdout: JSON.stringify({
          status: deployStatus === "Succeeded" ? 0 : 1,
          result: {
            id: "0Afxx0000000001AAA",
            status: deployStatus,
            checkOnly,
            numberComponentsDeployed: 10,
            numberComponentErrors: failures.length,
            details: { componentFailures: failures }
          }
        })
      };
    }
    throw new Error(`unexpected sf call ${args.join(" ")}`);
  };
  return { run, calls, options, state, projects };
}

/** A fake git. `diff` and `status` are the exit codes, `untracked` the porcelain output. */
function fakeGit({ diff = 1, status = 0, untracked = "" } = {}) {
  const calls = [];
  const git = (args) => {
    calls.push(args);
    if (args[0] === "diff") return { status: diff, stdout: "" };
    return { status, stdout: untracked };
  };
  return { calls, git };
}

/** The real file system with one operation made to fail. */
function failingFs(name, when = () => true) {
  return {
    ...fs,
    [name]: (...args) => {
      if (when(...args)) throw new Error(`${name} refused`);
      return fs[name](...args);
    }
  };
}

function runMain(
  argv,
  sf,
  { env = ENV, git = fakeGit().git, tmpRoot, fsImpl, platform } = {}
) {
  const lines = [];
  let clock = 0;
  const code = main(argv, {
    run: sf.run,
    git,
    env,
    tmpRoot,
    fs: fsImpl,
    platform,
    now: () => (clock += 1000),
    log: (l) => lines.push(l)
  });
  return { code, lines };
}

const base = (f) => ["--target-org", "scratch", "--source", f.source];
const leftInTmp = (f) => fs.readdirSync(f.tmpRoot);

// ---------- arguments ----------

test("takes the org from SF_TARGET_ORG and never from anywhere else", () => {
  assert.strictEqual(
    parseArgs([], { ...ENV, SF_TARGET_ORG: "glassops-target" }).targetOrg,
    "glassops-target"
  );
  assert.strictEqual(
    parseArgs(["--target-org", "portfolio"], { ...ENV, SF_TARGET_ORG: "x" })
      .targetOrg,
    "portfolio"
  );
  assert.strictEqual(
    parseArgs([], { ...ENV, SF_EXPECT_ORG_ID: ORG_ID_15, SF_TARGET_ORG: "p" })
      .expectOrgId,
    ORG_ID_15
  );
});

test("usage errors exit 4 and make no sf call", () => {
  const f = fixture();
  const cases = [
    [[], ENV],
    [["--target-org", "p", "--nope"], ENV],
    [["--target-org", "p"], {}],
    [["--target-org", "p x"], ENV],
    [["--target-org", "-p"], ENV],
    [[], { ...ENV, SF_TARGET_ORG: "-p" }],
    [[], { ...ENV, SF_TARGET_ORG: "--json" }],
    [["--target-org", "p", "--agent", "Bad Name"], ENV],
    [["--target-org", "p", "--agent", "-x"], ENV],
    [["--target-org", "p", "--from", "--quiet"], ENV],
    [["--target-org", "p", "--from", "-p"], ENV],
    [["--target-org", "p", "--source", "-dir"], ENV],
    [["--target-org", "p", "--expect-org-id", "00D"], ENV],
    [["--target-org", "p", "--expect-org-id", "-00Dxx0000000001"], ENV],
    [["--target-org", "p", "--wait", "0"], ENV],
    [["--target-org", "p", "--api-version", "v65"], ENV],
    [["--target-org", "p", "--api-version", "-65.0"], ENV]
  ];
  for (const [argv, env] of cases) {
    const sf = fakeSf();
    const { code } = runMain(argv, sf, { env, tmpRoot: f.tmpRoot });
    assert.strictEqual(
      code,
      EXIT.USAGE,
      `${argv.join(" ")} ${JSON.stringify(env)}`
    );
    assert.strictEqual(sf.calls.length, 0, argv.join(" "));
  }
});

test("an agent username of only white space, or with white space or a control character inside, is a usage error", () => {
  const f = fixture();
  for (const value of ["", "   ", "\t\n", "a b", "a\tb", "a\u0007b"]) {
    const sf = fakeSf();
    const { code } = runMain(base(f), sf, {
      env: { SF_AGENT_USERNAME: value },
      tmpRoot: f.tmpRoot
    });
    assert.strictEqual(code, EXIT.USAGE, JSON.stringify(value));
    assert.strictEqual(sf.calls.length, 0);
  }
  assert.strictEqual(
    parseArgs(["--target-org", "p"], { SF_AGENT_USERNAME: `  ${USERNAME}\n` })
      .agentUsername,
    USERNAME
  );
});

test("the trimmed username, not the raw one, reaches the deploy through its environment", () => {
  const f = fixture();
  const sf = fakeSf();
  runMain(base(f), sf, {
    env: { SF_AGENT_USERNAME: ` ${USERNAME} ` },
    tmpRoot: f.tmpRoot
  });
  assert.deepStrictEqual(sf.projects[0].env, { SF_AGENT_USERNAME: USERNAME });
});

test("compares 15 and 18 character org Ids", () => {
  assert.ok(sameOrgId(ORG_ID_18, ORG_ID_15));
  assert.ok(sameOrgId(ORG_ID_15, ORG_ID_18));
  assert.ok(!sameOrgId(ORG_ID_18, "00Dxx0000000002AAA"));
  assert.ok(!sameOrgId(ORG_ID_15, "00DXX0000000001"));
});

// ---------- before any change ----------

test("a wrong org Id stops before any change", () => {
  const f = fixture();
  const sf = fakeSf();
  const { code, lines } = runMain(
    [...base(f), "--expect-org-id", "00Dxx0000000002"],
    sf,
    { tmpRoot: f.tmpRoot }
  );
  assert.strictEqual(code, EXIT.READ_FAILED);
  assert.deepStrictEqual(steps(sf.calls), ["org"]);
  assert.match(lines.at(-1), /Wrong org.*Nothing changed/);
  assert.strictEqual(sf.state.active, true);
});

test("no agent change since --from exits 0 and makes no call that changes the org", () => {
  const f = fixture();
  const sf = fakeSf();
  const git = fakeGit({ diff: 0, untracked: "" });
  const { code, lines } = runMain(
    [...base(f), "--from", "HEAD~1", "--expect-org-id", ORG_ID_18],
    sf,
    {
      git: git.git,
      tmpRoot: f.tmpRoot
    }
  );
  assert.strictEqual(code, EXIT.OK);
  assert.deepStrictEqual(steps(sf.calls), ["org"]);
  assert.strictEqual(
    lines.at(-1),
    "No agent change since HEAD~1, nothing to release"
  );
  // The ref is compared with the working tree, the ref cannot be read as a flag, and paths follow --.
  assert.deepStrictEqual(git.calls[0].slice(0, 5), [
    "diff",
    "--quiet",
    "--end-of-options",
    "HEAD~1",
    "--"
  ]);
  assert.ok(!git.calls[0].includes("HEAD"));
  assert.deepStrictEqual(git.calls[1].slice(0, 4), [
    "status",
    "--porcelain",
    "--untracked-files=all",
    "--"
  ]);
  for (const call of git.calls)
    for (const folder of [
      "bots",
      "genAiPlannerBundles",
      "genAiPlugins",
      "genAiFunctions"
    ])
      assert.ok(
        call.some((p) => p.endsWith(`/${folder}`)),
        folder
      );
});

test("an untracked file under the agent folders counts as a change", () => {
  const f = fixture();
  const sf = fakeSf();
  const git = fakeGit({
    diff: 0,
    untracked: "?? source/genAiPlugins/New.genAiPlugin-meta.xml\n"
  });
  const { code, lines } = runMain([...base(f), "--from", "HEAD"], sf, {
    git: git.git,
    tmpRoot: f.tmpRoot
  });
  assert.strictEqual(code, EXIT.OK);
  assert.ok(lines.includes("The agent files changed since HEAD"));
  assert.ok(steps(sf.calls).includes("deploy"));
});

test("a git error on --from is a read failure with no sf call", () => {
  const f = fixture();
  for (const git of [
    fakeGit({ diff: 128 }),
    fakeGit({ diff: 0, status: 128 })
  ]) {
    const sf = fakeSf();
    const { code } = runMain([...base(f), "--from", "nope"], sf, {
      git: git.git,
      tmpRoot: f.tmpRoot
    });
    assert.strictEqual(code, EXIT.READ_FAILED);
    assert.strictEqual(sf.calls.length, 0);
  }
});

test("an unknown version status is a read failure, and active in lower case is read as active", () => {
  const f = fixture();
  const odd = fakeSf({ status: "Pending" });
  assert.strictEqual(
    runMain(base(f), odd, { tmpRoot: f.tmpRoot }).code,
    EXIT.READ_FAILED
  );
  assert.deepStrictEqual(steps(odd.calls), ["read"]);
  const lower = fakeSf({ status: "active" });
  runMain(base(f), lower, { tmpRoot: f.tmpRoot });
  assert.strictEqual(steps(lower.calls)[1], "deactivate");
});

test("a failure building the release project exits 2, removes the folder and changes nothing", () => {
  const cases = [
    failingFs("cpSync"),
    failingFs("writeFileSync", (file) =>
      String(file).endsWith("sfdx-project.json")
    ),
    failingFs("writeFileSync", (file) => String(file).endsWith(".bot-meta.xml"))
  ];
  for (const fsImpl of cases) {
    const f = fixture();
    const sf = fakeSf();
    const { code, lines } = runMain(base(f), sf, {
      tmpRoot: f.tmpRoot,
      fsImpl
    });
    assert.strictEqual(code, EXIT.READ_FAILED);
    assert.match(lines.at(-1), /Could not build the release project/);
    assert.deepStrictEqual(steps(sf.calls), ["read"]);
    assert.strictEqual(sf.state.active, true);
    assert.deepStrictEqual(leftInTmp(f), []);
  }
});

test("a source with no bot file is a read failure before any change", () => {
  const f = fixture();
  fs.rmSync(path.join(f.source, "bots"), { recursive: true });
  const sf = fakeSf();
  assert.strictEqual(
    runMain(base(f), sf, { tmpRoot: f.tmpRoot }).code,
    EXIT.READ_FAILED
  );
  assert.deepStrictEqual(steps(sf.calls), ["read"]);
  assert.deepStrictEqual(leftInTmp(f), []);
});

test("on Windows a temporary path with a percent sign is refused before any change", () => {
  const f = fixture({ tmpName: "tmp%TEMP%" });
  const sf = fakeSf();
  const { code, lines } = runMain(base(f), sf, {
    tmpRoot: f.tmpRoot,
    platform: "win32"
  });
  assert.strictEqual(code, EXIT.READ_FAILED);
  assert.match(lines.at(-1), /percent sign/);
  assert.deepStrictEqual(steps(sf.calls), ["read"]);
  assert.deepStrictEqual(leftInTmp(f), []);
  const linux = fakeSf();
  assert.strictEqual(
    runMain(base(f), linux, { tmpRoot: f.tmpRoot, platform: "linux" }).code,
    EXIT.OK
  );
});

// ---------- the release ----------

test("the happy path deactivates, deploys, checks the user, activates and confirms Active", () => {
  const f = fixture();
  const sf = fakeSf();
  const { code, lines } = runMain(
    [...base(f), "--expect-org-id", ORG_ID_18],
    sf,
    { tmpRoot: f.tmpRoot }
  );
  assert.strictEqual(code, EXIT.OK);
  assert.deepStrictEqual(steps(sf.calls), [
    "org",
    "read",
    "deactivate",
    "deploy",
    "read",
    "read",
    "activate",
    "read"
  ]);
  assert.strictEqual(sf.state.active, true);
  assert.ok(lines.some((l) => /^Agent off for \d+\.\d s$/.test(l)));
  assert.strictEqual(lines.at(-1), `Released ${AGENT}`);
  for (const call of sf.calls)
    assert.ok(call.includes("scratch"), "every call names the org");
  const [p] = sf.projects;
  assert.deepStrictEqual(p.folders, [
    "bots",
    "genAiFunctions",
    "genAiPlannerBundles",
    "genAiPlugins"
  ]);
  assert.match(
    p.bot,
    /<botSource>None<\/botSource>\n {4}<botUser>SF_AGENT_USERNAME_PLACEHOLDER<\/botUser>/
  );
  assert.deepStrictEqual(JSON.parse(p.project).replacements, [
    {
      glob: "force-app/main/default/bots/**/*.bot-meta.xml",
      stringToReplace: "SF_AGENT_USERNAME_PLACEHOLDER",
      replaceWithEnv: "SF_AGENT_USERNAME"
    }
  ]);
  assert.deepStrictEqual(leftInTmp(f), []);
});

test("every sf call has a time limit, and the deploy's is its wait plus the margin", () => {
  const f = fixture();
  const sf = fakeSf();
  runMain([...base(f), "--wait", "12", "--ignore-conflicts"], sf, {
    tmpRoot: f.tmpRoot
  });
  sf.calls.forEach((args, index) => {
    const expected =
      kindOf(args) === "deploy"
        ? 12 * 60 * 1000 + DEPLOY_MARGIN_MS
        : SF_CALL_TIMEOUT_MS;
    assert.strictEqual(sf.options[index].timeoutMs, expected, args.join(" "));
  });
  const deploy = sf.calls.find((c) => c[0] === "project");
  assert.ok(deploy.includes("--ignore-conflicts"));
  assert.strictEqual(deploy[deploy.indexOf("--wait") + 1], "12");
});

test("a bot that already names a user gets the placeholder in its place", () => {
  const f = fixture({ botUser: true });
  const sf = fakeSf();
  assert.strictEqual(
    runMain(base(f), sf, { tmpRoot: f.tmpRoot }).code,
    EXIT.OK
  );
  assert.match(
    sf.projects[0].bot,
    /<botUser>SF_AGENT_USERNAME_PLACEHOLDER<\/botUser>/
  );
  assert.ok(!sf.projects[0].bot.includes("someone"));
});

test("a failed deploy still reactivates and exits 1", () => {
  const f = fixture();
  const sf = fakeSf({
    deployStatus: "Failed",
    failures: [
      {
        componentType: "GenAiPlugin",
        fullName: "Portfolio_Career",
        problem: "bad xml"
      }
    ]
  });
  const { code, lines } = runMain(base(f), sf, { tmpRoot: f.tmpRoot });
  assert.strictEqual(code, EXIT.FAILED);
  assert.strictEqual(sf.state.active, true);
  assert.ok(
    lines.some((l) =>
      l.includes("1 component errors. GenAiPlugin Portfolio_Career: bad xml")
    )
  );
  assert.deepStrictEqual(steps(sf.calls).slice(-3), [
    "read",
    "activate",
    "read"
  ]);
});

test("a deploy that answers checkOnly true is a failure", () => {
  const f = fixture();
  const sf = fakeSf({ checkOnly: true });
  const { code, lines } = runMain(base(f), sf, { tmpRoot: f.tmpRoot });
  assert.strictEqual(code, EXIT.FAILED);
  assert.ok(lines.some((l) => l.includes("checkOnly true")));
  assert.strictEqual(sf.state.active, true);
});

test("deploy output with no JSON is a read failure and still reactivates", () => {
  const f = fixture();
  const sf = fakeSf({ deployOut: "sf crashed" });
  assert.strictEqual(
    runMain(base(f), sf, { tmpRoot: f.tmpRoot }).code,
    EXIT.READ_FAILED
  );
  assert.strictEqual(sf.state.active, true);
});

test("no agent user after the deploy is a failure and still reactivates", () => {
  const f = fixture();
  const sf = fakeSf({ userAfterDeploy: false });
  const { code, lines } = runMain(base(f), sf, { tmpRoot: f.tmpRoot });
  assert.strictEqual(code, EXIT.FAILED);
  assert.ok(lines.includes("Agent user check: not set after the deploy"));
  assert.strictEqual(sf.state.active, true);
});

test("a failed deactivate deploys nothing, leaves the agent active and exits 1, with no time off printed", () => {
  const f = fixture();
  const sf = fakeSf({ deactivateWorks: false });
  const { code, lines } = runMain(base(f), sf, { tmpRoot: f.tmpRoot });
  assert.strictEqual(code, EXIT.FAILED);
  assert.ok(!steps(sf.calls).includes("deploy"));
  assert.strictEqual(sf.state.active, true);
  assert.ok(!lines.some((l) => l.startsWith("Agent off for")));
});

// ---------- time limits ----------

test("a deactivate that runs out of time deploys nothing and exits 1", () => {
  const f = fixture();
  const sf = fakeSf({ timeoutAt: "deactivate" });
  const { code, lines } = runMain(base(f), sf, { tmpRoot: f.tmpRoot });
  assert.strictEqual(code, EXIT.FAILED);
  assert.ok(!steps(sf.calls).includes("deploy"));
  assert.ok(
    lines.some((l) =>
      /Deactivate failed: The deactivate call ran out of time/.test(l)
    )
  );
  assert.strictEqual(sf.state.active, true);
});

test("a deploy that runs out of time still reactivates and exits 1", () => {
  const f = fixture();
  const sf = fakeSf({ timeoutAt: "deploy" });
  const { code, lines } = runMain(base(f), sf, { tmpRoot: f.tmpRoot });
  assert.strictEqual(code, EXIT.FAILED);
  assert.ok(
    lines.some((l) => /Deploy failed: The deploy ran out of time/.test(l))
  );
  assert.strictEqual(sf.state.active, true);
  assert.deepStrictEqual(steps(sf.calls).slice(-2), ["activate", "read"]);
});

test("an activate or a confirm read that runs out of time exits 3", () => {
  for (const timeoutAt of ["activate", "confirm"]) {
    const f = fixture();
    const sf = fakeSf({ timeoutAt });
    const { code, lines } = runMain(base(f), sf, { tmpRoot: f.tmpRoot });
    assert.strictEqual(code, EXIT.AGENT_OFF, timeoutAt);
    assert.ok(
      lines.some(
        (l) =>
          l.startsWith("THE AGENT IS OFF.") && l.includes("ran out of time")
      ),
      timeoutAt
    );
    assert.deepStrictEqual(leftInTmp(f), []);
  }
});

// ---------- turning it back on ----------

test("a reactivation failure exits 3 and says the agent is off", () => {
  const f = fixture();
  const sf = fakeSf({ activateWorks: false });
  const { code, lines } = runMain(base(f), sf, { tmpRoot: f.tmpRoot });
  assert.strictEqual(code, EXIT.AGENT_OFF);
  assert.strictEqual(sf.state.active, false);
  assert.ok(lines.some((l) => l.startsWith("THE AGENT IS OFF.")));
});

test("activate that answers success while no version reads Active exits 3", () => {
  const f = fixture();
  const sf = fakeSf({ activateSticks: false });
  const { code, lines } = runMain(base(f), sf, { tmpRoot: f.tmpRoot });
  assert.strictEqual(code, EXIT.AGENT_OFF);
  assert.ok(
    lines.some((l) =>
      l.includes("Activate answered success, but no version reads Active")
    )
  );
});

test("a reactivation failure after a failed deploy still exits 3", () => {
  const f = fixture();
  const sf = fakeSf({ activateWorks: false, deployStatus: "Failed" });
  assert.strictEqual(
    runMain(base(f), sf, { tmpRoot: f.tmpRoot }).code,
    EXIT.AGENT_OFF
  );
});

test("a cleanup failure never hides that the agent is off", () => {
  const f = fixture();
  const sf = fakeSf({ activateWorks: false });
  const { code, lines } = runMain(base(f), sf, {
    tmpRoot: f.tmpRoot,
    fsImpl: failingFs("rmSync")
  });
  assert.strictEqual(code, EXIT.AGENT_OFF);
  assert.ok(lines.some((l) => l.startsWith("THE AGENT IS OFF.")));
  assert.ok(
    lines.some((l) =>
      l.startsWith("Could not remove the release project, left behind at")
    )
  );
});

test("a cleanup failure keeps the exit code of a good release", () => {
  const f = fixture();
  const sf = fakeSf();
  const { code } = runMain(base(f), sf, {
    tmpRoot: f.tmpRoot,
    fsImpl: failingFs("rmSync")
  });
  assert.strictEqual(code, EXIT.OK);
});

test("an agent inactive at the start is released and left inactive", () => {
  const f = fixture();
  const sf = fakeSf({ active: false });
  const { code, lines } = runMain(base(f), sf, { tmpRoot: f.tmpRoot });
  assert.strictEqual(code, EXIT.OK);
  assert.deepStrictEqual(steps(sf.calls), ["read", "deploy", "read"]);
  assert.strictEqual(sf.state.active, false);
  assert.ok(
    lines.includes("The agent was inactive at the start, so I left it inactive")
  );
  assert.ok(!lines.some((l) => l.startsWith("Agent off for")));
});

test("an agent that does not exist yet is deployed with its user and left inactive", () => {
  const f = fixture();
  const sf = fakeSf({ exists: false, active: false });
  const { code, lines } = runMain(base(f), sf, { tmpRoot: f.tmpRoot });
  assert.strictEqual(code, EXIT.OK);
  assert.deepStrictEqual(steps(sf.calls), ["read", "deploy", "read"]);
  assert.ok(lines.some((l) => l.includes("does not exist yet")));
  assert.ok(lines.includes("Agent user check: set"));
  assert.ok(lines.includes("The agent was new, so I left it inactive"));
  assert.strictEqual(sf.state.active, false);
});

// ---------- --without-agent-user ----------

test("--without-agent-user needs no username, adds no user and skips the user check", () => {
  for (const exists of [false, true]) {
    const f = fixture();
    const sf = fakeSf({ exists, active: false });
    const { code, lines } = runMain([...base(f), "--without-agent-user"], sf, {
      env: {},
      tmpRoot: f.tmpRoot
    });
    assert.strictEqual(code, EXIT.OK, `exists ${exists}`);
    assert.deepStrictEqual(steps(sf.calls), ["read", "deploy"]);
    const [p] = sf.projects;
    assert.ok(!p.bot.includes("botUser"));
    assert.strictEqual(JSON.parse(p.project).replacements, undefined);
    assert.strictEqual(p.env, undefined);
    assert.ok(lines.includes("Agent user check skipped, as asked"));
    assert.strictEqual(sf.state.active, false);
  }
});

test("--without-agent-user ignores a username that is set", () => {
  const f = fixture();
  const sf = fakeSf({ exists: false, active: false });
  runMain([...base(f), "--without-agent-user"], sf, {
    env: { SF_AGENT_USERNAME: "  " },
    tmpRoot: f.tmpRoot
  });
  assert.strictEqual(sf.projects[0].env, undefined);
});

test("--without-agent-user refuses an active agent before any change", () => {
  const f = fixture();
  const sf = fakeSf({ active: true });
  const { code, lines } = runMain([...base(f), "--without-agent-user"], sf, {
    env: {},
    tmpRoot: f.tmpRoot
  });
  assert.strictEqual(code, EXIT.USAGE);
  assert.deepStrictEqual(steps(sf.calls), ["read"]);
  assert.match(lines.at(-1), /would leave the active agent .* with no user/);
  assert.strictEqual(sf.state.active, true);
  assert.deepStrictEqual(leftInTmp(f), []);
});

// ---------- the username and the output ----------

test("the masker hides plain, HTML escaped and URL encoded forms in any case", () => {
  const mask = maskerFor(USERNAME);
  const forms = [
    USERNAME,
    USERNAME.toLowerCase(),
    "AGENTUSER&#43;VALUE7731",
    "AGENTUSER&#x2b;VALUE7731",
    "AGENTUSER&#X2B;VALUE7731",
    "AGENTUSER&#0043;VALUE7731",
    "AGENTUSER&plus;VALUE7731",
    "AGENTUSER%2BVALUE7731",
    "&#65;GENTUSER+VALUE7731"
  ];
  for (const form of forms)
    assert.strictEqual(mask(`x ${form} y`), "x <agent user> y", form);
  assert.strictEqual(maskerFor(null)("plain"), "plain");
});

test("release masks its own lines without main's help", () => {
  const f = fixture();
  const sf = fakeSf({
    deployStatus: "Failed",
    failures: [
      {
        componentType: "Bot",
        fullName: AGENT,
        problem: `User ${USERNAME} and AGENTUSER&#43;VALUE7731 have no access`
      }
    ]
  });
  const lines = [];
  release(parseArgs(base(f), ENV), {
    run: sf.run,
    git: fakeGit().git,
    tmpRoot: f.tmpRoot,
    log: (l) => lines.push(l),
    now: () => 0
  });
  const failure = lines.find((l) => l.startsWith("Deploy "));
  assert.ok(
    failure.includes("User <agent user> and <agent user> have no access"),
    failure
  );
});

test("main masks an error that never went through release's printing, and never crashes", () => {
  const lines = [];
  const code = main(["--target-org", "scratch"], {
    env: ENV,
    log: (l) => lines.push(l),
    release: () => {
      throw new TypeError(
        `unexpected for AGENTUSER%2BVALUE7731 and ${USERNAME}`
      );
    }
  });
  assert.strictEqual(code, EXIT.READ_FAILED);
  assert.deepStrictEqual(lines, [
    "release-agent: unexpected for <agent user> and <agent user>"
  ]);
});

test("an error thrown by sf itself is printed masked and exits 2", () => {
  const f = fixture();
  const sf = fakeSf({ throwAt: "read" });
  const { code, lines } = runMain(base(f), sf, { tmpRoot: f.tmpRoot });
  assert.strictEqual(code, EXIT.READ_FAILED);
  assert.ok(lines.at(-1).includes("boom for <agent user>"));
});

test("the username is never printed, written or passed on a command line", () => {
  const scenarios = [
    {},
    {
      deployStatus: "Failed",
      failures: [
        {
          componentType: "Bot",
          fullName: AGENT,
          problem: `User ${USERNAME} has no access`
        }
      ]
    },
    { activateWorks: false },
    { userAfterDeploy: false },
    { active: false },
    { exists: false, active: false },
    { timeoutAt: "deploy" }
  ];
  for (const options of scenarios) {
    const f = fixture();
    const sf = fakeSf(options);
    const { lines } = runMain(base(f), sf, { tmpRoot: f.tmpRoot });
    for (const line of lines)
      assert.ok(!line.toLowerCase().includes(USERNAME.toLowerCase()), line);
    for (const call of sf.calls)
      assert.ok(!call.join(" ").includes(USERNAME), call.join(" "));
    for (const p of sf.projects) {
      assert.ok(!p.bot.includes(USERNAME));
      assert.ok(!p.project.includes(USERNAME));
    }
  }
});

test("the temporary project is removed in every path", () => {
  const scenarios = [
    {},
    { deployStatus: "Failed" },
    { checkOnly: true },
    { deployOut: "no json" },
    { userAfterDeploy: false },
    { activateWorks: false },
    { activateSticks: false },
    { deactivateWorks: false },
    { active: false },
    { exists: false, active: false },
    { timeoutAt: "deactivate" },
    { timeoutAt: "deploy" },
    { timeoutAt: "activate" }
  ];
  for (const options of scenarios) {
    const f = fixture();
    runMain(base(f), fakeSf(options), { tmpRoot: f.tmpRoot });
    assert.deepStrictEqual(leftInTmp(f), [], JSON.stringify(options));
  }
});

// ---------- reading sf output ----------

test("reads the JSON after a notice, a notice in brackets, two objects and an error array", () => {
  assert.strictEqual(jsonFrom(`Warning: beta\n{"a":1}\n`, "x").a, 1);
  assert.strictEqual(
    jsonFrom(`Warning: [beta] this command may change\n{"a":2}\n`, "x").a,
    2
  );
  assert.strictEqual(jsonFrom(`{"a":1}\n{"a":3}\n`, "x").a, 3);
  assert.strictEqual(
    jsonFrom(`{"text":"a } inside [ a string"}`, "x").text,
    "a } inside [ a string"
  );
  assert.strictEqual(
    jsonFrom(`[{"errorCode":"NOT_FOUND"}]`, "x")[0].errorCode,
    "NOT_FOUND"
  );
  assert.throws(() => jsonFrom("nothing", "x"));
  assert.throws(() => jsonFrom("[beta] only", "x"));
  assert.throws(() => jsonFrom("", "x"));
});

test("a bracketed notice before the deploy JSON still releases", () => {
  const f = fixture();
  const sf = fakeSf();
  const inner = sf.run;
  const run = (args, opts) => {
    const result = inner(args, opts);
    return { ...result, stdout: `Warning: [beta] notice\n${result.stdout}` };
  };
  const { code } = runMain(base(f), { ...sf, run }, { tmpRoot: f.tmpRoot });
  assert.strictEqual(code, EXIT.OK);
});

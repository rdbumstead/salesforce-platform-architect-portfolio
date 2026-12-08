// Tests for scripts/release-agent.js. Run: node --test scripts/release-agent.test.js
// No org and no git: sf and git are fakes that keep the agent's state, so each test can check the
// order of the calls, what was printed and what the agent was left as.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const {
  EXIT,
  parseArgs,
  sameOrgId,
  jsonFrom,
  main
} = require("./release-agent.js");

const AGENT = "Portfolio_Guide_Agent";
const ORG_ID_18 = "00Dxx0000000001AAA";
const ORG_ID_15 = ORG_ID_18.slice(0, 15);
const VERSION = "0X9xx0000000001AAA";
// A stand in for the agent user. Not shaped like a real username on purpose.
const USERNAME = "AGENTUSERVALUE7731";
const ENV = { SF_AGENT_USERNAME: USERNAME };

const roots = [];
test.after(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

/** A source folder with the four agent folders, and an empty folder for temp projects. */
function fixture({ botUser = false } = {}) {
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
  const tmpRoot = path.join(root, "tmp");
  fs.mkdirSync(tmpRoot);
  return { root, source, tmpRoot };
}

/**
 * A fake sf. It keeps whether the agent is active and whether its user is set, and answers each
 * command from that state.
 */
function fakeSf({
  active = true,
  orgId = ORG_ID_18,
  deployStatus = "Succeeded",
  checkOnly = false,
  userAfterDeploy = true,
  activateWorks = true,
  deactivateWorks = true,
  deployOut = null,
  failures = []
} = {}) {
  const state = { active, userSet: true };
  const calls = [];
  const projects = [];
  const run = (args, opts = {}) => {
    calls.push(args);
    const ok = (result) => ({
      status: 0,
      stdout: JSON.stringify({ status: 0, result })
    });
    if (args[0] === "org" && args[1] === "display") return ok({ id: orgId });
    if (args[0] === "data" && args[3].includes("FROM BotDefinition")) {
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
                  Status: state.active ? "Active" : "Inactive"
                }
              ]
            }
          }
        ]
      });
    }
    if (args[0] === "api") {
      const bodyArg = args[args.indexOf("--body") + 1];
      const body = JSON.parse(fs.readFileSync(bodyArg.slice(1), "utf8"));
      const wantActive = body.status === "Active";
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
      state.active = wantActive;
      return {
        status: 0,
        stdout: JSON.stringify({
          isActivated: wantActive,
          messages: [],
          success: true
        })
      };
    }
    if (args[0] === "project" && args[1] === "deploy") {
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
        cwd: opts.cwd,
        bot: fs.readFileSync(botFile, "utf8"),
        project: fs.readFileSync(
          path.join(opts.cwd, "sfdx-project.json"),
          "utf8"
        ),
        folders: fs
          .readdirSync(path.join(opts.cwd, "force-app", "main", "default"))
          .sort()
      });
      // A source deploy from a bot with no user clears the user, as the real org does.
      state.userSet = userAfterDeploy;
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
            details: { componentFailures: failures }
          }
        })
      };
    }
    throw new Error(`unexpected sf call ${args.join(" ")}`);
  };
  return { run, calls, state, projects };
}

function fakeGit(status) {
  const calls = [];
  const git = (args) => {
    calls.push(args);
    return { status };
  };
  return { calls, git };
}

function runMain(argv, sf, { env = ENV, git = fakeGit(1).git, tmpRoot } = {}) {
  const lines = [];
  let clock = 0;
  const code = main(argv, {
    run: sf.run,
    git,
    env,
    tmpRoot,
    now: () => (clock += 1000),
    log: (l) => lines.push(l)
  });
  return { code, lines };
}

/** The kind of each sf call, in order. */
function steps(calls) {
  return calls.map((args) => {
    if (args[0] === "org") return "org";
    if (args[0] === "data") return "read";
    if (args[0] === "project") return "deploy";
    if (args[0] === "api") {
      const file = args[args.indexOf("--body") + 1];
      return file.endsWith("inactive.json") ? "deactivate" : "activate";
    }
    return args.join(" ");
  });
}

const base = (f) => ["--target-org", "scratch", "--source", f.source];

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

test("usage errors exit 4 and touch nothing", () => {
  const f = fixture();
  const cases = [
    [[], ENV],
    [["--target-org", "p", "--nope"], ENV],
    [["--target-org", "p"], {}],
    [["--target-org", "p x"], ENV],
    [["--target-org", "p", "--agent", "Bad Name"], ENV],
    [["--target-org", "p", "--from", "--quiet"], ENV],
    [["--target-org", "p", "--from", "-p"], ENV],
    [["--target-org", "p", "--expect-org-id", "00D"], ENV],
    [["--target-org", "p", "--wait", "0"], ENV],
    [["--target-org", "p", "--api-version", "v65"], ENV]
  ];
  for (const [argv, env] of cases) {
    const sf = fakeSf();
    const { code } = runMain(argv, sf, { env, tmpRoot: f.tmpRoot });
    assert.strictEqual(code, EXIT.USAGE, argv.join(" "));
    assert.strictEqual(sf.calls.length, 0, argv.join(" "));
  }
});

test("compares 15 and 18 character org Ids", () => {
  assert.ok(sameOrgId(ORG_ID_18, ORG_ID_15));
  assert.ok(sameOrgId(ORG_ID_15, ORG_ID_18));
  assert.ok(sameOrgId(ORG_ID_18, ORG_ID_18));
  assert.ok(!sameOrgId(ORG_ID_18, "00Dxx0000000002AAA"));
  assert.ok(!sameOrgId(ORG_ID_15, "00DXX0000000001"));
});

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

test("the right org given as 15 characters goes ahead", () => {
  const f = fixture();
  const sf = fakeSf();
  const { code } = runMain([...base(f), "--expect-org-id", ORG_ID_15], sf, {
    tmpRoot: f.tmpRoot
  });
  assert.strictEqual(code, EXIT.OK);
});

test("no agent change since --from exits 0 with no org call", () => {
  const f = fixture();
  const sf = fakeSf();
  const git = fakeGit(0);
  const { code, lines } = runMain([...base(f), "--from", "HEAD~1"], sf, {
    git: git.git,
    tmpRoot: f.tmpRoot
  });
  assert.strictEqual(code, EXIT.OK);
  assert.strictEqual(sf.calls.length, 0);
  assert.deepStrictEqual(lines, [
    "No agent change since HEAD~1, nothing to release"
  ]);
  const diff = git.calls[0];
  assert.deepStrictEqual(diff.slice(0, 5), [
    "diff",
    "--quiet",
    "HEAD~1",
    "HEAD",
    "--"
  ]);
  for (const folder of [
    "bots",
    "genAiPlannerBundles",
    "genAiPlugins",
    "genAiFunctions"
  ])
    assert.ok(
      diff.some((p) => p.endsWith(`/${folder}`)),
      folder
    );
});

test("a git error on --from is a read failure with no org call", () => {
  const f = fixture();
  const sf = fakeSf();
  const { code } = runMain([...base(f), "--from", "nope"], sf, {
    git: fakeGit(128).git,
    tmpRoot: f.tmpRoot
  });
  assert.strictEqual(code, EXIT.READ_FAILED);
  assert.strictEqual(sf.calls.length, 0);
});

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
  // The release project holds the four folders, a placeholder user and a replacement by name.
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
  const project = JSON.parse(p.project);
  assert.deepStrictEqual(project.replacements, [
    {
      glob: "force-app/main/default/bots/**/*.bot-meta.xml",
      stringToReplace: "SF_AGENT_USERNAME_PLACEHOLDER",
      replaceWithEnv: "SF_AGENT_USERNAME"
    }
  ]);
  const deploy = sf.calls.find((c) => c[0] === "project");
  assert.ok(!deploy.includes("--ignore-conflicts"));
  assert.ok(deploy.includes("--json"));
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

test("--ignore-conflicts and --wait reach the deploy", () => {
  const f = fixture();
  const sf = fakeSf();
  runMain([...base(f), "--ignore-conflicts", "--wait", "12"], sf, {
    tmpRoot: f.tmpRoot
  });
  const deploy = sf.calls.find((c) => c[0] === "project");
  assert.ok(deploy.includes("--ignore-conflicts"));
  assert.strictEqual(deploy[deploy.indexOf("--wait") + 1], "12");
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
    lines.some((l) => l.includes("GenAiPlugin Portfolio_Career: bad xml"))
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
  const { code } = runMain(base(f), sf, { tmpRoot: f.tmpRoot });
  assert.strictEqual(code, EXIT.READ_FAILED);
  assert.strictEqual(sf.state.active, true);
});

test("no agent user after the deploy is a failure and still reactivates", () => {
  const f = fixture();
  const sf = fakeSf({ userAfterDeploy: false });
  const { code, lines } = runMain(base(f), sf, { tmpRoot: f.tmpRoot });
  assert.strictEqual(code, EXIT.FAILED);
  assert.ok(lines.includes("Agent user check: not set after the deploy"));
  assert.ok(steps(sf.calls).includes("activate"));
});

test("a reactivation failure exits 3 and says the agent is off", () => {
  const f = fixture();
  const sf = fakeSf({ activateWorks: false });
  const { code, lines } = runMain(base(f), sf, { tmpRoot: f.tmpRoot });
  assert.strictEqual(code, EXIT.AGENT_OFF);
  assert.strictEqual(sf.state.active, false);
  assert.ok(lines.some((l) => l.startsWith("THE AGENT IS OFF.")));
});

test("a reactivation failure after a failed deploy still exits 3", () => {
  const f = fixture();
  const sf = fakeSf({ activateWorks: false, deployStatus: "Failed" });
  assert.strictEqual(
    runMain(base(f), sf, { tmpRoot: f.tmpRoot }).code,
    EXIT.AGENT_OFF
  );
});

test("a failed deactivate deploys nothing, leaves the agent active and exits 1", () => {
  const f = fixture();
  const sf = fakeSf({ deactivateWorks: false });
  const { code } = runMain(base(f), sf, { tmpRoot: f.tmpRoot });
  assert.strictEqual(code, EXIT.FAILED);
  assert.ok(!steps(sf.calls).includes("deploy"));
  assert.strictEqual(sf.state.active, true);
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
    { active: false }
  ];
  for (const options of scenarios) {
    const f = fixture();
    const sf = fakeSf(options);
    const { lines } = runMain(base(f), sf, { tmpRoot: f.tmpRoot });
    for (const line of lines) assert.ok(!line.includes(USERNAME), line);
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
    { deactivateWorks: false },
    { active: false }
  ];
  for (const options of scenarios) {
    const f = fixture();
    runMain(base(f), fakeSf(options), { tmpRoot: f.tmpRoot });
    assert.deepStrictEqual(
      fs.readdirSync(f.tmpRoot),
      [],
      JSON.stringify(options)
    );
  }
});

test("a source with no bot file is a read failure before any change", () => {
  const f = fixture();
  fs.rmSync(path.join(f.source, "bots"), { recursive: true });
  const sf = fakeSf();
  const { code } = runMain(base(f), sf, { tmpRoot: f.tmpRoot });
  assert.strictEqual(code, EXIT.READ_FAILED);
  assert.ok(!steps(sf.calls).includes("deactivate"));
  assert.deepStrictEqual(fs.readdirSync(f.tmpRoot), []);
});

test("reads the JSON after a notice sf prints first, and an error array", () => {
  assert.strictEqual(jsonFrom(`Warning: beta\n{"a":1}\n`, "x").a, 1);
  assert.strictEqual(
    jsonFrom(`[{"errorCode":"NOT_FOUND"}]`, "x")[0].errorCode,
    "NOT_FOUND"
  );
  assert.throws(() => jsonFrom("nothing", "x"));
});

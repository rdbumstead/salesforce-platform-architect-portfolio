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
  MAX_WAIT_MINUTES,
  WATCH_READS,
  parseArgs,
  sameOrgId,
  jsonFrom,
  maskerFor,
  runCommand,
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
 *
 * `lateFlip` makes a deactivate that ran out of time land anyway: the agent turns Inactive on that
 * many reads later, as a call the org still runs after the script gave up on it.
 * `deactivateSticks: false` answers success and leaves the agent Active.
 * `deactivateLandsAt` makes a deactivate that answers success turn the agent Inactive only at
 * that read after it, as an org that is slow to show the change.
 * `activateFailures` fails that many activate calls before they work, and `activateLands` makes a
 * failed activate turn the agent on all the same.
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
  activateFailures = 0,
  activateLands = false,
  deactivateWorks = true,
  deactivateSticks = true,
  deactivateLandsAt = 0,
  lateFlip = 0,
  noRecords = false,
  twoActive = false,
  deployOut = null,
  failures = [],
  timeoutAt = null,
  throwAt = null
} = {}) {
  const state = {
    exists,
    active,
    userSet: exists,
    pendingFlip: 0,
    landed: false
  };
  const calls = [];
  const options = [];
  const projects = [];
  let activations = 0;
  const run = (args, opts = {}) => {
    calls.push(args);
    options.push(opts);
    const kind = kindOf(args);
    if (throwAt === kind) throw new Error(`boom for ${USERNAME}`);
    if (kind === "deactivate" && timeoutAt === "deactivate" && lateFlip)
      state.pendingFlip = lateFlip;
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
      if (state.pendingFlip > 0) {
        state.pendingFlip -= 1;
        if (state.pendingFlip === 0) {
          state.active = false;
          state.landed = true;
        }
      }
      if (noRecords) return ok({ totalSize: 0, done: true });
      if (!state.exists) return ok({ records: [] });
      const versions = [
        {
          Id: VERSION,
          VersionNumber: 1,
          Status: status || (state.active ? "Active" : "Inactive")
        }
      ];
      if (twoActive)
        versions.push({
          Id: "0X9xx0000000002AAA",
          VersionNumber: 2,
          Status: "Active"
        });
      return ok({
        records: [
          {
            Id: "0Xxxx0000000001AAA",
            BotUserId: state.userSet ? "005xx0000000001AAA" : null,
            BotVersions: { records: versions }
          }
        ]
      });
    }
    if (kind === "deactivate" || kind === "activate") {
      const wantActive = kind === "activate";
      if (wantActive) activations += 1;
      let works = wantActive ? activateWorks : deactivateWorks;
      if (wantActive && activations <= activateFailures) works = false;
      if (!works) {
        if (wantActive && activateLands) state.active = true;
        return {
          status: 1,
          stdout: JSON.stringify({
            isActivated: !wantActive,
            messages: ["refused"],
            success: false
          })
        };
      }
      if (!wantActive && deactivateLandsAt)
        state.pendingFlip = deactivateLandsAt;
      else if (wantActive ? activateSticks : deactivateSticks)
        state.active = wantActive;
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

/**
 * A fake git. `diff` and `status` are the exit codes, `untracked` the porcelain output. `repo`
 * says whether the source is in a work tree, and when it is not, git answers as it really does
 * for a folder outside every repository. `revParse` replaces that answer whole, for the other
 * ways git can fail. `ignored` lists the files git ignores and `lsFiles` is the listing's exit code.
 */
function fakeGit({
  diff = 1,
  status = 0,
  untracked = "",
  repo = true,
  revParse = null,
  ignored = [],
  lsFiles = 0
} = {}) {
  const calls = [];
  const git = (args) => {
    calls.push(args);
    if (args[0] === "diff") return { status: diff, stdout: "" };
    if (args[0] === "status") return { status, stdout: untracked };
    if (args.includes("rev-parse")) {
      if (revParse) return { stdout: "", stderr: "", ...revParse };
      return repo
        ? { status: 0, stdout: "true\n", stderr: "" }
        : {
            status: 128,
            stdout: "",
            stderr:
              "fatal: not a git repository (or any of the parent directories): .git\n"
          };
    }
    if (args.includes("ls-files"))
      return {
        status: lsFiles,
        stdout: ignored.map((file) => `${file}\0`).join("")
      };
    throw new Error(`unexpected git call ${args.join(" ")}`);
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
  const waits = [];
  let clock = 0;
  const code = main(argv, {
    run: sf.run,
    git,
    env,
    tmpRoot,
    fs: fsImpl,
    platform,
    now: () => (clock += 1000),
    wait: (ms) => waits.push(ms),
    log: (l) => lines.push(l)
  });
  return { code, lines, waits };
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
    "read",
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
      lines.some((l) => l.startsWith("THE AGENT IS OFF.")),
      timeoutAt
    );
    assert.ok(
      lines.some((l) => l.includes("ran out of time")),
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

// ---------- a deactivate that lands late ----------

test("a deactivate that runs out of time and lands later is undone during the watch, with no deploy", () => {
  const f = fixture();
  const sf = fakeSf({ timeoutAt: "deactivate", lateFlip: 3 });
  const { code, lines, waits } = runMain(base(f), sf, { tmpRoot: f.tmpRoot });
  assert.strictEqual(code, EXIT.FAILED);
  assert.ok(!steps(sf.calls).includes("deploy"));
  // The late answer landed during the run, and the script turned the agent back on after it.
  assert.strictEqual(sf.state.landed, true);
  assert.strictEqual(sf.state.active, true);
  assert.ok(steps(sf.calls).includes("activate"));
  assert.strictEqual(steps(sf.calls).at(-1), "read");
  assert.ok(
    lines.some((l) =>
      /^Watch read 3: Inactive, activate answered success$/.test(l)
    )
  );
  assert.ok(
    lines.some(
      (l) =>
        l ===
        "Version 1 reads Active at the last read of the watch. The watch has ended, and a change after it would go unseen."
    )
  );
  assert.strictEqual(waits.length, WATCH_READS - 1);
  assert.deepStrictEqual(leftInTmp(f), []);
});

test("a deactivate that lands late and cannot be undone exits 3", () => {
  const f = fixture();
  const sf = fakeSf({
    timeoutAt: "deactivate",
    lateFlip: 2,
    activateWorks: false
  });
  const { code, lines } = runMain(base(f), sf, { tmpRoot: f.tmpRoot });
  assert.strictEqual(code, EXIT.AGENT_OFF);
  assert.ok(!steps(sf.calls).includes("deploy"));
  assert.strictEqual(sf.state.active, false);
  assert.ok(lines.some((l) => l.startsWith("THE AGENT IS OFF.")));
  assert.ok(lines.some((l) => l.startsWith("Agent off for")));
});

test("a deactivate whose answer cannot be read is watched the same way", () => {
  const f = fixture();
  const sf = fakeSf();
  const inner = sf.run;
  const run = (args, opts) => {
    const result = inner(args, opts);
    return kindOf(args) === "deactivate"
      ? { ...result, stdout: "socket hang up" }
      : result;
  };
  const { code, lines } = runMain(
    base(f),
    { ...sf, run },
    {
      tmpRoot: f.tmpRoot
    }
  );
  // The deactivate really landed, so the watch has to turn the agent back on.
  assert.strictEqual(code, EXIT.FAILED);
  assert.ok(!steps(sf.calls).includes("deploy"));
  assert.strictEqual(sf.state.active, true);
  assert.ok(lines.some((l) => l.startsWith("Watch read 1: Inactive")));
});

test("a deactivate that answers success but never reads Inactive deploys nothing and exits 1", () => {
  const f = fixture();
  const sf = fakeSf({ deactivateSticks: false });
  const { code, lines } = runMain(base(f), sf, { tmpRoot: f.tmpRoot });
  assert.strictEqual(code, EXIT.FAILED);
  assert.ok(!steps(sf.calls).includes("deploy"));
  assert.ok(
    lines.includes(
      "Deactivate answered success, but the agent never read Inactive. Nothing was deployed."
    )
  );
  assert.strictEqual(sf.state.active, true);
});

test("the deploy starts only after a read of Inactive", () => {
  const f = fixture();
  const sf = fakeSf();
  runMain(base(f), sf, { tmpRoot: f.tmpRoot });
  const kinds = steps(sf.calls);
  const deployAt = kinds.indexOf("deploy");
  assert.deepStrictEqual(kinds.slice(deployAt - 2, deployAt), [
    "deactivate",
    "read"
  ]);
});

test("an activate that fails is read again and retried before the agent is called off", () => {
  const f = fixture();
  const sf = fakeSf({ activateFailures: 1 });
  const { code, lines } = runMain(base(f), sf, { tmpRoot: f.tmpRoot });
  assert.strictEqual(code, EXIT.OK);
  assert.strictEqual(sf.state.active, true);
  assert.ok(!lines.some((l) => l.startsWith("THE AGENT IS OFF.")));
});

test("an activate that answers failure but lands is read as Active, not off", () => {
  const f = fixture();
  const sf = fakeSf({ activateWorks: false, activateLands: true });
  const { code, lines } = runMain(base(f), sf, { tmpRoot: f.tmpRoot });
  assert.strictEqual(code, EXIT.OK);
  assert.strictEqual(sf.state.active, true);
  assert.ok(!lines.some((l) => l.startsWith("THE AGENT IS OFF.")));
});

// ---------- reading the org ----------

test("a query answer with no records list is a read failure, not a missing agent", () => {
  const f = fixture();
  const sf = fakeSf({ noRecords: true });
  const { code, lines } = runMain(base(f), sf, { tmpRoot: f.tmpRoot });
  assert.strictEqual(code, EXIT.READ_FAILED);
  assert.deepStrictEqual(steps(sf.calls), ["read"]);
  assert.match(lines.at(-1), /no records list/);
  assert.deepStrictEqual(leftInTmp(f), []);
});

test("two versions reading Active is a read failure before any change", () => {
  const f = fixture();
  const sf = fakeSf({ twoActive: true });
  const { code, lines } = runMain(base(f), sf, { tmpRoot: f.tmpRoot });
  assert.strictEqual(code, EXIT.READ_FAILED);
  assert.deepStrictEqual(steps(sf.calls), ["read"]);
  assert.match(lines.at(-1), /2 versions of .* read Active/);
});

// ---------- the deploy answer ----------

const deployJson = (id, status, checkOnly = false) =>
  JSON.stringify({
    status: status === "Succeeded" ? 0 : 1,
    result: {
      id,
      status,
      checkOnly,
      numberComponentsDeployed: 10,
      numberComponentErrors: 0,
      details: { componentFailures: [] }
    }
  });

test("the deploy result is picked by its shape, not by being the last JSON", () => {
  const f = fixture();
  const sf = fakeSf({
    deployOut: `${deployJson("0Afxx0000000001AAA", "Succeeded")}\n{"status":0,"warnings":["update available"]}\n`
  });
  const { code, lines } = runMain(base(f), sf, { tmpRoot: f.tmpRoot });
  assert.strictEqual(code, EXIT.OK);
  assert.ok(
    lines.some((l) =>
      l.startsWith("Deploy 0Afxx0000000001AAA: status Succeeded")
    )
  );
});

test("two deploy results that disagree are a failure", () => {
  const f = fixture();
  const sf = fakeSf({
    deployOut: `${deployJson("0Afxx0000000001AAA", "Failed")}\n${deployJson("0Afxx0000000001AAA", "Succeeded")}\n`
  });
  const { code, lines } = runMain(base(f), sf, { tmpRoot: f.tmpRoot });
  assert.strictEqual(code, EXIT.FAILED);
  assert.ok(lines.some((l) => l.includes("deploy results that disagree")));
  assert.strictEqual(sf.state.active, true);
});

test("JSON with no deploy result in it is a failure, and two that agree are one result", () => {
  const f = fixture();
  const none = fakeSf({ deployOut: `{"status":1,"message":"no auth"}` });
  const r1 = runMain(base(f), none, { tmpRoot: f.tmpRoot });
  assert.strictEqual(r1.code, EXIT.FAILED);
  assert.ok(r1.lines.some((l) => l.includes("no deploy result")));
  const same = deployJson("0Afxx0000000001AAA", "Succeeded");
  const twice = fakeSf({ deployOut: `${same}\n${same}` });
  assert.strictEqual(
    runMain(base(f), twice, { tmpRoot: f.tmpRoot }).code,
    EXIT.OK
  );
});

// ---------- the lesser checks ----------

test("the masker also hides the plus as a space, double escapes and a line split", () => {
  const mask = maskerFor(USERNAME);
  const forms = [
    "AGENTUSER VALUE7731",
    "AGENTUSER&amp;#43;VALUE7731",
    "AGENTUSER&amp;#x2B;VALUE7731",
    "AGENTUSER&amp;plus;VALUE7731",
    "AGENTUSER%252BVALUE7731",
    "AGENTUSER+VAL\nUE7731",
    "AGENTUSER+VAL\r\n    UE7731"
  ];
  for (const form of forms)
    assert.strictEqual(mask(`x ${form} y`), "x <agent user> y", form);
});

test("a username with a C1 control or a zero width character is a usage error", () => {
  const f = fixture();
  for (const value of ["a\u0085b", "a\u009fb", "a​b", "a‍b", "a⁠b", "a﻿b"]) {
    const sf = fakeSf();
    const { code } = runMain(base(f), sf, {
      env: { SF_AGENT_USERNAME: value },
      tmpRoot: f.tmpRoot
    });
    assert.strictEqual(code, EXIT.USAGE, JSON.stringify(value));
    assert.strictEqual(sf.calls.length, 0);
  }
});

test("--wait takes a plain whole number up to the ceiling", () => {
  assert.strictEqual(MAX_WAIT_MINUTES, 120);
  for (const bad of ["1e1", "10.0", "0x10", "+5", "121", "0", " 5"])
    assert.throws(
      () => parseArgs(["--target-org", "p", "--wait", bad], ENV),
      /--wait/,
      bad
    );
  assert.strictEqual(
    parseArgs(["--target-org", "p", "--wait", "120"], ENV).wait,
    120
  );
  assert.strictEqual(
    parseArgs(["--target-org", "p", "--wait", "1"], ENV).wait,
    1
  );
});

test("--from with .. is refused as a range", () => {
  for (const ref of ["main..HEAD", "a...b", "HEAD..", "x/../y"])
    assert.throws(
      () => parseArgs(["--target-org", "p", "--from", ref], ENV),
      /not a range/,
      ref
    );
});

test("files git ignores are left out of the release project", () => {
  const f = fixture();
  fs.writeFileSync(path.join(f.source, "genAiPlugins", "local.xml"), "<x/>\n");
  const sf = fakeSf();
  const inner = sf.run;
  let copied = null;
  const run = (args, opts) => {
    if (kindOf(args) === "deploy")
      copied = fs.readdirSync(
        path.join(opts.cwd, "force-app", "main", "default", "genAiPlugins")
      );
    return inner(args, opts);
  };
  const git = fakeGit({ ignored: ["genAiPlugins/local.xml"] });
  const { code, lines } = runMain(
    base(f),
    { ...sf, run },
    {
      tmpRoot: f.tmpRoot,
      git: git.git
    }
  );
  assert.strictEqual(code, EXIT.OK);
  assert.deepStrictEqual(copied, ["x.xml"]);
  assert.ok(lines.includes("Left out 1 files git ignores"));
  const listing = git.calls.find((c) => c.includes("ls-files"));
  assert.deepStrictEqual(listing.slice(0, 2), ["-C", f.source]);
  assert.ok(listing.includes("--ignored"));
});

test("a source outside git is copied whole and says so, and a failed listing is a read failure", () => {
  const f = fixture();
  const sf = fakeSf();
  const { code, lines } = runMain(base(f), sf, {
    tmpRoot: f.tmpRoot,
    git: fakeGit({ repo: false }).git
  });
  assert.strictEqual(code, EXIT.OK);
  assert.ok(
    lines.includes(
      "The source is not in a git work tree, so I copy every file in it"
    )
  );
  const broken = fakeSf();
  assert.strictEqual(
    runMain(base(f), broken, {
      tmpRoot: f.tmpRoot,
      git: fakeGit({ lsFiles: 128 }).git
    }).code,
    EXIT.READ_FAILED
  );
  assert.deepStrictEqual(steps(broken.calls), ["read"]);
});

test("a cleanup that fails after a failed build prints the folder left behind", () => {
  const f = fixture();
  const sf = fakeSf();
  const failing = {
    ...failingFs("cpSync"),
    rmSync: () => {
      throw new Error("rmSync refused");
    }
  };
  const { code, lines } = runMain(base(f), sf, {
    tmpRoot: f.tmpRoot,
    fsImpl: failing
  });
  assert.strictEqual(code, EXIT.READ_FAILED);
  assert.ok(
    lines.some(
      (l) =>
        l.startsWith("Could not remove the release project, left behind at") &&
        l.includes(f.tmpRoot)
    )
  );
  fs.rmSync(f.tmpRoot, { recursive: true, force: true });
});

test("the usage text names the watch, the wait ceiling, ignored files and two active versions", () => {
  const text = fs.readFileSync(
    path.join(__dirname, "release-agent.js"),
    "utf8"
  );
  const header = text.slice(0, text.indexOf("const { spawnSync }"));
  for (const phrase of [
    "WATCH_READS",
    "MAX_WAIT_MINUTES (120)",
    "files git ignores",
    "More than one version reading Active",
    'A ref with ".." is'
  ])
    assert.ok(header.includes(phrase), phrase);
});

// ---------- masking with no agent user, git failures, the last watch read, the deploy envelope ----------

test("--without-agent-user still masks a username set in the environment, on every line", () => {
  const problem = `User ${USERNAME}, AGENTUSER&#43;VALUE7731 and AGENTUSER%2BVALUE7731 not found`;
  const failed = {
    active: false,
    deployStatus: "Failed",
    failures: [{ componentType: "Bot", fullName: AGENT, problem }]
  };
  // Through main, the way the script runs.
  const f = fixture();
  const sf = fakeSf(failed);
  const { code, lines } = runMain([...base(f), "--without-agent-user"], sf, {
    env: ENV,
    tmpRoot: f.tmpRoot
  });
  assert.strictEqual(code, EXIT.FAILED);
  assert.strictEqual(sf.projects[0].env, undefined);
  for (const line of lines) assert.ok(!/agentuser/i.test(line), line);
  assert.ok(
    lines.some((l) =>
      l.includes("User <agent user>, <agent user> and <agent user> not found")
    ),
    lines.join("\n")
  );
  // Through release alone, so its own masking holds in this mode too.
  const g = fixture();
  const direct = fakeSf(failed);
  const own = [];
  release(parseArgs([...base(g), "--without-agent-user"], ENV), {
    run: direct.run,
    git: fakeGit().git,
    tmpRoot: g.tmpRoot,
    log: (l) => own.push(l),
    now: () => 0
  });
  assert.ok(own.length > 0);
  for (const line of own) assert.ok(!/agentuser/i.test(line), line);
});

test("only git's not a git repository answer copies everything, and any other git failure stops before any change", () => {
  const failures = [
    {
      status: 128,
      stderr:
        "fatal: detected dubious ownership in repository at '/work/source'\n"
    },
    { status: null, stderr: "" },
    { status: 0, stdout: "false\n" },
    { status: 1, stderr: "error: something else\n" }
  ];
  for (const revParse of failures) {
    const f = fixture();
    fs.writeFileSync(path.join(f.source, "genAiPlugins", "x.local"), "x");
    const sf = fakeSf();
    const { code, lines } = runMain(base(f), sf, {
      tmpRoot: f.tmpRoot,
      git: fakeGit({ revParse }).git
    });
    const label = JSON.stringify(revParse);
    assert.strictEqual(code, EXIT.READ_FAILED, label);
    assert.deepStrictEqual(steps(sf.calls), ["read"], label);
    assert.strictEqual(sf.projects.length, 0, label);
    assert.strictEqual(sf.state.active, true, label);
    assert.deepStrictEqual(leftInTmp(f), [], label);
    assert.match(lines.at(-1), /git could not tell whether .* Nothing changed/);
    assert.ok(!lines.some((l) => l.includes("not in a git work tree")), label);
  }
  // The answer git really gives for a folder outside every repository copies the source whole.
  const outside = fixture();
  const sf = fakeSf();
  const { code, lines } = runMain(base(outside), sf, {
    tmpRoot: outside.tmpRoot,
    git: fakeGit({ repo: false }).git
  });
  assert.strictEqual(code, EXIT.OK);
  assert.ok(
    lines.includes(
      "The source is not in a git work tree, so I copy every file in it"
    )
  );
  // The real git says the same for a temp folder, where git is installed and the temp folder
  // sits outside every repository.
  const real = fixture();
  const probe = require("child_process").spawnSync(
    "git",
    ["-C", real.source, "rev-parse", "--is-inside-work-tree"],
    { encoding: "utf8", env: { ...process.env, LC_ALL: "C" } }
  );
  if (probe.error || probe.status === 0) return;
  const realLines = [];
  const realCode = release(parseArgs(base(real), ENV), {
    run: fakeSf().run,
    tmpRoot: real.tmpRoot,
    log: (l) => realLines.push(l),
    now: () => 0,
    wait: () => {}
  });
  assert.strictEqual(realCode, EXIT.OK, realLines.join("\n"));
  assert.ok(
    realLines.includes(
      "The source is not in a git work tree, so I copy every file in it"
    )
  );
});

test("a deactivate that lands at the last read of the watch gets an activate and a read after it", () => {
  // The watch reads the agent seven times and then once more. The late deactivate lands at that
  // eighth read.
  const f = fixture();
  const sf = fakeSf({ timeoutAt: "deactivate", lateFlip: 8 });
  const { code, lines } = runMain(base(f), sf, { tmpRoot: f.tmpRoot });
  assert.strictEqual(sf.state.landed, true);
  assert.strictEqual(code, EXIT.FAILED, lines.join("\n"));
  assert.strictEqual(sf.state.active, true);
  assert.ok(!steps(sf.calls).includes("deploy"));
  assert.deepStrictEqual(steps(sf.calls).slice(-2), ["activate", "read"]);
  assert.ok(
    lines.includes("Last watch read: Inactive, activate answered success")
  );
  assert.ok(!lines.some((l) => l.startsWith("THE AGENT IS OFF.")));
  // When the activate does not work, the attempts left are spent and then it exits 3.
  const g = fixture();
  const stuck = fakeSf({
    timeoutAt: "deactivate",
    lateFlip: 8,
    activateWorks: false
  });
  const off = runMain(base(g), stuck, { tmpRoot: g.tmpRoot });
  assert.strictEqual(off.code, EXIT.AGENT_OFF);
  assert.strictEqual(
    steps(stuck.calls).filter((k) => k === "activate").length,
    3
  );
  assert.strictEqual(steps(stuck.calls).at(-1), "read");
  assert.ok(off.lines.some((l) => l.startsWith("THE AGENT IS OFF.")));
});

test("after a watch that only ever read Active, the line says so and says the window has ended", () => {
  const f = fixture();
  const sf = fakeSf({ timeoutAt: "deactivate" });
  const { code, lines } = runMain(base(f), sf, { tmpRoot: f.tmpRoot });
  assert.strictEqual(code, EXIT.FAILED);
  assert.ok(
    lines.includes(
      "Version 1 read Active at every one of the 8 reads of the watch, over about 30 s. The watch has ended, and a change after it would go unseen."
    ),
    lines.join("\n")
  );
  const text = fs.readFileSync(
    path.join(__dirname, "release-agent.js"),
    "utf8"
  );
  const header = text.slice(0, text.indexOf("const { spawnSync }"));
  assert.ok(header.includes("the watch window is about 30 s"));
  assert.ok(header.includes("covers only that window"));
});

test("a top level error around a Succeeded result, or beside it, fails the deploy", () => {
  const good = deployJson("0Afxx0000000001AAA", "Succeeded");
  const result = JSON.parse(good).result;
  const cases = {
    "status 1 envelope": JSON.stringify({
      status: 1,
      name: "DeployFailed",
      message: "failed",
      result
    }),
    "error name only": JSON.stringify({
      status: 0,
      name: "DeployFailed",
      message: "failed",
      result
    }),
    "error after": `${good}\n${JSON.stringify({ status: 1, message: "boom" })}\n`,
    "error before": `${JSON.stringify({ status: 1, name: "Boom", message: "boom" })}\n${good}\n`
  };
  for (const [name, deployOut] of Object.entries(cases)) {
    const f = fixture();
    const sf = fakeSf({ deployOut });
    const { code, lines } = runMain(base(f), sf, { tmpRoot: f.tmpRoot });
    assert.strictEqual(code, EXIT.FAILED, name);
    assert.strictEqual(sf.state.active, true, name);
    assert.ok(!lines.includes(`Released ${AGENT}`), name);
    assert.ok(
      lines.some((l) =>
        l.includes(
          "The answer also reports an error, so I count the deploy as failed"
        )
      ),
      name
    );
  }
  // A notice before the JSON and a warnings object after it still release.
  for (const deployOut of [
    `Warning: [beta] notice\n${good}\n`,
    `${good}\n{"status":0,"warnings":["update available"]}\n`
  ]) {
    const f = fixture();
    assert.strictEqual(
      runMain(base(f), fakeSf({ deployOut }), { tmpRoot: f.tmpRoot }).code,
      EXIT.OK,
      deployOut
    );
  }
});

test("a deactivate that answers success and reads Inactive only at the third read still deploys", () => {
  const f = fixture();
  const sf = fakeSf({ deactivateLandsAt: 3 });
  const { code, waits } = runMain(base(f), sf, { tmpRoot: f.tmpRoot });
  assert.strictEqual(code, EXIT.OK);
  const kinds = steps(sf.calls);
  const deployAt = kinds.indexOf("deploy");
  assert.ok(deployAt > 0, kinds.join(","));
  assert.deepStrictEqual(kinds.slice(1, deployAt), [
    "deactivate",
    "read",
    "read",
    "read"
  ]);
  assert.strictEqual(waits.length >= 2, true);
  assert.strictEqual(sf.state.active, true);
});

test("a username with any invisible or format character is a usage error, by Unicode property", () => {
  const f = fixture();
  // Code points, so the file itself holds no invisible character: a tag character, a variation
  // selector, the Hangul filler, the combining grapheme joiner, the Arabic letter mark, a musical
  // format character, the line separator, a no break space, a supplementary variation selector, a
  // private use character and a lone surrogate.
  const hidden = [
    0xe0001, 0xfe0f, 0x3164, 0x034f, 0x061c, 0x1d173, 0x2028, 0x00a0, 0xe0100,
    0xe000, 0xd800
  ];
  for (const value of hidden.map((code) => `a${String.fromCodePoint(code)}b`)) {
    const sf = fakeSf();
    const { code } = runMain(base(f), sf, {
      env: { SF_AGENT_USERNAME: value },
      tmpRoot: f.tmpRoot
    });
    assert.strictEqual(code, EXIT.USAGE, JSON.stringify(value));
    assert.strictEqual(sf.calls.length, 0);
  }
  for (const value of [
    USERNAME,
    "agent.user+x@example.invalid",
    "ünï@x.invalid"
  ])
    assert.strictEqual(
      parseArgs(["--target-org", "p"], { SF_AGENT_USERNAME: value })
        .agentUsername,
      value
    );
});

test("the masker hides the plus as %20 and a line split inside an escape", () => {
  const mask = maskerFor(USERNAME);
  const forms = [
    "AGENTUSER%20VALUE7731",
    "AGENTUSER%2520VALUE7731",
    "AGENTUSER%2\n  BVALUE7731",
    "AGENTUSER%\r\n    2BVALUE7731",
    "AGENTUSER%25\n2BVALUE7731",
    "AGENTUSER&#4\n3;VALUE7731",
    "AGENTUSER&#x2\n b;VALUE7731",
    "AGENTUSER&am\np;#43;VALUE7731",
    "AGENTUSER&pl\nus;VALUE7731",
    "AGENTU\nSER%2\nBVALUE7731"
  ];
  for (const form of forms)
    assert.strictEqual(
      mask(`x ${form} y`),
      "x <agent user> y",
      JSON.stringify(form)
    );
  assert.strictEqual(
    mask("x AGENTUSER%21VALUE7731 y"),
    "x AGENTUSER%21VALUE7731 y"
  );
});

// ---------- the process tree ----------

const TREE = `const { spawn } = require("child_process");
const fs = require("fs");
const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
fs.writeFileSync(process.argv[2], JSON.stringify([process.pid, child.pid]));
setInterval(() => {}, 1000);
`;

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

test("a call that runs out of time ends its whole process tree, grandchildren included", () => {
  const f = fixture();
  const script = path.join(f.root, "tree.js");
  const pidFile = path.join(f.root, "pids.json");
  fs.writeFileSync(script, TREE);
  const result = runCommand(process.execPath, [script, pidFile], {
    timeoutMs: 8000
  });
  const pids = JSON.parse(fs.readFileSync(pidFile, "utf8"));
  try {
    assert.strictEqual(result.timedOut, true);
    // Give the system a moment to reap what was killed.
    for (let tries = 0; tries < 20 && pids.some(alive); tries += 1)
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    for (const pid of pids) assert.ok(!alive(pid), `process ${pid} still runs`);
  } finally {
    for (const pid of pids)
      try {
        process.kill(pid);
      } catch {
        // Already gone.
      }
  }
});

test("a call that finishes in time returns its output and status", () => {
  const f = fixture();
  const script = path.join(f.root, "echo.js");
  fs.writeFileSync(
    script,
    "console.log(JSON.stringify(process.argv.slice(2)));process.exit(3);\n"
  );
  const result = runCommand(process.execPath, [script, "a b", "c"], {
    timeoutMs: 30000
  });
  assert.strictEqual(result.timedOut, false);
  assert.strictEqual(result.status, 3);
  assert.deepStrictEqual(JSON.parse(result.stdout.trim()), ["a b", "c"]);
});

test("a command that exits 124 by itself is not read as a timeout, and a real timeout still is", () => {
  const f = fixture();
  const script = path.join(f.root, "exit124.js");
  fs.writeFileSync(
    script,
    'console.log(JSON.stringify({ status: 1, message: "no" }));console.error("failed");process.exit(124);\n'
  );
  const result = runCommand(process.execPath, [script], { timeoutMs: 30000 });
  assert.strictEqual(result.status, 124);
  assert.strictEqual(result.timedOut, false);
  assert.strictEqual(JSON.parse(result.stdout.trim()).message, "no");
  assert.strictEqual(result.stderr.trim(), "failed");
  const slow = path.join(f.root, "slow.js");
  fs.writeFileSync(
    slow,
    'console.error("started");setInterval(() => {}, 1000);\n'
  );
  const timed = runCommand(process.execPath, [slow], { timeoutMs: 3000 });
  assert.strictEqual(timed.timedOut, true);
  // The marker is taken off, so only what the command wrote is left.
  assert.ok(!timed.stderr.includes("supervisor"), timed.stderr);
});

#!/usr/bin/env node

// Releases the agent's files: turns the agent off, deploys its bot, planner bundle, topics and
// actions together, checks its agent user, and turns it back on.
//
//   node scripts/release-agent.js [--target-org <alias>] [--agent Portfolio_Guide_Agent]
//                                 [--source packages/portfolio-site/main/default] [--from <git ref>]
//                                 [--expect-org-id <id>] [--ignore-conflicts] [--wait <minutes>]
//                                 [--api-version 65.0]
//
//   --target-org <alias>   the org to release to. Default SF_TARGET_ORG, which a GlassOps exec step
//                          with a target sets to its own login. There is no other fallback
//   --agent <name>         the agent's API name. Default Portfolio_Guide_Agent
//   --source <folder>      the folder that holds bots, genAiPlannerBundles, genAiPlugins and
//                          genAiFunctions. Default packages/portfolio-site/main/default
//   --from <git ref>       release only when one of those four folders changed since this ref
//   --expect-org-id <id>   stop before any change unless the org has this Id. Default
//                          SF_EXPECT_ORG_ID. A 15 or an 18 character Id both work
//   --ignore-conflicts     passed on to the deploy, for a scratch org with source tracking
//   --wait <minutes>       how long the deploy may take. Default 30
//   --api-version <v>      the REST version for the activation calls. Default 65.0
//
// The agent user's username comes only from SF_AGENT_USERNAME. I never print it, write it or put
// it on a command line. The temporary project's replacement names the variable, and sf reads the
// value from the environment at deploy time.
//
// Why the agent goes off: a deploy of the bot or the planner bundle, and even a check only
// validation, fails while the agent is active, and a topic deployed on its own lands as a separate
// topic the agent never uses. So all four folders go in one deploy with the agent off.
// Activation goes through the Connect resource /connect/bot-versions/<id>/activation with
// `sf api request rest`, which is what `sf agent activate` calls underneath, so the step needs no
// agent plugin in the GlassOps image.
//
// It prints one plain line per step and exits:
//   0  released, or nothing to release
//   1  the deploy or the agent user check failed, and the agent is back in its starting state
//   2  something could not be read, or the org is not the expected one
//   3  the agent is off and could not be turned back on
//   4  the arguments are wrong

const { spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const EXIT = Object.freeze({
  OK: 0,
  FAILED: 1,
  READ_FAILED: 2,
  AGENT_OFF: 3,
  USAGE: 4
});
const FOLDERS = Object.freeze([
  "bots",
  "genAiPlannerBundles",
  "genAiPlugins",
  "genAiFunctions"
]);
const PLACEHOLDER = "SF_AGENT_USERNAME_PLACEHOLDER";
const SALESFORCE_ID = /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/;
const PLAIN = /^[A-Za-z0-9_.@:-]+$/;
const API_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;
const GIT_REF = /^[A-Za-z0-9_./~^@{}-]+$/;

class UsageError extends Error {}
class ReadError extends Error {}

/** Reads the command line and the environment. Throws UsageError on anything it does not know. */
function parseArgs(argv, env = process.env) {
  const options = {
    targetOrg: env.SF_TARGET_ORG || null,
    agent: "Portfolio_Guide_Agent",
    source: "packages/portfolio-site/main/default",
    from: null,
    expectOrgId: env.SF_EXPECT_ORG_ID || null,
    ignoreConflicts: false,
    wait: 30,
    apiVersion: "65.0"
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const value = () => {
      const next = argv[index + 1];
      if (next === undefined || next.startsWith("--"))
        throw new UsageError(`${arg} needs a value.`);
      index += 1;
      return next;
    };
    if (arg === "--target-org") options.targetOrg = value();
    else if (arg === "--agent") options.agent = value();
    else if (arg === "--source") options.source = value();
    else if (arg === "--from") options.from = value();
    else if (arg === "--expect-org-id") options.expectOrgId = value();
    else if (arg === "--ignore-conflicts") options.ignoreConflicts = true;
    else if (arg === "--wait") options.wait = minutes(arg, value());
    else if (arg === "--api-version") options.apiVersion = value();
    else throw new UsageError(`Unknown argument ${arg}.`);
  }
  if (!options.targetOrg)
    throw new UsageError("No org: pass --target-org or set SF_TARGET_ORG.");
  if (!PLAIN.test(options.targetOrg))
    throw new UsageError(
      "--target-org may hold only letters, digits and _ . @ : -"
    );
  if (!API_NAME.test(options.agent))
    throw new UsageError(
      "--agent is an API name, such as Portfolio_Guide_Agent."
    );
  if (
    options.from &&
    (!GIT_REF.test(options.from) || options.from.startsWith("-"))
  )
    throw new UsageError(
      "--from is a git ref, such as HEAD~1 or a commit SHA."
    );
  if (options.expectOrgId && !SALESFORCE_ID.test(options.expectOrgId))
    throw new UsageError("--expect-org-id is a 15 or 18 character org Id.");
  if (!/^\d{2,3}\.0$/.test(options.apiVersion))
    throw new UsageError("--api-version looks like 65.0.");
  if (!env.SF_AGENT_USERNAME)
    throw new UsageError(
      "SF_AGENT_USERNAME is not set, so the agent user cannot be restored."
    );
  options.agentUsername = env.SF_AGENT_USERNAME;
  return options;
}

function minutes(flag, text) {
  const number = Number(text);
  if (!Number.isInteger(number) || number < 1)
    throw new UsageError(`${flag} needs a whole number of minutes.`);
  return number;
}

/** Runs sf with plain arguments. Returns { status, stdout, stderr }. */
function runSf(args, { cwd } = {}) {
  const windows = process.platform === "win32";
  // On Windows sf is a .cmd file, which Node runs only through a shell. No argument here holds a
  // double quote, so wrapping one that has a space, a backslash or a brace in double quotes is
  // enough for cmd. CI runs on Linux, with no shell.
  const quoted = args.map((arg) => {
    return /^[A-Za-z0-9_./@:=-]+$/.test(arg) ? arg : `"${arg}"`;
  });
  const result = spawnSync(
    windows ? `sf ${quoted.join(" ")}` : "sf",
    windows ? [] : args,
    { encoding: "utf8", shell: windows, cwd, maxBuffer: 20 * 1024 * 1024 }
  );
  return {
    status: result.status,
    stdout: result.stdout || "",
    stderr: result.stderr || ""
  };
}

/** Runs git with no shell. Returns { status }. */
function runGit(args) {
  const result = spawnSync("git", args, { encoding: "utf8" });
  return { status: result.status, stderr: result.stderr || "" };
}

/**
 * The JSON value in a command's output. sf can print a notice before it, so this reads from the
 * first "{" or "[" to the matching last "}" or "]".
 */
function jsonFrom(text, what) {
  const starts = [text.indexOf("{"), text.indexOf("[")].filter((i) => i >= 0);
  if (!starts.length) throw new ReadError(`${what} printed no JSON.`);
  const start = Math.min(...starts);
  const end = text.lastIndexOf(text[start] === "{" ? "}" : "]");
  if (end < start) throw new ReadError(`${what} printed no JSON.`);
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new ReadError(`${what} printed JSON that does not parse.`);
  }
}

function query(run, targetOrg, soql, what) {
  const result = run([
    "data",
    "query",
    "--query",
    soql,
    "--target-org",
    targetOrg,
    "--json"
  ]);
  const body = jsonFrom(result.stdout, what);
  if (body.status !== 0 || !body.result)
    throw new ReadError(`${what} failed: ${body.message || "no result"}`);
  return body.result.records || [];
}

/** True when two org Ids name the same org. An 18 character Id is a 15 character one plus a suffix. */
function sameOrgId(a, b) {
  return String(a).slice(0, 15) === String(b).slice(0, 15);
}

function orgId(run, options) {
  const body = jsonFrom(
    run(["org", "display", "--target-org", options.targetOrg, "--json"]).stdout,
    "The org lookup"
  );
  const id = body.result && body.result.id;
  if (body.status !== 0 || !id || !SALESFORCE_ID.test(id))
    throw new ReadError(`The org lookup failed: ${body.message || "no Id"}`);
  return id;
}

/** Whether any of the four agent folders changed between a ref and HEAD. */
function agentChanged(git, options) {
  const paths = FOLDERS.map((folder) =>
    path.posix.join(options.source.replace(/\\/g, "/"), folder)
  );
  const result = git(["diff", "--quiet", options.from, "HEAD", "--", ...paths]);
  if (result.status === 0) return false;
  if (result.status === 1) return true;
  throw new ReadError(`git diff from ${options.from} failed.`);
}

/** The agent's definition and versions. */
function agentState(run, options) {
  const records = query(
    run,
    options.targetOrg,
    `SELECT Id, BotUserId, (SELECT Id, VersionNumber, Status FROM BotVersions ORDER BY VersionNumber) FROM BotDefinition WHERE DeveloperName = '${options.agent}'`,
    "The agent lookup"
  );
  const bot = records[0];
  if (!bot) throw new ReadError(`No agent named ${options.agent} in the org.`);
  const versions = (bot.BotVersions && bot.BotVersions.records) || [];
  if (!versions.length)
    throw new ReadError(`The agent ${options.agent} has no versions.`);
  const active = versions.find((v) => v.Status === "Active") || null;
  return { botUserSet: Boolean(bot.BotUserId), versions, active };
}

/** POSTs to the Connect activation resource. Returns true when the answer says success. */
function setStatus(run, options, workDir, versionId, status) {
  const bodyFile = path.join(workDir, `${status.toLowerCase()}.json`);
  fs.writeFileSync(bodyFile, JSON.stringify({ status }));
  const result = run([
    "api",
    "request",
    "rest",
    `/services/data/v${options.apiVersion}/connect/bot-versions/${versionId}/activation`,
    "--method",
    "POST",
    "--body",
    `@${bodyFile}`,
    "--target-org",
    options.targetOrg
  ]);
  const body = jsonFrom(result.stdout, `The ${status.toLowerCase()} call`);
  const answer = Array.isArray(body) ? body[0] || {} : body;
  if (answer.success === true) return { ok: true };
  const reason =
    (answer.messages && answer.messages.join(" ")) ||
    answer.message ||
    answer.errorCode ||
    "no success in the answer";
  return { ok: false, reason };
}

/**
 * Copies the four folders into a new temporary project whose bot names the agent user through a
 * placeholder, and whose sfdx-project.json replaces it from SF_AGENT_USERNAME at deploy time.
 */
function buildProject(options, tmpRoot) {
  const dir = fs.mkdtempSync(path.join(tmpRoot, "release-agent-"));
  const dest = path.join(dir, "force-app", "main", "default");
  for (const folder of FOLDERS) {
    const from = path.join(options.source, folder);
    if (!fs.existsSync(from)) {
      if (folder === "bots") {
        fs.rmSync(dir, { recursive: true, force: true });
        throw new ReadError(`${from} does not exist.`);
      }
      continue;
    }
    fs.cpSync(from, path.join(dest, folder), { recursive: true });
  }
  const botFile = path.join(
    dest,
    "bots",
    options.agent,
    `${options.agent}.bot-meta.xml`
  );
  if (!fs.existsSync(botFile)) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw new ReadError(
      `No bot file for ${options.agent} under ${options.source}.`
    );
  }
  let bot = fs.readFileSync(botFile, "utf8");
  if (/<botUser>[^<]*<\/botUser>/.test(bot)) {
    bot = bot.replace(
      /<botUser>[^<]*<\/botUser>/,
      `<botUser>${PLACEHOLDER}</botUser>`
    );
  } else if (/(\s*)<botSource>[^<]*<\/botSource>/.test(bot)) {
    bot = bot.replace(
      /(\s*)(<botSource>[^<]*<\/botSource>)/,
      `$1$2$1<botUser>${PLACEHOLDER}</botUser>`
    );
  } else {
    fs.rmSync(dir, { recursive: true, force: true });
    throw new ReadError(
      "The bot file has no botSource to place the agent user after."
    );
  }
  fs.writeFileSync(botFile, bot);
  const project = {
    packageDirectories: [{ path: "force-app", default: true }],
    namespace: "",
    sourceApiVersion: options.apiVersion,
    replacements: [
      {
        glob: "force-app/main/default/bots/**/*.bot-meta.xml",
        stringToReplace: PLACEHOLDER,
        replaceWithEnv: "SF_AGENT_USERNAME"
      }
    ]
  };
  fs.writeFileSync(
    path.join(dir, "sfdx-project.json"),
    `${JSON.stringify(project, null, 2)}\n`
  );
  return dir;
}

/** Deploys the temporary project. Returns { ok, line }. */
function deploy(run, options, dir) {
  const args = [
    "project",
    "deploy",
    "start",
    "--source-dir",
    "force-app",
    "--target-org",
    options.targetOrg,
    "--wait",
    String(options.wait),
    "--json"
  ];
  if (options.ignoreConflicts) args.push("--ignore-conflicts");
  // sf exits 1 on success under Git Bash, so only the JSON body counts.
  const body = jsonFrom(run(args, { cwd: dir }).stdout, "The deploy");
  const result = body.result || {};
  const failures = []
    .concat((result.details && result.details.componentFailures) || [])
    .map((f) => `${f.componentType} ${f.fullName}: ${f.problem}`);
  const ok = result.status === "Succeeded" && result.checkOnly === false;
  // A failed deploy rolls back, so its count of deployed components would mislead. I print the
  // error count for a failure instead.
  const count = ok
    ? `${result.numberComponentsDeployed ?? 0} components`
    : `${result.numberComponentErrors ?? failures.length} component errors`;
  const line = `Deploy ${result.id || "with no id"}: status ${result.status || "unknown"}, checkOnly ${result.checkOnly}, ${count}${failures.length ? `. ${failures.join("; ")}` : ""}${!result.status && body.message ? `. ${body.message}` : ""}`;
  return { ok, line };
}

function seconds(ms) {
  return (ms / 1000).toFixed(1);
}

/** Releases the agent. Returns an exit code. The runners, the clock and the temp folder can be swapped in tests. */
function release(options, deps = {}) {
  const run = deps.run || runSf;
  const git = deps.git || runGit;
  const now = deps.now || Date.now;
  const tmpRoot = deps.tmpRoot || os.tmpdir();
  const rawLog = deps.log || console.log;
  // The username must never reach the output, even inside an error from the org.
  const hidden = options.agentUsername;
  const log = (line) =>
    rawLog(
      hidden ? String(line).split(hidden).join("<agent user>") : String(line)
    );

  if (options.expectOrgId) {
    const id = orgId(run, options);
    if (!sameOrgId(id, options.expectOrgId))
      throw new ReadError(
        `Wrong org: ${options.targetOrg} is ${id}, not ${options.expectOrgId}. Nothing changed.`
      );
    log(`Org ${options.targetOrg} is ${id}, as expected`);
  }
  if (options.from) {
    if (!agentChanged(git, options)) {
      log(`No agent change since ${options.from}, nothing to release`);
      return EXIT.OK;
    }
    log(`The agent files changed since ${options.from}`);
  }

  const start = agentState(run, options);
  const wasActive = Boolean(start.active);
  log(
    `Agent ${options.agent}: ${wasActive ? `version ${start.active.VersionNumber} active` : "inactive"}, agent user ${start.botUserSet ? "set" : "not set"}`
  );
  const dir = buildProject(options, tmpRoot);
  log("Built the release project from the four agent folders");

  let outcome = EXIT.OK;
  let offAt = null;
  let pending = null;
  try {
    if (wasActive) {
      offAt = now();
      const off = setStatus(run, options, dir, start.active.Id, "Inactive");
      if (!off.ok) {
        offAt = null;
        log(`Deactivate failed: ${off.reason}. Nothing was deployed.`);
        outcome = EXIT.FAILED;
      } else {
        log(`Deactivated version ${start.active.VersionNumber}`);
      }
    }
    if (outcome === EXIT.OK) {
      const result = deploy(run, options, dir);
      log(result.line);
      if (!result.ok) {
        outcome = EXIT.FAILED;
      } else {
        const after = agentState(run, options);
        if (after.botUserSet) {
          log("Agent user check: set");
        } else {
          log("Agent user check: not set after the deploy");
          outcome = EXIT.FAILED;
        }
      }
    }
  } catch (error) {
    // Keep going to the finally steps, then report the error.
    pending = error;
  } finally {
    if (wasActive) {
      outcome = reactivate(run, options, dir, start, log, outcome);
      if (offAt !== null) log(`Agent off for ${seconds(now() - offAt)} s`);
    } else {
      log("The agent was inactive at the start, so I left it inactive");
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
  if (outcome === EXIT.AGENT_OFF) return outcome;
  if (pending) throw pending;
  if (outcome === EXIT.OK) log(`Released ${options.agent}`);
  return outcome;
}

/** Turns the agent back on and confirms a version reads Active. Returns the exit code to keep. */
function reactivate(run, options, dir, start, log, outcome) {
  const off = (reason) => {
    log(
      `THE AGENT IS OFF. ${reason} Turn it on by hand: version ${start.active.VersionNumber} of ${options.agent}.`
    );
    return EXIT.AGENT_OFF;
  };
  let state;
  try {
    state = agentState(run, options);
  } catch (error) {
    return off(
      `I could not read its state after the release: ${error.message}`
    );
  }
  if (!state.active) {
    // The deploy can replace the version records, so I pick the version by its number.
    const version =
      state.versions.find(
        (v) => v.VersionNumber === start.active.VersionNumber
      ) || state.versions[state.versions.length - 1];
    let on;
    try {
      on = setStatus(run, options, dir, version.Id, "Active");
    } catch (error) {
      return off(`The activate call failed: ${error.message}`);
    }
    if (!on.ok) return off(`Activate failed: ${on.reason}.`);
    try {
      state = agentState(run, options);
    } catch (error) {
      return off(`I could not confirm it after activating: ${error.message}`);
    }
    if (!state.active)
      return off("Activate answered success, but no version reads Active.");
    log(`Activated version ${state.active.VersionNumber}, and it reads Active`);
  } else {
    log(`Version ${state.active.VersionNumber} still reads Active`);
  }
  return outcome;
}

function main(argv = process.argv.slice(2), deps = {}) {
  const env = deps.env || process.env;
  const rawLog = deps.log || console.log;
  const hidden = env.SF_AGENT_USERNAME;
  const log = (line) =>
    rawLog(
      hidden ? String(line).split(hidden).join("<agent user>") : String(line)
    );
  try {
    return release(parseArgs(argv, env), { ...deps, log });
  } catch (error) {
    if (error instanceof UsageError) {
      log(`release-agent: ${error.message}`);
      return EXIT.USAGE;
    }
    if (error instanceof ReadError) {
      log(`release-agent: ${error.message}`);
      return EXIT.READ_FAILED;
    }
    throw error;
  }
}

if (require.main === module) process.exit(main());

module.exports = {
  EXIT,
  FOLDERS,
  parseArgs,
  jsonFrom,
  sameOrgId,
  release,
  main
};

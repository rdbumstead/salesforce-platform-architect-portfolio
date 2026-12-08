#!/usr/bin/env node

// Releases the agent's files: turns the agent off, deploys its bot, planner bundle, topics and
// actions together, checks its agent user, and turns it back on.
//
//   node scripts/release-agent.js [--target-org <alias>] [--agent Portfolio_Guide_Agent]
//                                 [--source packages/portfolio-site/main/default] [--from <git ref>]
//                                 [--expect-org-id <id>] [--ignore-conflicts] [--wait <minutes>]
//                                 [--api-version 65.0] [--without-agent-user]
//
//   --target-org <alias>    the org to release to. Default SF_TARGET_ORG, which a GlassOps exec step
//                           with a target sets to its own login. There is no other fallback
//   --agent <name>          the agent's API name. Default Portfolio_Guide_Agent
//   --source <folder>       the folder that holds bots, genAiPlannerBundles, genAiPlugins and
//                           genAiFunctions. Default packages/portfolio-site/main/default
//   --from <git ref>        release only when one of those four folders differs between this ref
//                           and the working tree, untracked files included
//   --expect-org-id <id>    stop before any change unless the org has this Id. Default
//                           SF_EXPECT_ORG_ID. A 15 or an 18 character Id both work
//   --ignore-conflicts      passed on to the deploy, for a scratch org with source tracking
//   --wait <minutes>        how long the deploy may take. Default 30
//   --api-version <v>       the REST version for the activation calls. Default 65.0
//   --without-agent-user    for a fresh org with no agent user, such as a pull request scratch org.
//                           SF_AGENT_USERNAME is not needed and is ignored, the bot gets no user,
//                           the user check is skipped and the agent is left inactive. It refuses to
//                           run when the agent exists and is active, because the deploy would leave
//                           an active agent with no user
//
// The agent user's username comes only from SF_AGENT_USERNAME. I never print it, write it or put
// it on a command line. The temporary project's replacement names the variable, and sf reads the
// value from its environment at deploy time. Every printed line has the username masked, in plain,
// HTML escaped and URL encoded forms.
//
// Why the agent goes off: a deploy of the bot or the planner bundle, and even a check only
// validation, fails while the agent is active, and a topic deployed on its own lands as a separate
// topic the agent never uses. So all four folders go in one deploy with the agent off.
// Activation goes through the Connect resource /connect/bot-versions/<id>/activation with
// `sf api request rest`, which is what `sf agent activate` calls underneath, so the step needs no
// agent plugin in the GlassOps image. An agent that does not exist yet is deployed and left
// inactive.
//
// Every sf call has a time limit: the deploy gets its --wait minutes plus DEPLOY_MARGIN_MS, every
// other call SF_CALL_TIMEOUT_MS. A call that runs out of time fails its step, and the agent is
// still turned back on. What I cannot do: if the job running this script is killed, nothing more
// runs, and the agent may be left off. A deploy that ran out of time on my side may also still be
// running in the org.
//
// With --from and no change, it prints that there is nothing to release and makes no call that
// changes the org. With --expect-org-id as well, it still reads the org Id first.
//
// It prints one plain line per step and exits:
//   0  released, or nothing to release
//   1  the deactivate, the deploy or the agent user check failed, and the agent is back in its
//      starting state
//   2  something could not be read or built, or the org is not the expected one. Nothing changed,
//      or the agent is back in its starting state
//   3  the agent is off and could not be turned back on
//   4  the arguments are wrong, or --without-agent-user met an active agent

const { spawnSync } = require("child_process");
const realFs = require("fs");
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
const SF_CALL_TIMEOUT_MS = 2 * 60 * 1000;
const DEPLOY_MARGIN_MS = 3 * 60 * 1000;
const SALESFORCE_ID = /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/;
const PLAIN = /^[A-Za-z0-9_.@:][A-Za-z0-9_.@:-]*$/;
const API_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;
const GIT_REF = /^[A-Za-z0-9_./~^@{}][A-Za-z0-9_./~^@{}-]*$/;
/** True when a value holds white space or a control character anywhere. */
function hasSpaceOrControl(text) {
  return [...text].some((char) => {
    const code = char.codePointAt(0);
    return code < 32 || code === 127 || /\s/.test(char);
  });
}

class UsageError extends Error {}
class ReadError extends Error {}
class TimeoutError extends ReadError {}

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
    apiVersion: "65.0",
    withoutAgentUser: false,
    agentUsername: null
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const value = () => {
      const next = argv[index + 1];
      // A value that starts with a dash could be read as a flag by sf or git.
      if (next === undefined || next.startsWith("-"))
        throw new UsageError(
          `${arg} needs a value that does not start with -.`
        );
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
    else if (arg === "--without-agent-user") options.withoutAgentUser = true;
    else throw new UsageError(`Unknown argument ${arg}.`);
  }
  if (!options.targetOrg)
    throw new UsageError("No org: pass --target-org or set SF_TARGET_ORG.");
  if (!PLAIN.test(options.targetOrg))
    throw new UsageError(
      "The org may hold only letters, digits and _ . @ : - and may not start with -."
    );
  if (!API_NAME.test(options.agent))
    throw new UsageError(
      "--agent is an API name, such as Portfolio_Guide_Agent."
    );
  if (options.source.startsWith("-") || options.source.includes("\0"))
    throw new UsageError(
      "--source is a folder path that does not start with -."
    );
  if (options.from && !GIT_REF.test(options.from))
    throw new UsageError(
      "--from is a git ref, such as HEAD~1 or a commit SHA."
    );
  if (options.expectOrgId && !SALESFORCE_ID.test(options.expectOrgId))
    throw new UsageError("--expect-org-id is a 15 or 18 character org Id.");
  if (!/^\d{2,3}\.0$/.test(options.apiVersion))
    throw new UsageError("--api-version looks like 65.0.");
  if (!options.withoutAgentUser) {
    const username = String(env.SF_AGENT_USERNAME || "").trim();
    if (!username)
      throw new UsageError(
        "SF_AGENT_USERNAME is not set, so the agent user cannot be restored."
      );
    if (hasSpaceOrControl(username))
      throw new UsageError(
        "SF_AGENT_USERNAME holds white space or a control character."
      );
    options.agentUsername = username;
  }
  return options;
}

function minutes(flag, text) {
  const number = Number(text);
  if (!Number.isInteger(number) || number < 1)
    throw new UsageError(`${flag} needs a whole number of minutes.`);
  return number;
}

/**
 * A function that masks a username in a line: plain, HTML escaped (decimal, hex and named
 * entities) and URL encoded, in any mix and in any case.
 */
function maskerFor(username) {
  if (!username) return (line) => String(line);
  const named = {
    "&": "amp",
    "<": "lt",
    ">": "gt",
    '"': "quot",
    "'": "apos",
    "+": "plus",
    "@": "commat",
    ".": "period",
    "-": "hyphen",
    _: "lowbar",
    "!": "excl",
    "#": "num",
    $: "dollar",
    "%": "percnt"
  };
  const parts = [...username].map((char) => {
    const code = char.codePointAt(0);
    const alternatives = [
      char.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
      `&#0*${code};`,
      `&#x0*${code.toString(16)};`,
      ...(Buffer.from(char, "utf8").length === 1
        ? [`%${code.toString(16).padStart(2, "0")}`]
        : [
            [...Buffer.from(char, "utf8")]
              .map((b) => `%${b.toString(16).padStart(2, "0")}`)
              .join("")
          ])
    ];
    if (named[char]) alternatives.push(`&${named[char]};`);
    return `(?:${alternatives.join("|")})`;
  });
  const pattern = new RegExp(parts.join(""), "gi");
  return (line) => String(line).replace(pattern, "<agent user>");
}

/** Runs sf with plain arguments. Returns { status, stdout, stderr, timedOut }. */
function runSf(args, { cwd, timeoutMs = SF_CALL_TIMEOUT_MS, env } = {}) {
  const windows = process.platform === "win32";
  // On Windows sf is a .cmd file, which Node runs only through a shell. No argument here holds a
  // double quote or a percent sign (release refuses a path with one), so wrapping an argument
  // that has a space, a backslash or a brace in double quotes is enough for cmd. CI runs on
  // Linux, with no shell.
  const quoted = args.map((arg) => {
    return /^[A-Za-z0-9_./@:=-]+$/.test(arg) ? arg : `"${arg}"`;
  });
  const result = spawnSync(
    windows ? `sf ${quoted.join(" ")}` : "sf",
    windows ? [] : args,
    {
      encoding: "utf8",
      shell: windows,
      cwd,
      timeout: timeoutMs,
      env: env ? { ...process.env, ...env } : process.env,
      maxBuffer: 20 * 1024 * 1024
    }
  );
  return {
    status: result.status,
    stdout: result.stdout || "",
    stderr: result.stderr || "",
    timedOut: Boolean(result.error && result.error.code === "ETIMEDOUT")
  };
}

/** Runs git with no shell. Returns { status, stdout }. */
function runGit(args) {
  const result = spawnSync("git", args, {
    encoding: "utf8",
    timeout: SF_CALL_TIMEOUT_MS
  });
  return {
    status: result.error ? null : result.status,
    stdout: result.stdout || ""
  };
}

/** Runs one sf call and throws TimeoutError when it ran out of time. */
function call(run, args, what, options = {}) {
  const timeoutMs = options.timeoutMs || SF_CALL_TIMEOUT_MS;
  const result = run(args, { ...options, timeoutMs });
  if (result.timedOut)
    throw new TimeoutError(
      `${what} ran out of time after ${Math.round(timeoutMs / 1000)} s.`
    );
  return result;
}

/** The top level JSON objects and arrays in a text, in order, as strings. Strings inside are respected. */
function topLevelJson(text) {
  const found = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (depth === 0) {
      if (char === "{" || char === "[") {
        depth = 1;
        start = index;
        inString = false;
      }
      continue;
    }
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{" || char === "[") depth += 1;
    else if (char === "}" || char === "]") {
      depth -= 1;
      if (depth === 0) found.push(text.slice(start, index + 1));
    }
  }
  return found;
}

/**
 * The JSON value in a command's output. It tries the whole output first, then the last top level
 * JSON object or array that parses, so a notice before it, even one in brackets, does no harm.
 */
function jsonFrom(text, what) {
  const whole = String(text || "").trim();
  if (!whole) throw new ReadError(`${what} printed no JSON.`);
  try {
    return JSON.parse(whole);
  } catch {
    // Not one JSON value, so look inside.
  }
  const candidates = topLevelJson(whole);
  for (let index = candidates.length - 1; index >= 0; index -= 1) {
    try {
      return JSON.parse(candidates[index]);
    } catch {
      // Try the one before.
    }
  }
  throw new ReadError(`${what} printed no JSON that parses.`);
}

function query(run, targetOrg, soql, what) {
  const result = call(
    run,
    ["data", "query", "--query", soql, "--target-org", targetOrg, "--json"],
    what
  );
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
  const result = call(
    run,
    ["org", "display", "--target-org", options.targetOrg, "--json"],
    "The org lookup"
  );
  const body = jsonFrom(result.stdout, "The org lookup");
  const id = body.result && body.result.id;
  if (body.status !== 0 || !id || !SALESFORCE_ID.test(id))
    throw new ReadError(`The org lookup failed: ${body.message || "no Id"}`);
  return id;
}

/**
 * Whether any of the four agent folders differs between a ref and the working tree, which is
 * what gets copied. Untracked files under them count as a change.
 */
function agentChanged(git, options) {
  const paths = FOLDERS.map((folder) =>
    path.posix.join(options.source.replace(/\\/g, "/"), folder)
  );
  const diff = git([
    "diff",
    "--quiet",
    "--end-of-options",
    options.from,
    "--",
    ...paths
  ]);
  if (diff.status === 1) return true;
  if (diff.status !== 0)
    throw new ReadError(`git diff from ${options.from} failed.`);
  const status = git([
    "status",
    "--porcelain",
    "--untracked-files=all",
    "--",
    ...paths
  ]);
  if (status.status !== 0) throw new ReadError("git status failed.");
  return status.stdout.trim().length > 0;
}

/** The agent's definition and versions, or null when the org has no agent of that name. */
function agentState(run, options) {
  const records = query(
    run,
    options.targetOrg,
    `SELECT Id, BotUserId, (SELECT Id, VersionNumber, Status FROM BotVersions ORDER BY VersionNumber) FROM BotDefinition WHERE DeveloperName = '${options.agent}'`,
    "The agent lookup"
  );
  const bot = records[0];
  if (!bot) return null;
  const versions = (bot.BotVersions && bot.BotVersions.records) || [];
  if (!versions.length)
    throw new ReadError(`The agent ${options.agent} has no versions.`);
  for (const version of versions) {
    const status = String(version.Status || "").toLowerCase();
    if (status !== "active" && status !== "inactive")
      throw new ReadError(
        `Version ${version.VersionNumber} of ${options.agent} has the status "${version.Status}", which I do not know.`
      );
    if (!SALESFORCE_ID.test(String(version.Id)))
      throw new ReadError(
        `Version ${version.VersionNumber} of ${options.agent} has no valid Id.`
      );
  }
  const active =
    versions.find((v) => String(v.Status).toLowerCase() === "active") || null;
  return { botUserSet: Boolean(bot.BotUserId), versions, active };
}

/** POSTs to the Connect activation resource. Returns { ok, reason }. */
function setStatus(run, options, fs, workDir, versionId, status) {
  const bodyFile = path.join(workDir, `${status.toLowerCase()}.json`);
  fs.writeFileSync(bodyFile, JSON.stringify({ status }));
  const what = `The ${status === "Active" ? "activate" : "deactivate"} call`;
  const result = call(
    run,
    [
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
    ],
    what
  );
  const body = jsonFrom(result.stdout, what);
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
 * Copies the four folders into a new temporary project. With an agent user, the bot names it
 * through a placeholder that sfdx-project.json replaces from SF_AGENT_USERNAME at deploy time.
 * On any failure it removes what it made and throws ReadError.
 */
function buildProject(options, fs, tmpRoot) {
  let dir = null;
  try {
    dir = fs.mkdtempSync(path.join(tmpRoot, "release-agent-"));
    const dest = path.join(dir, "force-app", "main", "default");
    for (const folder of FOLDERS) {
      const from = path.join(options.source, folder);
      if (!fs.existsSync(from)) {
        if (folder === "bots") throw new ReadError(`${from} does not exist.`);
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
    if (!fs.existsSync(botFile))
      throw new ReadError(
        `No bot file for ${options.agent} under ${options.source}.`
      );
    const project = {
      packageDirectories: [{ path: "force-app", default: true }],
      namespace: "",
      sourceApiVersion: options.apiVersion
    };
    if (!options.withoutAgentUser) {
      let bot = fs.readFileSync(botFile, "utf8");
      if (/<botUser>[^<]*<\/botUser>/.test(bot)) {
        bot = bot.replace(
          /<botUser>[^<]*<\/botUser>/,
          `<botUser>${PLACEHOLDER}</botUser>`
        );
      } else if (/<botSource>[^<]*<\/botSource>/.test(bot)) {
        bot = bot.replace(
          /(\s*)(<botSource>[^<]*<\/botSource>)/,
          `$1$2$1<botUser>${PLACEHOLDER}</botUser>`
        );
      } else {
        throw new ReadError(
          "The bot file has no botSource to place the agent user after."
        );
      }
      fs.writeFileSync(botFile, bot);
      project.replacements = [
        {
          glob: "force-app/main/default/bots/**/*.bot-meta.xml",
          stringToReplace: PLACEHOLDER,
          replaceWithEnv: "SF_AGENT_USERNAME"
        }
      ];
    }
    fs.writeFileSync(
      path.join(dir, "sfdx-project.json"),
      `${JSON.stringify(project, null, 2)}\n`
    );
    return dir;
  } catch (error) {
    if (dir) removeQuietly(fs, dir, () => {});
    if (error instanceof ReadError) throw error;
    throw new ReadError(
      `Could not build the release project: ${error.message}`
    );
  }
}

/** Removes a folder and never throws. Says so when the folder stays behind. */
function removeQuietly(fs, dir, log) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch (error) {
    log(
      `Could not remove the release project, left behind at ${dir}: ${error.message}`
    );
  }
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
  const env = options.agentUsername
    ? { SF_AGENT_USERNAME: options.agentUsername }
    : undefined;
  // sf exits 1 on success under Git Bash, so only the JSON body counts.
  const result = call(run, args, "The deploy", {
    cwd: dir,
    env,
    timeoutMs: options.wait * 60 * 1000 + DEPLOY_MARGIN_MS
  });
  const body = jsonFrom(result.stdout, "The deploy");
  const deployed = body.result || {};
  const failures = []
    .concat((deployed.details && deployed.details.componentFailures) || [])
    .map((f) => `${f.componentType} ${f.fullName}: ${f.problem}`);
  const ok = deployed.status === "Succeeded" && deployed.checkOnly === false;
  // A failed deploy rolls back, so its count of deployed components would mislead. I print the
  // error count for a failure instead.
  const count = ok
    ? `${deployed.numberComponentsDeployed ?? 0} components`
    : `${deployed.numberComponentErrors ?? failures.length} component errors`;
  const line = `Deploy ${deployed.id || "with no id"}: status ${deployed.status || "unknown"}, checkOnly ${deployed.checkOnly}, ${count}${failures.length ? `. ${failures.join("; ")}` : ""}${!deployed.status && body.message ? `. ${body.message}` : ""}`;
  return { ok, line };
}

function seconds(ms) {
  return (ms / 1000).toFixed(1);
}

/** Releases the agent. Returns an exit code. The runners, the files, the clock and the temp folder can be swapped in tests. */
function release(options, deps = {}) {
  const run = deps.run || runSf;
  const git = deps.git || runGit;
  const fs = deps.fs || realFs;
  const now = deps.now || Date.now;
  const platform = deps.platform || process.platform;
  const tmpRoot = deps.tmpRoot || os.tmpdir();
  // The username must never reach the output, even inside an error from the org.
  const mask = maskerFor(options.agentUsername);
  const rawLog = deps.log || console.log;
  const log = (line) => rawLog(mask(line));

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
  const wasActive = Boolean(start && start.active);
  if (!start) {
    log(
      `Agent ${options.agent} does not exist yet, so I deploy it and leave it inactive`
    );
  } else {
    log(
      `Agent ${options.agent}: ${wasActive ? `version ${start.active.VersionNumber} active` : "inactive"}, agent user ${start.botUserSet ? "set" : "not set"}`
    );
  }
  if (options.withoutAgentUser && wasActive)
    throw new UsageError(
      `--without-agent-user would leave the active agent ${options.agent} with no user, so I changed nothing.`
    );

  const dir = buildProject(options, fs, tmpRoot);
  // On Windows the sf call goes through cmd, which expands %NAME% even inside double quotes, so a
  // body file path with a percent sign would change on the way. I refuse before any change.
  if (platform === "win32" && dir.includes("%")) {
    removeQuietly(fs, dir, log);
    throw new ReadError(
      `The temporary folder ${dir} holds a percent sign, which cmd would expand. Nothing changed.`
    );
  }
  log(
    `Built the release project from the four agent folders${options.withoutAgentUser ? ", with no agent user" : ""}`
  );

  let outcome = EXIT.OK;
  let pending = null;
  const off = { at: null, deactivated: false, deployed: false };
  try {
    if (wasActive) {
      off.at = now();
      let answer;
      try {
        answer = setStatus(run, options, fs, dir, start.active.Id, "Inactive");
      } catch (error) {
        answer = { ok: false, reason: error.message };
      }
      if (!answer.ok) {
        log(`Deactivate failed: ${answer.reason} Nothing was deployed.`);
        outcome = EXIT.FAILED;
      } else {
        off.deactivated = true;
        log(`Deactivated version ${start.active.VersionNumber}`);
      }
    }
    if (outcome === EXIT.OK) {
      let result;
      try {
        off.deployed = true;
        result = deploy(run, options, dir);
      } catch (error) {
        if (!(error instanceof TimeoutError)) throw error;
        result = { ok: false, line: `Deploy failed: ${error.message}` };
      }
      log(result.line);
      if (!result.ok) {
        outcome = EXIT.FAILED;
      } else if (options.withoutAgentUser) {
        log("Agent user check skipped, as asked");
      } else {
        const after = agentState(run, options);
        if (after && after.botUserSet) {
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
      const back = reactivate(run, options, fs, dir, start, log);
      if (back.wasOff) off.deactivated = true;
      if (back.code === EXIT.AGENT_OFF) outcome = EXIT.AGENT_OFF;
      // Only when the agent really went off, or the deploy ran over it.
      if (off.at !== null && (off.deactivated || off.deployed))
        log(`Agent off for ${seconds(now() - off.at)} s`);
    } else {
      log(
        `The agent was ${start ? "inactive at the start" : "new"}, so I left it inactive`
      );
    }
    removeQuietly(fs, dir, log);
  }
  if (outcome === EXIT.AGENT_OFF) {
    if (pending) log(`release-agent: ${pending.message}`);
    return outcome;
  }
  if (pending) throw pending;
  if (outcome === EXIT.OK) log(`Released ${options.agent}`);
  return outcome;
}

/**
 * Turns the agent back on and confirms a version reads Active. Never throws. Returns the exit
 * code (AGENT_OFF or OK) and whether the agent was found off.
 */
function reactivate(run, options, fs, dir, start, log) {
  const off = (reason) => {
    log(
      `THE AGENT IS OFF. ${reason} Turn it on by hand: version ${start.active.VersionNumber} of ${options.agent}.`
    );
    return { code: EXIT.AGENT_OFF, wasOff: true };
  };
  let state;
  try {
    state = agentState(run, options);
  } catch (error) {
    return off(
      `I could not read its state after the release: ${error.message}`
    );
  }
  if (!state) return off("The agent can no longer be found.");
  if (state.active) {
    log(`Version ${state.active.VersionNumber} still reads Active`);
    return { code: EXIT.OK, wasOff: false };
  }
  // The deploy can replace the version records, so I pick the version by its number.
  const version =
    state.versions.find(
      (v) => v.VersionNumber === start.active.VersionNumber
    ) || state.versions[state.versions.length - 1];
  let answer;
  try {
    answer = setStatus(run, options, fs, dir, version.Id, "Active");
  } catch (error) {
    return off(`The activate call failed: ${error.message}`);
  }
  if (!answer.ok) return off(`Activate failed: ${answer.reason}.`);
  try {
    state = agentState(run, options);
  } catch (error) {
    return off(`I could not confirm it after activating: ${error.message}`);
  }
  if (!state || !state.active)
    return off("Activate answered success, but no version reads Active.");
  log(`Activated version ${state.active.VersionNumber}, and it reads Active`);
  return { code: EXIT.OK, wasOff: true };
}

/** Never throws: every error is printed masked and turned into an exit code. */
function main(argv = process.argv.slice(2), deps = {}) {
  const env = deps.env || process.env;
  const rawLog = deps.log || console.log;
  const releaseFn = deps.release || release;
  // A second mask here covers errors that never went through release's own printing.
  const mask = maskerFor(String(env.SF_AGENT_USERNAME || "").trim());
  const log = (line) => rawLog(mask(line));
  try {
    return releaseFn(parseArgs(argv, env), { ...deps, log: rawLog });
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    log(`release-agent: ${message}`);
    if (error instanceof UsageError) return EXIT.USAGE;
    return EXIT.READ_FAILED;
  }
}

if (require.main === module) process.exit(main());

module.exports = {
  EXIT,
  FOLDERS,
  SF_CALL_TIMEOUT_MS,
  DEPLOY_MARGIN_MS,
  parseArgs,
  jsonFrom,
  maskerFor,
  sameOrgId,
  release,
  main
};

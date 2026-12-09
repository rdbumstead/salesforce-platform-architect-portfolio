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
//                           and the working tree, untracked files included. A ref with ".." is
//                           refused, because it names a range
//   --expect-org-id <id>    stop before any change unless the org has this Id. Default
//                           SF_EXPECT_ORG_ID. A 15 or an 18 character Id both work
//   --ignore-conflicts      passed on to the deploy, for a scratch org with source tracking
//   --wait <minutes>        how long the deploy may take, a whole number from 1 to
//                           MAX_WAIT_MINUTES (120). Default 30
//   --api-version <v>       the REST version for the activation calls. Default 65.0
//   --without-agent-user    for a fresh org with no agent user, such as a pull request scratch org.
//                           SF_AGENT_USERNAME is not needed, the bot gets no user, the user check
//                           is skipped and the agent is left inactive. When SF_AGENT_USERNAME is
//                           set all the same, I still mask it in every line I print. It refuses to
//                           run when the agent exists and is active, because the deploy would leave
//                           an active agent with no user
//
// The agent user's username comes only from SF_AGENT_USERNAME. I never print it, write it or put
// it on a command line. The temporary project's replacement names the variable, and sf reads the
// value from its environment at deploy time. Every printed line has the username masked, in every
// mode: plain, HTML escaped, URL encoded, escaped twice, with its plus signs read as spaces or as
// %20, and split over a line break anywhere, even inside an escape. A username with white space or
// any invisible or format character in it is refused.
//
// Why the agent goes off: a deploy of the bot or the planner bundle, and even a check only
// validation, fails while the agent is active, and a topic deployed on its own lands as a separate
// topic the agent never uses. So all four folders go in one deploy with the agent off.
// Activation goes through the Connect resource /connect/bot-versions/<id>/activation with
// `sf api request rest`, which is what `sf agent activate` calls underneath, so the step needs no
// agent plugin in the GlassOps image. An agent that does not exist yet is deployed and left
// inactive. More than one version reading Active is a state I do not expect, so I read it as a
// failure and change nothing.
//
// The copy leaves out files git ignores under the four folders, so a local file that is not in
// the repository never reaches the org. A source that git says is not in a git repository is
// copied whole. Any other git failure, such as dubious ownership, a missing git or a timeout, is a
// read failure before any change.
//
// After a deactivate I go on only once the agent reads Inactive. When a deactivate or an activate
// answers unclearly or runs out of time, I do not trust one read. I watch: I read the agent
// WATCH_READS (7) times, WATCH_INTERVAL_MS (5 s) apart, so the watch window is about 30 s, then
// read it once more at its end. Whenever it reads Inactive I turn it back on, at most
// MAX_ACTIVATIONS (3) times in all, and an attempt made at the last read is read again. I exit 3
// unless it reads Active at the end. A line saying the agent read Active at every read of the
// watch covers only that window. A deactivate that lands after the window has ended goes unseen.
// The deploy answer counts as a success only when its result reads Succeeded with checkOnly false
// and no JSON object in the answer carries an error status or an error name.
//
// Every sf call runs under a small Node supervisor with a time limit: the deploy gets its --wait
// minutes plus DEPLOY_MARGIN_MS, every other call SF_CALL_TIMEOUT_MS. On a timeout the supervisor
// ends the whole process tree (taskkill /T on Windows, the process group elsewhere), so no sf
// call keeps running behind my back. What I cannot do: if the job running this script is killed,
// nothing more runs, and the agent may be left off. A deploy that ran out of time on my side may
// also still be running in the org. An sf exit status of 124 is read like any other failure
// status, by its JSON body. Only the supervisor's own marker on stderr means a timeout.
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
const MAX_WAIT_MINUTES = 120;
// How long the supervisor itself may outlive its own time limit before Node stops it.
const SUPERVISOR_MARGIN_MS = 30 * 1000;
// The exit code the supervisor uses for a call that ran out of time. sf could exit with the same
// code, so the code alone never means a timeout. The supervisor also writes TIMEOUT_MARKER as the
// last line of its stderr, after everything the command wrote, and only both together count.
const TIMED_OUT = 124;
const TIMEOUT_MARKER = "release-agent supervisor: the call ran out of time";
const WATCH_READS = 7;
const WATCH_INTERVAL_MS = 5 * 1000;
const MAX_ACTIVATIONS = 3;
const SALESFORCE_ID = /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/;
const PLAIN = /^[A-Za-z0-9_.@:][A-Za-z0-9_.@:-]*$/;
const API_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;
const GIT_REF = /^[A-Za-z0-9_./~^@{}][A-Za-z0-9_./~^@{}-]*$/;

// Characters a username may not hold, by Unicode property rather than by a list of code points:
// white space and separators, control (Cc), format (Cf), surrogate (Cs), private use (Co) and
// unassigned (Cn) characters, and every default ignorable code point, which takes in variation
// selectors, tag characters, fillers and the combining grapheme joiner.
const HIDDEN_CHARACTER =
  /[\s\p{Z}\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Default_Ignorable_Code_Point}]/u;

/** True when a value holds white space or any invisible, format or control character anywhere. */
function hasHiddenCharacter(text) {
  return HIDDEN_CHARACTER.test(text);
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
    agentUsername: null,
    // The username to mask in output. It is set whenever SF_AGENT_USERNAME is, in every mode.
    maskUsername: String(env.SF_AGENT_USERNAME || "").trim() || null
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
  if (
    options.from &&
    (!GIT_REF.test(options.from) || options.from.includes(".."))
  )
    throw new UsageError(
      "--from is one git ref, such as HEAD~1 or a commit SHA, not a range."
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
    if (hasHiddenCharacter(username))
      throw new UsageError(
        "SF_AGENT_USERNAME holds white space or an invisible, format or control character."
      );
    options.agentUsername = username;
  }
  return options;
}

/** A plain whole number of minutes from 1 to MAX_WAIT_MINUTES. */
function minutes(flag, text) {
  if (!/^\d{1,4}$/.test(text))
    throw new UsageError(`${flag} needs a plain whole number of minutes.`);
  const number = Number(text);
  if (number < 1 || number > MAX_WAIT_MINUTES)
    throw new UsageError(
      `${flag} must be from 1 to ${MAX_WAIT_MINUTES} minutes.`
    );
  return number;
}

/**
 * A function that masks a username in a line, in any case: plain, HTML escaped (decimal, hex and
 * named), URL encoded, each of those escaped a second time, with a plus sign read as a space or as
 * %20, and with a line break and its indent anywhere inside, between two characters of the
 * username or inside one of its escapes.
 */
function maskerFor(username) {
  if (!username) return (line) => String(line);
  const lineBreak = "(?:\\r?\\n[ \\t]*)?";
  const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // A run of characters that a line break may split anywhere.
  const run = (text) => [...text].map(literal).join(lineBreak);
  const ampersand = `&${lineBreak}(?:${run("amp;")}${lineBreak})?`;
  const percent = `%${lineBreak}(?:${run("25")}${lineBreak})?`;
  const zeros = `(?:0${lineBreak})*`;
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
    const bytes = [...Buffer.from(char, "utf8")].map((b) =>
      b.toString(16).padStart(2, "0")
    );
    const alternatives = [
      literal(char),
      `${ampersand}#${lineBreak}${zeros}${run(String(code))}${lineBreak};`,
      `${ampersand}#${lineBreak}x${lineBreak}${zeros}${run(code.toString(16))}${lineBreak};`,
      bytes.map((b) => `${percent}${run(b)}`).join(lineBreak)
    ];
    if (named[char])
      alternatives.push(`${ampersand}${run(named[char])}${lineBreak};`);
    if (char === "+") alternatives.push(" ", `${percent}${run("20")}`);
    return `(?:${alternatives.join("|")})`;
  });
  const pattern = new RegExp(parts.join(lineBreak), "gi");
  return (line) => String(line).replace(pattern, "<agent user>");
}

// The supervisor runs one command, keeps its output, and on a timeout ends the command's whole
// process tree, writes TIMEOUT_MARKER as the last line of its stderr and exits with TIMED_OUT. It
// runs as `node -e`, so it needs no file.
const SUPERVISOR = `
const { spawn, spawnSync } = require("child_process");
const [command, argsJson, timeoutText, cwdText] = process.argv.slice(1);
const args = JSON.parse(argsJson);
const windows = process.platform === "win32";
const quote = (arg) => (/^[A-Za-z0-9_./@:=-]+$/.test(arg) ? arg : '"' + arg + '"');
const child = windows
  ? spawn([quote(command), ...args.map(quote)].join(" "), [], { shell: true, cwd: cwdText || undefined, windowsHide: true })
  : spawn(command, args, { cwd: cwdText || undefined, detached: true });
const out = [];
const err = [];
let timedOut = false;
child.stdout.on("data", (d) => out.push(d));
child.stderr.on("data", (d) => err.push(d));
const timer = setTimeout(() => {
  timedOut = true;
  if (windows) spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true });
  else { try { process.kill(-child.pid, "SIGKILL"); } catch (e) { child.kill("SIGKILL"); } }
}, Number(timeoutText));
child.on("error", (e) => { err.push(Buffer.from(String(e.message))); });
child.on("close", (code) => {
  clearTimeout(timer);
  // Exit only once every write has flushed, so the marker is never cut off.
  const finish = () => process.exit(timedOut ? ${TIMED_OUT} : code === null ? 1 : code);
  process.stdout.write(Buffer.concat(out), () => {
    process.stderr.write(Buffer.concat(err), () => {
      if (timedOut) process.stderr.write(${JSON.stringify(`\n${TIMEOUT_MARKER}\n`)}, finish);
      else finish();
    });
  });
});
`;

/**
 * Runs a command under the supervisor. Returns { status, stdout, stderr, timedOut }. On Windows
 * the command goes through cmd, which expands %NAME% even inside double quotes, so release refuses
 * any path with a percent sign before it gets here.
 */
function runCommand(
  command,
  args,
  { cwd, timeoutMs = SF_CALL_TIMEOUT_MS, env } = {}
) {
  const result = spawnSync(
    process.execPath,
    [
      "-e",
      SUPERVISOR,
      command,
      JSON.stringify(args),
      String(timeoutMs),
      cwd || ""
    ],
    {
      encoding: "utf8",
      timeout: timeoutMs + SUPERVISOR_MARGIN_MS,
      env: env ? { ...process.env, ...env } : process.env,
      maxBuffer: 20 * 1024 * 1024,
      windowsHide: true
    }
  );
  // A timeout is the supervisor's exit code with its marker at the very end of stderr, or the
  // supervisor itself running out of time. A command that exits 124 by itself writes no marker,
  // so it stays an ordinary exit status that its output decides.
  const stderr = result.stderr || "";
  const markerEnd = `\n${TIMEOUT_MARKER}\n`;
  const marked = result.status === TIMED_OUT && stderr.endsWith(markerEnd);
  return {
    status: result.status,
    stdout: result.stdout || "",
    stderr: marked ? stderr.slice(0, -markerEnd.length) : stderr,
    timedOut:
      marked || Boolean(result.error && result.error.code === "ETIMEDOUT")
  };
}

/** Runs sf under the supervisor. */
function runSf(args, options = {}) {
  return runCommand("sf", args, options);
}

/**
 * Runs git with no shell, in the C locale so its messages are in English. Returns
 * { status, stdout, stderr }. The status is null when git could not start or ran out of time.
 */
function runGit(args) {
  const result = spawnSync("git", args, {
    encoding: "utf8",
    timeout: SF_CALL_TIMEOUT_MS,
    maxBuffer: 20 * 1024 * 1024,
    env: { ...process.env, LC_ALL: "C" }
  });
  return {
    status: result.error ? null : result.status,
    stdout: result.stdout || "",
    stderr: result.stderr || ""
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

/** Every JSON value in a command's output: the whole output if it parses, otherwise each top level one that parses. */
function jsonValues(text) {
  const whole = String(text || "").trim();
  if (!whole) return [];
  try {
    return [JSON.parse(whole)];
  } catch {
    // Not one JSON value, so look inside.
  }
  const values = [];
  for (const candidate of topLevelJson(whole)) {
    try {
      values.push(JSON.parse(candidate));
    } catch {
      // A notice in brackets, not JSON.
    }
  }
  return values;
}

/**
 * The JSON value in a command's output. It tries the whole output first, then the last top level
 * JSON object or array that parses, so a notice before it, even one in brackets, does no harm.
 */
function jsonFrom(text, what) {
  const values = jsonValues(text);
  if (!values.length)
    throw new ReadError(`${what} printed no JSON that parses.`);
  return values[values.length - 1];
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
  if (!Array.isArray(body.result.records))
    throw new ReadError(`${what} answered with no records list.`);
  return body.result.records;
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

/**
 * The files git ignores under the four folders, as paths relative to the source folder with
 * forward slashes. Null when git says the source is not in a git repository.
 *
 * How I tell the two kinds of failure apart: git exits non zero and prints "not a git repository"
 * on stderr when the folder sits outside every repository, and runGit runs git in the C locale so
 * that text does not change with the language. Only that answer means there is nothing to ignore.
 * Every other answer, such as exit 128 for dubious ownership, a missing git or a timeout with no
 * status, or "false" from inside a .git folder, leaves me not knowing which files git ignores, so
 * it is a read failure before any change.
 */
function ignoredFiles(git, options) {
  const inside = git([
    "-C",
    options.source,
    "rev-parse",
    "--is-inside-work-tree"
  ]);
  const said = String(inside.stderr || "").trim();
  if (
    inside.status !== 0 &&
    inside.status !== null &&
    /not a git repository/i.test(said)
  )
    return null;
  if (inside.status !== 0 || inside.stdout.trim() !== "true")
    throw new ReadError(
      `git could not tell whether ${options.source} is in a work tree, so I do not know which files it ignores (status ${inside.status}${said ? `: ${said.split(/\r?\n/)[0]}` : ""}). Nothing changed.`
    );
  const listed = git([
    "-C",
    options.source,
    "ls-files",
    "-z",
    "--others",
    "--ignored",
    "--exclude-standard",
    "--",
    ...FOLDERS
  ]);
  if (listed.status !== 0)
    throw new ReadError("git could not list the ignored files.");
  return new Set(listed.stdout.split("\0").filter(Boolean));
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
  if (!Array.isArray(versions) || !versions.length)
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
  const actives = versions.filter(
    (v) => String(v.Status).toLowerCase() === "active"
  );
  if (actives.length > 1)
    throw new ReadError(
      `${actives.length} versions of ${options.agent} read Active, which I do not expect.`
    );
  return {
    botUserSet: Boolean(bot.BotUserId),
    versions,
    active: actives[0] || null
  };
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
 * Copies the four folders into a new temporary project, leaving out files git ignores. With an
 * agent user, the bot names it through a placeholder that sfdx-project.json replaces from
 * SF_AGENT_USERNAME at deploy time. On any failure it removes what it made and throws ReadError.
 */
function buildProject(options, fs, tmpRoot, ignored, log) {
  let dir = null;
  try {
    dir = fs.mkdtempSync(path.join(tmpRoot, "release-agent-"));
    const dest = path.join(dir, "force-app", "main", "default");
    const sourceRoot = path.resolve(options.source);
    const keep = (file) => {
      if (!ignored || !ignored.size) return true;
      const relative = path
        .relative(sourceRoot, path.resolve(file))
        .split(path.sep)
        .join("/");
      return !ignored.has(relative);
    };
    for (const folder of FOLDERS) {
      const from = path.join(options.source, folder);
      if (!fs.existsSync(from)) {
        if (folder === "bots") throw new ReadError(`${from} does not exist.`);
        continue;
      }
      fs.cpSync(from, path.join(dest, folder), {
        recursive: true,
        filter: keep
      });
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
    if (dir) removeQuietly(fs, dir, log);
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

/** True when a JSON value has the shape of a deploy result. */
function isDeployResult(value) {
  const result = value && typeof value === "object" && value.result;
  return Boolean(
    result &&
    typeof result === "object" &&
    typeof result.id === "string" &&
    typeof result.status === "string" &&
    typeof result.checkOnly === "boolean"
  );
}

/**
 * True when a JSON object in the answer reports an error: a status other than 0, or an error name.
 * sf puts both on the envelope of a failed command, and a success envelope has status 0 and no
 * name. Arrays and objects with no status or name, such as a warnings notice, are not errors.
 */
function isErrorEnvelope(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  if ("status" in value && value.status !== 0) return true;
  return typeof value.name === "string" && value.name.trim() !== "";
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
  const values = jsonValues(result.stdout);
  const shaped = values.filter(isDeployResult);
  if (!shaped.length) {
    const other = values.find((v) => v && typeof v === "object" && v.message);
    if (!values.length)
      throw new ReadError("The deploy printed no JSON that parses.");
    return {
      ok: false,
      line: `Deploy failed: no deploy result in the answer${other ? `. ${other.message}` : ""}`
    };
  }
  const key = (v) => `${v.result.id}|${v.result.status}|${v.result.checkOnly}`;
  if (new Set(shaped.map(key)).size > 1)
    return {
      ok: false,
      line: `Deploy failed: the answer holds ${shaped.length} deploy results that disagree (${shaped.map(key).join(", ")})`
    };
  const deployed = shaped[0].result;
  const failures = []
    .concat((deployed.details && deployed.details.componentFailures) || [])
    .map((f) => `${f.componentType} ${f.fullName}: ${f.problem}`);
  const resultOk =
    deployed.status === "Succeeded" && deployed.checkOnly === false;
  // A result that reads Succeeded still fails when its own envelope, or any other JSON object in
  // the answer, before or after it, reports an error.
  const errors = values.filter(isErrorEnvelope);
  const ok = resultOk && !errors.length;
  // A failed deploy rolls back, so its count of deployed components would mislead. I print the
  // error count for a failure instead.
  const count = ok
    ? `${deployed.numberComponentsDeployed ?? 0} components`
    : `${deployed.numberComponentErrors ?? failures.length} component errors`;
  let line = `Deploy ${deployed.id}: status ${deployed.status}, checkOnly ${deployed.checkOnly}, ${count}${failures.length ? `. ${failures.join("; ")}` : ""}`;
  if (resultOk && errors.length) {
    const said = errors
      .map(
        (e) =>
          `${e.name || `status ${e.status}`}${e.message ? `: ${e.message}` : ""}`
      )
      .join(", ");
    line += `. The answer also reports an error, so I count the deploy as failed: ${said}`;
  }
  return { ok, line };
}

function seconds(ms) {
  return (ms / 1000).toFixed(1);
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Releases the agent. Returns an exit code. The runners, the files, the clock and the temp folder can be swapped in tests. */
function release(options, deps = {}) {
  const run = deps.run || runSf;
  const git = deps.git || runGit;
  const fs = deps.fs || realFs;
  const now = deps.now || Date.now;
  const wait = deps.wait || sleep;
  const platform = deps.platform || process.platform;
  const tmpRoot = deps.tmpRoot || os.tmpdir();
  // The username must never reach the output, even inside an error from the org, and even with
  // --without-agent-user, where the bot gets no user but the variable may still be set.
  const mask = maskerFor(options.agentUsername || options.maskUsername);
  const rawLog = deps.log || console.log;
  const log = (line) => rawLog(mask(line));
  const ctx = { run, options, fs, wait, log };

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

  const ignored = ignoredFiles(git, options);
  if (ignored === null)
    log("The source is not in a git work tree, so I copy every file in it");
  else if (ignored.size) log(`Left out ${ignored.size} files git ignores`);
  const dir = buildProject(options, fs, tmpRoot, ignored, log);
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
  let unclear = false;
  const off = { at: null, seenOff: false, deployed: false };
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
        // The call may still land in the org, so the finally step watches the agent.
        unclear = true;
        log(`Deactivate failed: ${answer.reason} Nothing was deployed.`);
        outcome = EXIT.FAILED;
      } else if (readsInactive(ctx)) {
        off.seenOff = true;
        log(
          `Deactivated version ${start.active.VersionNumber}, and it reads Inactive`
        );
      } else {
        unclear = true;
        log(
          "Deactivate answered success, but the agent never read Inactive. Nothing was deployed."
        );
        outcome = EXIT.FAILED;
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
      const back = unclear
        ? watch(ctx, dir, start)
        : reactivate(ctx, dir, start);
      if (back.wasOff) off.seenOff = true;
      if (back.code === EXIT.AGENT_OFF) outcome = EXIT.AGENT_OFF;
      // Only when the agent really went off, or the deploy ran over it.
      if (off.at !== null && (off.seenOff || off.deployed))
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

/** Reads the agent until it reads Inactive, at most WATCH_READS times. A read that fails counts as not yet. */
function readsInactive({ run, options, wait }) {
  for (let read = 1; read <= WATCH_READS; read += 1) {
    try {
      const state = agentState(run, options);
      if (state && !state.active) return true;
    } catch {
      // Read again.
    }
    if (read < WATCH_READS) wait(WATCH_INTERVAL_MS);
  }
  return false;
}

/** The version to turn on: the one with the starting number, or the newest. */
function versionToActivate(state, start) {
  return (
    state.versions.find(
      (v) => v.VersionNumber === start.active.VersionNumber
    ) || state.versions[state.versions.length - 1]
  );
}

function agentOff(log, options, start, reason) {
  log(
    `THE AGENT IS OFF. ${reason} Turn it on by hand: version ${start.active.VersionNumber} of ${options.agent}.`
  );
  return { code: EXIT.AGENT_OFF, wasOff: true };
}

/**
 * Turns the agent back on after a clear deactivate and confirms a version reads Active. When the
 * activate fails or the confirm does not read Active, it watches before saying the agent is off.
 * Never throws.
 */
function reactivate(ctx, dir, start) {
  const { run, options, fs, log } = ctx;
  let state;
  try {
    state = agentState(run, options);
  } catch {
    return watch(ctx, dir, start);
  }
  if (state && state.active) {
    log(`Version ${state.active.VersionNumber} still reads Active`);
    return { code: EXIT.OK, wasOff: false };
  }
  if (!state) return watch(ctx, dir, start);
  try {
    const answer = setStatus(
      run,
      options,
      fs,
      dir,
      versionToActivate(state, start).Id,
      "Active"
    );
    if (answer.ok) {
      const confirm = agentState(run, options);
      if (confirm && confirm.active) {
        log(
          `Activated version ${confirm.active.VersionNumber}, and it reads Active`
        );
        return { code: EXIT.OK, wasOff: true };
      }
      log(
        "Activate answered success, but no version reads Active yet, so I watch it"
      );
    } else {
      log(
        `Activate failed: ${answer.reason} I watch the agent before giving up.`
      );
    }
  } catch (error) {
    log(
      `The activate step was unclear: ${error.message} I watch the agent before giving up.`
    );
  }
  const watched = watch(ctx, dir, start);
  return { ...watched, wasOff: true };
}

/**
 * Reads the agent WATCH_READS times, WATCH_INTERVAL_MS apart, and turns it on whenever it reads
 * Inactive, at most MAX_ACTIVATIONS times. Then it reads once more. When that last read shows
 * Inactive and attempts remain, it activates and reads again, until the attempts run out. It
 * returns OK only when a version reads Active at the end. Never throws.
 */
function watch(ctx, dir, start) {
  const { run, options, fs, wait, log } = ctx;
  let activations = 0;
  let sawOff = false;
  let activeAtEveryRead = true;
  const activate = (state, label) => {
    activations += 1;
    try {
      const answer = setStatus(
        run,
        options,
        fs,
        dir,
        versionToActivate(state, start).Id,
        "Active"
      );
      log(
        `${label}: Inactive, activate ${answer.ok ? "answered success" : `failed: ${answer.reason}`}`
      );
    } catch (error) {
      log(`${label}: Inactive, activate was unclear: ${error.message}`);
    }
  };
  for (let read = 1; read <= WATCH_READS; read += 1) {
    let state = null;
    try {
      state = agentState(run, options);
    } catch (error) {
      log(`Watch read ${read} failed: ${error.message}`);
    }
    if (!state || !state.active) activeAtEveryRead = false;
    if (state && !state.active) {
      sawOff = true;
      if (activations < MAX_ACTIVATIONS) activate(state, `Watch read ${read}`);
    }
    if (read < WATCH_READS) wait(WATCH_INTERVAL_MS);
  }
  const readLast = () => {
    try {
      return { state: agentState(run, options) };
    } catch (error) {
      return { error };
    }
  };
  let last = readLast();
  // A deactivate can land at the last read itself, so an Inactive there gets the attempts left.
  while (
    !last.error &&
    last.state &&
    !last.state.active &&
    activations < MAX_ACTIVATIONS
  ) {
    sawOff = true;
    activeAtEveryRead = false;
    activate(last.state, "Last watch read");
    wait(WATCH_INTERVAL_MS);
    last = readLast();
  }
  if (last.error)
    return agentOff(
      log,
      options,
      start,
      `I could not read it at the end of the watch: ${last.error.message}`
    );
  if (!last.state || !last.state.active)
    return agentOff(
      log,
      options,
      start,
      `No version reads Active at the end of the watch, after ${activations} activate attempts in it.`
    );
  const window = Math.round(((WATCH_READS - 1) * WATCH_INTERVAL_MS) / 1000);
  log(
    activeAtEveryRead
      ? `Version ${last.state.active.VersionNumber} read Active at every one of the ${WATCH_READS + 1} reads of the watch, over about ${window} s. The watch has ended, and a change after it would go unseen.`
      : `Version ${last.state.active.VersionNumber} reads Active at the last read of the watch. The watch has ended, and a change after it would go unseen.`
  );
  return { code: EXIT.OK, wasOff: sawOff };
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
  MAX_WAIT_MINUTES,
  WATCH_READS,
  WATCH_INTERVAL_MS,
  MAX_ACTIVATIONS,
  parseArgs,
  jsonFrom,
  maskerFor,
  sameOrgId,
  runCommand,
  release,
  main
};

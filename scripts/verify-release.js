#!/usr/bin/env node
/* eslint-disable no-console */

// Read only release verifier. It checks, after the fact, what one merge to main did:
//
//   node scripts/verify-release.js <merge sha | Deploy to Production run id> [options]
//
//   --target-org <alias>   the Salesforce alias to read production with. Default spap-portfolio
//   --expect-org-id <id>   the org Id that alias must report before anything is read from it.
//                          Default is production, 00Dfj00000FSoCXEA1
//   --repo <owner/name>    the GitHub repository. Default rdbumstead/salesforce-platform-architect-portfolio
//   --branch <name>        the branch a later change is read from. Default main
//   --attempt <n>          read every run at its attempt n instead of its latest attempt
//   --site-url <url>       the live page to read. Default https://ryanbumstead.com/governance
//   --no-org               skip every read of Salesforce, so those lines read unknown
//   --json                 print one JSON document instead of the table
//   --record <file>        save every response the tool read to a file, for a test fixture
//
// Each line reads pass, fail, unknown or not applicable, with the evidence and where it came
// from. Anything unreadable or not recognised is unknown and never a pass. A merge whose paths
// start no deploy reads not applicable for the deploy lines, with the paths filter as the reason.
// The overall verdict is fail when any line fails, else unknown when any line is unknown, else
// pass. Exit code 0 pass, 1 fail, 2 unknown, 3 the arguments are wrong.
//
// It never writes. Every Salesforce call is a query, the org Id is confirmed first, the API
// reserve is checked before the first query, and it never touches a deployment gate. All
// outside reads go through one reader object (gh, sf and fetch), so the tests hand it saved
// responses and nothing touches the network.

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const PASS = "pass";
const FAIL = "fail";
const UNKNOWN = "unknown";
const NA = "not applicable";

const DEFAULTS = Object.freeze({
  repo: "rdbumstead/salesforce-platform-architect-portfolio",
  targetOrg: "spap-portfolio",
  expectOrgId: "00Dfj00000FSoCXEA1",
  siteUrl: "https://ryanbumstead.com/governance"
});

const DEPLOY_WORKFLOW = ".github/workflows/deploy.yml";
const SITE_WORKFLOW = ".github/workflows/site.yml";
const EVIDENCE_PARTS = ["permit", "gate", "validate", "verify"];
// Jobs of deploy.yml that must succeed, not skip, once the glassops or manual job deployed.
const REQUIRED_AFTER_DEPLOY = ["deploy", "smoke / smoke"];
const CHECK_OUTCOMES = new Set([
  "pass",
  "skipped",
  "satisfied_by_approval",
  "waived_by_config"
]);
const BAD_OUTCOMES = new Set(["fail", "failed", "deny", "denied", "error"]);
const BAD_CONCLUSIONS = new Set([
  "failure",
  "cancelled",
  "timed_out",
  "startup_failure",
  "action_required"
]);
const STARTED_BY_MERGE = new Set(["push", "dynamic", "workflow_run"]);
// GitHub's own Pages workflow. A newer successful run of it on the same branch, on the release
// commit or on a commit that contains it, replaces a cancelled one.
const PAGES_WORKFLOW = "dynamic/pages/pages-build-deployment";
const DAY_MS = 24 * 60 * 60 * 1000;

class UsageError extends Error {}

// ---------------------------------------------------------------------------------------------
// Small helpers

const line = (id, title, status, evidence, source) => ({
  id,
  title,
  status,
  evidence,
  source
});

function message(error) {
  return error && error.message ? error.message : String(error);
}

/** A line for a read that failed or an answer that was not recognised. Never a pass. */
const unreadable = (id, title, why, source) =>
  line(id, title, UNKNOWN, `Could not read or recognise it: ${why}`, source);

/** Runs one check. A throw becomes an unknown line, so one bad read never hides the others. */
async function guarded(id, title, source, fn) {
  try {
    return await fn();
  } catch (error) {
    return unreadable(id, title, message(error), source);
  }
}

function normalise(text) {
  return String(text).replace(/\r\n/g, "\n").replace(/\s+$/, "");
}

function globToRegExp(pattern) {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, "\u0000")
    .replace(/\*/g, "[^/]*")
    .replace(/\u0000/g, ".*");
  return new RegExp(`^${escaped}$`);
}

/** The paths list under push: in a workflow file, or null when it cannot be found. */
function parsePushPaths(yaml) {
  const lines = String(yaml).replace(/\r\n/g, "\n").split("\n");
  let inPush = false;
  let inPaths = false;
  const paths = [];
  for (const raw of lines) {
    if (/^\s*#/.test(raw) || raw.trim() === "") continue;
    const indent = raw.match(/^ */)[0].length;
    if (indent === 0) {
      if (inPush) break;
      continue;
    }
    if (indent === 2) {
      if (inPush && !/^ {2}push:/.test(raw)) break;
      inPush = /^ {2}push:\s*$/.test(raw);
      inPaths = false;
      continue;
    }
    if (!inPush) continue;
    if (indent === 4) {
      inPaths = /^ {4}paths:\s*$/.test(raw);
      continue;
    }
    if (inPaths && indent >= 6) {
      const match = raw.match(/^\s*-\s*["']?([^"'#]+?)["']?\s*(?:#.*)?$/);
      if (match) paths.push(match[1].trim());
    }
  }
  return paths.length > 0 ? paths : null;
}

function matchesAny(files, patterns) {
  const regs = patterns.map(globToRegExp);
  return files.filter((file) => regs.some((re) => re.test(file)));
}

function runOk(run) {
  if (run.status !== "completed") return UNKNOWN;
  if (run.conclusion === "success" || run.conclusion === "skipped") return PASS;
  if (BAD_CONCLUSIONS.has(run.conclusion)) return FAIL;
  return UNKNOWN;
}

/**
 * Whether a cancelled Pages run was replaced. GitHub cancels a Pages run when a newer push to
 * the same branch starts another one, and the newer run publishes the whole branch, so this
 * commit goes live with it. The replacement must be a Pages run on the same branch, created
 * strictly later, finished with success, on this commit or on a commit that contains it. The
 * compare API settles that last part: "ahead" or "identical" means the newer commit holds
 * this one. Ancestry is the whole test, with no time limit, so a later commit that undoes the
 * release still counts. Returns { by, note, reads }. by is the replacing run or null. note
 * says why a cancelled Pages run was not counted as replaced when that is worth showing. reads
 * names the extra GitHub reads made, for the line's source. Any other cancelled run returns
 * { by: null, reads: [] } and keeps reading as a fail.
 */
async function supersededBy(reader, repo, run, runs) {
  const reads = [];
  if (run.path !== PAGES_WORKFLOW || run.conclusion !== "cancelled")
    return { by: null, reads };
  const created = Date.parse(run.created_at);
  if (!Number.isFinite(created))
    return {
      by: null,
      note: "the run has no created time to compare against",
      reads
    };
  if (!run.head_branch)
    return { by: null, note: "the run names no branch", reads };
  // Every replacement must be on the cancelled run's own branch, the merge's run list included,
  // because a Pages run on another branch publishes something else.
  const newerSuccess = (other) =>
    other.id !== run.id &&
    other.path === PAGES_WORKFLOW &&
    other.head_branch === run.head_branch &&
    other.status === "completed" &&
    other.conclusion === "success" &&
    Date.parse(other.created_at) > created;

  const sameCommit = runs.find(
    (other) => newerSuccess(other) && other.head_sha === run.head_sha
  );
  if (sameCommit) return { by: sameCommit, reads };

  let candidates;
  reads.push("actions/runs?branch");
  try {
    const listed = await reader.ghJson(
      `repos/${repo}/actions/runs?branch=${encodeURIComponent(run.head_branch)}&event=dynamic&created=${encodeURIComponent(`>=${run.created_at}`)}&per_page=100`
    );
    if (!listed || !Array.isArray(listed.workflow_runs))
      throw new Error("no workflow_runs list");
    candidates = listed.workflow_runs
      .filter(newerSuccess)
      .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  } catch (error) {
    return {
      by: null,
      note: `could not list newer Pages runs: ${message(error)}`,
      reads
    };
  }

  const unknown = [];
  for (const other of candidates) {
    if (other.head_sha === run.head_sha) return { by: other, reads };
    if (!reads.includes("compare")) reads.push("compare");
    try {
      // One compare at a time, oldest first, so the reads stop at the first run that holds it.
      // eslint-disable-next-line no-await-in-loop
      const compared = await reader.ghJson(
        `repos/${repo}/compare/${run.head_sha}...${other.head_sha}`
      );
      const status = compared && compared.status;
      if (status === "ahead" || status === "identical")
        return { by: other, reads };
      if (status !== "behind" && status !== "diverged")
        throw new Error(`unrecognised compare status ${status}`);
    } catch (error) {
      unknown.push(`${other.id} (${message(error)})`);
    }
  }
  if (unknown.length > 0)
    return {
      by: null,
      note: `could not tell whether newer Pages run(s) ${unknown.join(", ")} contain this commit`,
      reads
    };
  return {
    by: null,
    note:
      candidates.length > 0
        ? "no newer successful Pages run is on a commit that contains this one"
        : "no newer Pages run succeeded",
    reads
  };
}

function jobOk(job) {
  if (job.status && job.status !== "completed") return UNKNOWN;
  if (job.conclusion === "success" || job.conclusion === "skipped") return PASS;
  if (BAD_CONCLUSIONS.has(job.conclusion)) return FAIL;
  return UNKNOWN;
}

/**
 * Ties the four evidence files to one PERMIT. The PERMIT must name the expected org, and the
 * gate, validate and verify files must carry its id and plan hash wherever they state them.
 */
function crossLinkProblems(files, options) {
  const problems = [];
  const permit = files.permit;
  const target = permit.target && permit.target.id;
  const same15 = (a, b) => String(a).slice(0, 15) === String(b).slice(0, 15);
  if (!target) problems.push("the PERMIT names no target org");
  else if (!same15(target, options.expectOrgId))
    problems.push(
      `the PERMIT targets org ${target}, not ${options.expectOrgId}`
    );
  const fact = (part, key) =>
    files[part] && files[part].facts ? files[part].facts[key] : undefined;
  const links = [
    ["gate", "gate.permit_id", permit.id, "PERMIT id"],
    ["verify", "verify.permit_id", permit.id, "PERMIT id"],
    ["verify", "verify.plan_sha256", permit.plan_sha256, "plan hash"],
    ["validate", "validate.plan_sha256", permit.plan_sha256, "plan hash"]
  ];
  for (const [part, key, want, what] of links) {
    const got = fact(part, key);
    if (got !== undefined && got !== want)
      problems.push(
        `the ${part} file's ${what} ${String(got).slice(0, 12)} is not the PERMIT's ${String(want).slice(0, 12)}`
      );
  }
  return problems;
}

/** The worst of several statuses: fail, then unknown, then pass. */
function worst(statuses) {
  if (statuses.includes(FAIL)) return FAIL;
  if (statuses.includes(UNKNOWN)) return UNKNOWN;
  return PASS;
}

function soqlQuote(value) {
  if (!/^[A-Za-z0-9_:.\-]+$/.test(String(value))) {
    throw new Error(`Refusing to put ${JSON.stringify(value)} in a query`);
  }
  return `'${value}'`;
}

// ---------------------------------------------------------------------------------------------
// The reader. Everything outside the process comes through these methods.

/**
 * The real reader. gh and sf run as child processes, and the live page comes through fetch.
 * sf prints a JSON body, so the body is read and the exit code is ignored, because under Git
 * Bash every sf call exits 1 even on success.
 */
function createReader(options = {}) {
  const counts = { gh: 0, fetch: 0, sf: 0, sfApi: 0 };
  const run = options.run || spawnSync;
  const fetchImpl = options.fetch || globalThis.fetch;
  const windows = process.platform === "win32";

  function exec(file, args) {
    // On Windows sf is a .cmd file, which Node runs only through a shell. The arguments the
    // shell sees are restricted to plain characters and quoted.
    if (windows && file === "sf") {
      const quoted = args.map((arg) => {
        const text = String(arg);
        if (!/^[A-Za-z0-9_ .,'=()*:\-/!]+$/.test(text)) {
          throw new Error(`Refusing an argument the shell could read: ${text}`);
        }
        return /[ ']/.test(text) ? `"${text}"` : text;
      });
      return run(`sf ${quoted.join(" ")}`, [], {
        encoding: "utf8",
        shell: true,
        maxBuffer: 64 * 1024 * 1024
      });
    }
    return run(file, args, {
      encoding: "utf8",
      shell: false,
      maxBuffer: 64 * 1024 * 1024
    });
  }

  function gh(args) {
    counts.gh += 1;
    const result = exec("gh", args);
    if (result.error) throw result.error;
    if (result.status !== 0) {
      throw new Error(
        `gh ${args.slice(0, 2).join(" ")} failed: ${String(result.stderr || "")
          .trim()
          .slice(0, 200)}`
      );
    }
    return String(result.stdout);
  }

  function sfJson(args) {
    counts.sf += 1;
    const result = exec("sf", [...args, "--json"]);
    if (result.error) throw result.error;
    let body;
    try {
      body = JSON.parse(String(result.stdout));
    } catch {
      throw new Error(`sf ${args.slice(0, 3).join(" ")} gave no JSON body`);
    }
    if (body.status !== 0) {
      throw new Error(
        `sf ${args.slice(0, 3).join(" ")} failed: ${String(body.message || body.name || "").slice(0, 200)}`
      );
    }
    return body.result;
  }

  return {
    stats: () => ({ ...counts }),
    ghJson: async (apiPath) => JSON.parse(gh(["api", apiPath])),
    ghRaw: async (apiPath) =>
      gh(["api", "-H", "Accept: application/vnd.github.raw+json", apiPath]),
    fetchText: async (url) => {
      counts.fetch += 1;
      const response = await fetchImpl(url, { redirect: "follow" });
      return { status: response.status, text: await response.text() };
    },
    sfOrgId: async (alias) => {
      const result = sfJson(["org", "display", "--target-org", alias]);
      return result && result.id;
    },
    sfQuery: async (soql, tooling) => {
      counts.sfApi += 1;
      const args = [
        "data",
        "query",
        "--query",
        soql,
        "--target-org",
        options.targetOrg
      ];
      if (tooling) args.push("--use-tooling-api");
      const result = sfJson(args);
      return result.records || [];
    },
    sfReserve: async (alias) => {
      counts.sfApi += 1;
      const result = exec(process.execPath, [
        path.join(__dirname, "api-reserve.js"),
        "--target-org",
        alias,
        "--label",
        "verify-release"
      ]);
      return {
        ok: result.status === 0,
        line: String(result.stdout || result.stderr || "")
          .trim()
          .split("\n")[0]
      };
    }
  };
}

// Built from parts so this file does not itself carry the phrase.
const THIRD_PERSON = new RegExp(
  "\\b(the(?:\\s|\\\\n|\\*)+)" +
    "own" +
    "er\\b|" +
    ["owner", "decision"].join(" "),
  "gi"
);
const ORG_ID = /00D[A-Za-z0-9]{12,15}/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const BEARER =
  /(Bearer\s+|access_token"?\s*[:=]\s*"?)[A-Za-z0-9._~+/=-]{12,}/gi;

/** Removes what must never reach a public fixture: org Ids, emails and tokens. */
function sanitise(text, expectOrgId) {
  return (
    String(text)
      .split(expectOrgId)
      .join("00D000000000000EAA")
      .replace(ORG_ID, (found) =>
        found === "00D000000000000EAA" ? found : "00D000000000001EAA"
      )
      .replace(BEARER, "$1REDACTED")
      .replace(EMAIL, "someone@example.invalid")
      // Saved source text can carry third person wording that public text must not add.
      .replace(THIRD_PERSON, (m, lead) =>
        lead ? `${lead}author` : "author decision"
      )
  );
}

/** Wraps a reader and keeps every answer, keyed the way the fixture reader looks them up. */
function recordingReader(inner, expectOrgId) {
  const calls = {};
  const keep = async (key, fn) => {
    try {
      const value = await fn();
      calls[key] = { value };
      return value;
    } catch (error) {
      calls[key] = { error: message(error) };
      throw error;
    }
  };
  return {
    stats: () => inner.stats(),
    ghJson: (p) => keep(`gh:${p}`, () => inner.ghJson(p)),
    ghRaw: (p) => keep(`raw:${p}`, () => inner.ghRaw(p)),
    fetchText: (u) => keep(`fetch:${u}`, () => inner.fetchText(u)),
    sfOrgId: (a) => keep(`orgid:${a}`, () => inner.sfOrgId(a)),
    sfQuery: (q, t) =>
      keep(`query:${t ? "tooling" : "data"}:${q}`, () => inner.sfQuery(q, t)),
    sfReserve: (a) => keep(`reserve:${a}`, () => inner.sfReserve(a)),
    dump: () => JSON.parse(sanitise(JSON.stringify({ calls }), expectOrgId))
  };
}

/** A reader over saved responses, for the tests. A call with no saved answer throws. */
function fixtureReader(saved) {
  const calls = saved.calls || saved;
  const read = (key) => {
    const entry = calls[key];
    if (!entry) throw new Error(`no saved response for ${key}`);
    if (entry.error) throw new Error(entry.error);
    return entry.value;
  };
  return {
    stats: () => ({ gh: 0, fetch: 0, sf: 0, sfApi: 0 }),
    ghJson: async (p) => read(`gh:${p}`),
    ghRaw: async (p) => read(`raw:${p}`),
    fetchText: async (u) => read(`fetch:${u}`),
    sfOrgId: async (a) => read(`orgid:${a}`),
    sfQuery: async (q, t) => read(`query:${t ? "tooling" : "data"}:${q}`),
    sfReserve: async (a) => read(`reserve:${a}`)
  };
}

// ---------------------------------------------------------------------------------------------
// Reading the release

function isRunId(value) {
  return /^\d{9,}$/.test(value);
}

function isSha(value) {
  return /^[0-9a-f]{7,40}$/i.test(value);
}

function parseArgs(argv) {
  const options = {
    target: null,
    repo: DEFAULTS.repo,
    targetOrg: DEFAULTS.targetOrg,
    expectOrgId: DEFAULTS.expectOrgId,
    siteUrl: DEFAULTS.siteUrl,
    branch: "main",
    attempt: null,
    org: true,
    json: false,
    record: null
  };
  const value = (i, name) => {
    if (i + 1 >= argv.length) throw new UsageError(`${name} needs a value`);
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--json") options.json = true;
    else if (arg === "--no-org") options.org = false;
    else if (arg === "--repo") options.repo = value(i++, arg);
    else if (arg === "--target-org") options.targetOrg = value(i++, arg);
    else if (arg === "--expect-org-id") options.expectOrgId = value(i++, arg);
    else if (arg === "--branch") options.branch = value(i++, arg);
    else if (arg === "--site-url") options.siteUrl = value(i++, arg);
    else if (arg === "--record") options.record = value(i++, arg);
    else if (arg === "--attempt") {
      const n = Number(value(i++, arg));
      if (!Number.isInteger(n) || n < 1)
        throw new UsageError("--attempt needs a whole number");
      options.attempt = n;
    } else if (arg.startsWith("--"))
      throw new UsageError(`unknown option ${arg}`);
    else if (options.target === null) options.target = arg;
    else throw new UsageError(`unexpected argument ${arg}`);
  }
  if (!options.target) throw new UsageError("give a merge sha or a run id");
  if (!/^[\w.-]+\/[\w.-]+$/.test(options.repo))
    throw new UsageError("--repo is owner/name");
  if (isRunId(options.target)) options.kind = "run";
  else if (isSha(options.target)) options.kind = "sha";
  else throw new UsageError(`${options.target} is neither a sha nor a run id`);
  return options;
}

/** One run at the attempt asked for. With no attempt asked for, the run as listed. */
async function runAtAttempt(reader, repo, run, attempt) {
  if (!attempt || attempt >= run.run_attempt) return run;
  return reader.ghJson(
    `repos/${repo}/actions/runs/${run.id}/attempts/${attempt}`
  );
}

async function jobsOf(reader, repo, run) {
  const attempt = run.run_attempt || 1;
  const body = await reader.ghJson(
    `repos/${repo}/actions/runs/${run.id}/attempts/${attempt}/jobs?per_page=100`
  );
  if (!body || !Array.isArray(body.jobs))
    throw new Error("the jobs answer had no job list");
  return body.jobs;
}

async function readEvidence(reader, repo, runId) {
  const base = `https://github.com/${repo}/releases/download/governance-evidence/`;
  const files = {};
  const problems = [];
  for (const part of EVIDENCE_PARTS) {
    try {
      const answer = await reader.fetchText(`${base}${runId}-${part}.json`);
      if (answer.status !== 200) {
        problems.push(`${runId}-${part}.json answered ${answer.status}`);
        continue;
      }
      files[part] = JSON.parse(answer.text);
    } catch (error) {
      problems.push(`${runId}-${part}.json: ${message(error)}`);
    }
  }
  return { files, problems };
}

function permitApprover(permit) {
  const sod = permit && permit.separation_of_duties;
  return sod && typeof sod.approver === "string" ? sod.approver.trim() : "";
}

/** Builds the org half: confirm the Id once, check the reserve once, then query. */
function createOrg(reader, options) {
  let ready = null;
  const check = async () => {
    if (!options.org)
      throw new Error("org reads were switched off with --no-org");
    const id = await reader.sfOrgId(options.targetOrg);
    if (String(id) !== options.expectOrgId) {
      throw new Error(
        `alias ${options.targetOrg} reports org ${id}, not the expected ${options.expectOrgId}, so nothing was read`
      );
    }
    const reserve = await reader.sfReserve(options.targetOrg);
    if (!reserve || reserve.ok !== true) {
      throw new Error(
        `the API reserve check did not pass (${(reserve && reserve.line) || "no answer"}), so nothing was read`
      );
    }
    return reserve.line;
  };
  return {
    ready: () => {
      if (!ready) ready = check();
      return ready;
    },
    async query(soql, tooling) {
      await this.ready();
      return reader.sfQuery(soql, tooling);
    }
  };
}

// The components a merge changed, grouped by how production can be read back.
function classify(files) {
  const groups = { classes: [], triggers: [], lwc: [], other: [] };
  for (const file of files) {
    if (file.status === "removed") {
      groups.other.push({
        file: file.filename,
        why: "a deleted file is not read back"
      });
      continue;
    }
    const name = file.filename;
    let m;
    if (!/^packages\/[^/]+\/main\/default\//.test(name)) continue;
    if ((m = name.match(/\/classes\/([A-Za-z0-9_]+)\.cls$/))) {
      groups.classes.push({ file: name, name: m[1] });
    } else if ((m = name.match(/\/triggers\/([A-Za-z0-9_]+)\.trigger$/))) {
      groups.triggers.push({ file: name, name: m[1] });
    } else if ((m = name.match(/\/lwc\/([A-Za-z0-9_]+)\/(.+)$/))) {
      if (/(^|\/)__tests__\//.test(m[2])) continue;
      groups.lwc.push({ file: name, name: m[1], path: `lwc/${m[1]}/${m[2]}` });
    } else if (
      /-meta\.xml$/.test(name) &&
      /\/(classes|triggers)\//.test(name)
    ) {
      continue;
    } else {
      groups.other.push({
        file: name,
        why: "no read back for this type of component"
      });
    }
  }
  return groups;
}

// ---------------------------------------------------------------------------------------------
// The verification

async function verify(options, reader, now = () => Date.now()) {
  const repo = options.repo;
  const lines = [];
  const add = (l) => {
    lines.push(l);
    return l;
  };
  const org = createOrg(reader, options);
  let sha = null;
  let runFromInput = null;

  // The target: a run id gives its sha, a sha is expanded through the commit.
  try {
    if (options.kind === "run") {
      const run = await reader.ghJson(
        `repos/${repo}/actions/runs/${options.target}${options.attempt ? `/attempts/${options.attempt}` : ""}`
      );
      runFromInput = run;
      sha = run.head_sha;
    } else {
      sha = options.target;
    }
  } catch (error) {
    add(
      unreadable(
        "target",
        "The release asked for",
        message(error),
        "gh api actions/runs"
      )
    );
    return finish(options, lines, reader);
  }

  let commit = null;
  try {
    commit = await reader.ghJson(`repos/${repo}/commits/${sha}`);
    if (!commit || !commit.sha || !Array.isArray(commit.files)) {
      throw new Error("the commit answer had no sha or file list");
    }
    sha = commit.sha;
    add(
      line(
        "target",
        "The release asked for",
        PASS,
        `merge ${sha}, ${commit.files.length} changed files${runFromInput ? `, from run ${runFromInput.id}` : ""}`,
        `gh api commits/${sha.slice(0, 8)}`
      )
    );
  } catch (error) {
    add(
      unreadable(
        "target",
        "The release asked for",
        message(error),
        "gh api commits"
      )
    );
    return finish(options, lines, reader);
  }
  const files = commit.files;
  const filesComplete = files.length < 300;
  const committedAt = Date.parse(
    commit.commit && commit.commit.committer && commit.commit.committer.date
  );
  const ageMs = Number.isFinite(committedAt) ? now() - committedAt : null;

  // What the workflow files at that commit say the merge should start.
  const expect = { deploy: null, site: null, why: {} };
  for (const [key, file] of [
    ["deploy", DEPLOY_WORKFLOW],
    ["site", SITE_WORKFLOW]
  ]) {
    try {
      const text = await reader.ghRaw(
        `repos/${repo}/contents/${file}?ref=${sha}`
      );
      const patterns = parsePushPaths(text);
      if (!patterns) throw new Error(`no push paths found in ${file}`);
      const hit = matchesAny(
        files.map((f) => f.filename),
        patterns
      );
      expect[key] = filesComplete || hit.length > 0 ? hit.length > 0 : null;
      expect.why[key] =
        hit.length > 0
          ? `${hit.length} changed path(s) match, such as ${hit[0]}`
          : `no changed path matches the push filter (${patterns.join(", ")})`;
    } catch (error) {
      expect[key] = null;
      expect.why[key] = message(error);
    }
  }

  // Every run the merge started.
  let runs = [];
  let runsLine;
  try {
    const listed = await reader.ghJson(
      `repos/${repo}/actions/runs?head_sha=${sha}&per_page=100`
    );
    if (!listed || !Array.isArray(listed.workflow_runs))
      throw new Error("no workflow_runs list");
    // The list is read by head_sha, so a run on another commit means the answer itself is
    // wrong. That is a fail, never a pass.
    const wrong = listed.workflow_runs.filter(
      (r) => r.head_sha !== sha && STARTED_BY_MERGE.has(r.event)
    );
    // Scheduled and by hand runs on the same commit were not started by the merge.
    const mine = listed.workflow_runs.filter(
      (r) =>
        r.head_sha === sha &&
        (STARTED_BY_MERGE.has(r.event) ||
          (runFromInput && r.id === runFromInput.id))
    );
    runs = [];
    for (const r of mine)
      runs.push(await runAtAttempt(reader, repo, r, options.attempt));
    if (runFromInput && runFromInput.head_sha !== sha) wrong.push(runFromInput);
    const rows = await Promise.all(
      runs.map(async (r) => {
        const { by, note, reads } = await supersededBy(reader, repo, r, runs);
        return { r, by, note, reads, s: by ? PASS : runOk(r) };
      })
    );
    const status = wrong.length > 0 ? FAIL : worst(rows.map((x) => x.s));
    const after = ({ by, note }) => {
      if (by)
        return `, superseded by ${by.id} on ${String(by.head_sha).slice(0, 8)} which succeeded`;
      return note ? `, not superseded: ${note}` : "";
    };
    const text = rows
      .map(
        (row) =>
          `${row.r.name || row.r.path} ${row.r.id} attempt ${row.r.run_attempt}: ${row.r.status === "completed" ? row.r.conclusion : row.r.status}${after(row)}`
      )
      .join("; ");
    const extraReads = [...new Set(rows.flatMap((row) => row.reads))];
    runsLine = line(
      "runs",
      "Every run the merge started",
      runs.length === 0 && wrong.length === 0 ? NA : status,
      wrong.length > 0
        ? `${wrong.length} run(s) answered for another commit: ${wrong.map((w) => `${w.id} on ${String(w.head_sha).slice(0, 8)}`).join(", ")}`
        : runs.length === 0
          ? "no run started for this commit"
          : text,
      ["gh api actions/runs?head_sha", ...extraReads].join(", ")
    );
  } catch (error) {
    runsLine = unreadable(
      "runs",
      "Every run the merge started",
      message(error),
      "gh api actions/runs?head_sha"
    );
  }
  add(runsLine);
  const runsRead = runsLine.status !== UNKNOWN || runs.length > 0;

  const byPath = (p) =>
    runs.filter((r) => r.path === p && r.event !== "workflow_call");
  const newest = (list) =>
    list
      .slice()
      .sort((a, b) =>
        String(b.created_at).localeCompare(String(a.created_at))
      )[0];
  const deployRun =
    runFromInput && runFromInput.path === DEPLOY_WORKFLOW
      ? runs.find((r) => r.id === runFromInput.id) || runFromInput
      : newest(byPath(DEPLOY_WORKFLOW));

  // The deploy run's jobs.
  let jobs = null;
  const deployJobsTitle = "Deploy to Production jobs";
  if (!deployRun) {
    const reason = expect.why.deploy || "no Deploy to Production run";
    if (expect.deploy === false) {
      add(
        line(
          "deploy.jobs",
          deployJobsTitle,
          NA,
          `The merge started no deploy: ${reason}`,
          "deploy.yml paths filter"
        )
      );
    } else if (!runsRead || expect.deploy === null) {
      add(
        unreadable(
          "deploy.jobs",
          deployJobsTitle,
          `could not tell whether a deploy was due: ${reason}`,
          "deploy.yml paths filter"
        )
      );
    } else if (ageMs !== null && ageMs < 15 * 60 * 1000) {
      add(
        line(
          "deploy.jobs",
          deployJobsTitle,
          UNKNOWN,
          `The paths filter matches (${reason}) and no run has started yet, the merge is under 15 minutes old`,
          "gh api actions/runs"
        )
      );
    } else {
      add(
        line(
          "deploy.jobs",
          deployJobsTitle,
          FAIL,
          `The paths filter matches (${reason}) and no Deploy to Production run started`,
          "gh api actions/runs"
        )
      );
    }
  } else {
    add(
      await guarded(
        "deploy.jobs",
        deployJobsTitle,
        "gh api actions/runs/<id>/attempts/<n>/jobs",
        async () => {
          jobs = await jobsOf(reader, repo, deployRun);
          const rows = jobs.map((j) => ({ j, s: jobOk(j) }));
          return line(
            "deploy.jobs",
            deployJobsTitle,
            worst(rows.map((x) => x.s)),
            `run ${deployRun.id} attempt ${deployRun.run_attempt}: ${jobs.map((j) => `${j.name} ${j.conclusion || j.status}`).join(", ")}`,
            "gh api actions/runs/<id>/attempts/<n>/jobs"
          );
        }
      )
    );
  }

  // Did a governed deploy happen in that run?
  const job = (name) => (jobs || []).find((j) => j.name === name);
  const glassops = job("glassops");
  const manual = job("manual");
  let deployed = null;
  let notDeployedWhy = null;
  if (deployRun && jobs) {
    if (glassops && glassops.conclusion === "success") deployed = true;
    else if (manual && manual.conclusion === "success") deployed = true;
    else if (
      glassops &&
      glassops.conclusion === "skipped" &&
      (!manual || manual.conclusion === "skipped")
    ) {
      deployed = false;
      notDeployedWhy =
        "the GlassOps plan found no metadata change, so the glassops job was skipped";
    } else
      deployed =
        glassops &&
        (glassops.conclusion === "failure" ||
          glassops.conclusion === "cancelled")
          ? "failed"
          : null;
  }

  // A skipped job reads pass in the job list, which is right for most jobs. Once a governed
  // deploy happened, the deploy job and the smoke job must have run and passed.
  if (deployed === true) {
    const jobsLine = lines.find((l) => l.id === "deploy.jobs");
    const short = [];
    for (const name of REQUIRED_AFTER_DEPLOY) {
      const j = job(name);
      if (!j) short.push({ s: UNKNOWN, text: `${name} not listed` });
      else if (j.conclusion !== "success")
        short.push({
          s: jobOk(j) === UNKNOWN ? UNKNOWN : FAIL,
          text: `${name} ${j.conclusion || j.status} after a governed deploy`
        });
    }
    if (jobsLine && short.length > 0) {
      jobsLine.status = worst([jobsLine.status, ...short.map((x) => x.s)]);
      jobsLine.evidence += `. Required after a deploy: ${short.map((x) => x.text).join(", ")}`;
    }
  }

  const orgTitles = {
    evidence: "The evidence release files for the run",
    deploy: "The deploy id, with checkOnly false",
    components: "Changed components read back from production",
    status: "Pipeline_Run__c row, status",
    permit: "Pipeline_Run__c row, PERMIT",
    approver: "Pipeline_Run__c row, approver",
    checks: "Pipeline_Run__c row, gate checks",
    tests: "Pipeline_Run__c row, tests",
    total: "The governed total"
  };
  const orgIds = {
    evidence: "evidence",
    deploy: "org.deploy",
    components: "org.components",
    status: "org.row.status",
    permit: "org.row.permit",
    approver: "org.row.approver",
    checks: "org.row.checks",
    tests: "org.row.tests",
    total: "org.total"
  };
  const orgKeys = Object.keys(orgTitles);

  if (!deployRun || deployed === false) {
    const why = !deployRun
      ? expect.deploy === false
        ? `The merge started no deploy: ${expect.why.deploy}`
        : "There is no deploy run to check"
      : `No deploy happened: ${notDeployedWhy}`;
    const changedPackages = files.some((f) =>
      /^(packages\/|sfdx-project\.json$)/.test(f.filename)
    );
    const status =
      !deployRun && expect.deploy !== false
        ? UNKNOWN
        : deployed === false && changedPackages
          ? UNKNOWN
          : NA;
    for (const key of orgKeys) {
      add(
        line(
          orgIds[key],
          orgTitles[key],
          status,
          status === UNKNOWN
            ? `${why}, and it cannot be told whether one was due`
            : why,
          "deploy.yml paths filter"
        )
      );
    }
  } else if (deployed === null || !jobs) {
    for (const key of orgKeys) {
      add(
        unreadable(
          orgIds[key],
          orgTitles[key],
          "the deploy jobs could not be read or recognised",
          "gh api jobs"
        )
      );
    }
  } else {
    await orgLines({
      options,
      reader,
      org,
      add,
      repo,
      sha,
      deployRun,
      deployed,
      files,
      filesComplete,
      ageMs,
      orgTitles,
      orgIds
    });
  }

  // The site: published by the deploy run's own site job, or by a Static Site run of its own.
  const siteBuildTitle = "The site build and publish";
  const siteLiveTitle = "The live page";
  const siteRuns = byPath(SITE_WORKFLOW);
  const siteJobsInDeploy = (jobs || []).filter((j) => /^site \//.test(j.name));
  const siteDue =
    deployed === true || deployed === "failed" || expect.site === true;
  const noDeployDue = expect.deploy === false || deployed === false;
  if (!siteDue && expect.site === false && noDeployDue) {
    add(
      line(
        "site.build",
        siteBuildTitle,
        NA,
        `No site build is due: no deploy ran and the site filter did not match (${expect.why.site})`,
        "site.yml paths filter"
      )
    );
    add(
      line(
        "site.live",
        siteLiveTitle,
        NA,
        "No site build is due, so the live page is not tied to this merge",
        "site.yml paths filter"
      )
    );
  } else if (!siteDue) {
    add(
      unreadable(
        "site.build",
        siteBuildTitle,
        "could not tell whether a site build was due",
        "site.yml paths filter"
      )
    );
    add(
      unreadable(
        "site.live",
        siteLiveTitle,
        "could not tell whether a site build was due",
        "site.yml paths filter"
      )
    );
  } else {
    const siteBuild = await guarded(
      "site.build",
      siteBuildTitle,
      "gh api site runs and jobs",
      async () => {
        const evidence = [];
        const verdicts = [];
        const published = (jobList, label) => {
          const build = jobList.find((j) => /Build and deploy$/.test(j.name));
          const smoke = jobList.find((j) =>
            /Smoke the deployed site$/.test(j.name)
          );
          if (!build)
            return { s: UNKNOWN, text: `${label}: no Build and deploy job` };
          const step = (build.steps || []).find(
            (st) => st.name === "Deploy to Cloudflare Pages"
          );
          const buildS = jobOk(build);
          const text = `${label}: build ${build.conclusion}, publish step ${step ? step.conclusion : "not listed"}, smoke ${smoke ? smoke.conclusion : "not listed"}`;
          if (buildS === FAIL || (smoke && jobOk(smoke) === FAIL))
            return { s: FAIL, text };
          if (
            build.conclusion !== "success" ||
            !step ||
            step.conclusion !== "success"
          ) {
            return {
              s: step || build.conclusion === "skipped" ? FAIL : UNKNOWN,
              text
            };
          }
          if (!smoke || smoke.conclusion !== "success") {
            return {
              s: smoke && smoke.conclusion === "skipped" ? FAIL : UNKNOWN,
              text
            };
          }
          return { s: PASS, text };
        };
        if (
          siteJobsInDeploy.length > 0 &&
          siteJobsInDeploy.some((j) => j.conclusion !== "skipped")
        ) {
          const r = published(
            siteJobsInDeploy,
            `deploy run ${deployRun.id} site jobs`
          );
          verdicts.push(r.s);
          evidence.push(r.text);
        }
        const standalone = siteRuns.filter(
          (r) => r.event === "push" || r.event === "workflow_dispatch"
        );
        for (const run of standalone) {
          if (runOk(run) === UNKNOWN && run.status !== "completed") {
            verdicts.push(UNKNOWN);
            evidence.push(`site run ${run.id} is ${run.status}`);
            continue;
          }
          const sjobs = await jobsOf(reader, repo, run);
          // A push that changes packages/ leaves the build to Deploy to Production (the order
          // job in site.yml). That run published nothing by design, so it gives no verdict,
          // and the deploy run's own site jobs must carry the line.
          const order = sjobs.find((j) =>
            /Build now or after the deploy$/.test(j.name)
          );
          const build = sjobs.find((j) => /Build and deploy$/.test(j.name));
          if (
            order &&
            order.conclusion === "success" &&
            build &&
            build.conclusion === "skipped"
          ) {
            evidence.push(
              `site run ${run.id} attempt ${run.run_attempt} left the build to the deploy run`
            );
            continue;
          }
          const r = published(
            sjobs,
            `site run ${run.id} attempt ${run.run_attempt}`
          );
          verdicts.push(r.s);
          evidence.push(r.text);
        }
        if (verdicts.length === 0) {
          evidence.push(
            deployRun
              ? `the deploy run's site job was ${(job("site") || {}).conclusion || "absent"} and no Static Site run started for this commit`
              : "no Static Site run started for this commit"
          );
          return line(
            "site.build",
            siteBuildTitle,
            FAIL,
            evidence.join("; "),
            "gh api actions/runs, jobs"
          );
        }
        // Any publish that succeeded counts. Otherwise the worst result stands.
        const status = verdicts.includes(PASS) ? PASS : worst(verdicts);
        return line(
          "site.build",
          siteBuildTitle,
          status,
          evidence.join("; "),
          "gh api actions/runs, jobs"
        );
      }
    );
    add(siteBuild);

    add(
      await guarded(
        "site.live",
        siteLiveTitle,
        `fetch ${options.siteUrl}`,
        async () => {
          const page = await reader.fetchText(options.siteUrl);
          if (page.status !== 200)
            throw new Error(`the page answered ${page.status}`);
          const m = String(page.text).match(
            /<script type="application\/json" id="site-data">([\s\S]*?)<\/script>/
          );
          if (!m) throw new Error("the page has no site-data block");
          const data = JSON.parse(m[1]);
          const live = data && data.build && data.build.commit;
          if (typeof live !== "string" || !/^[0-9a-f]{40}$/.test(live))
            throw new Error("the page names no build commit");
          if (data.build.fixture === true) {
            return line(
              "site.live",
              siteLiveTitle,
              FAIL,
              `the live page is a fixture build with sample data (commit ${live.slice(0, 8)})`,
              `fetch ${options.siteUrl}`
            );
          }
          let relation;
          if (live === sha) relation = "identical";
          else {
            const cmp = await reader.ghJson(
              `repos/${repo}/compare/${sha}...${live}`
            );
            relation = cmp && cmp.status;
          }
          if (relation === "identical" || relation === "ahead") {
            const same = relation === "identical";
            return line(
              "site.live",
              siteLiveTitle,
              PASS,
              `the live page was built from ${live.slice(0, 8)}, which ${same ? "is" : "contains"} ${sha.slice(0, 8)}`,
              `fetch ${options.siteUrl}, gh api compare`
            );
          }
          if (relation === "behind" || relation === "diverged") {
            return line(
              "site.live",
              siteLiveTitle,
              FAIL,
              `the live page was built from ${live.slice(0, 8)}, which does not contain ${sha.slice(0, 8)} (${relation})`,
              `fetch ${options.siteUrl}, gh api compare`
            );
          }
          throw new Error(
            `the compare answer was not recognised (${relation})`
          );
        }
      )
    );
  }

  return finish(options, lines, reader);
}

async function orgLines(ctx) {
  const {
    options,
    reader,
    org,
    add,
    repo,
    sha,
    deployRun,
    deployed,
    files,
    ageMs,
    orgTitles,
    orgIds
  } = ctx;
  const runId = String(deployRun.id);
  const make = (key, status, evidence, source) =>
    line(orgIds[key], orgTitles[key], status, evidence, source);

  // The evidence release files.
  let evidence = { files: {}, problems: ["not read"] };
  add(
    await guarded(
      orgIds.evidence,
      orgTitles.evidence,
      "release governance-evidence",
      async () => {
        evidence = await readEvidence(reader, repo, runId);
        const have = Object.keys(evidence.files);
        const missing = EVIDENCE_PARTS.filter((p) => !have.includes(p));
        const permit = evidence.files.permit;
        const problems = [];
        if (deployed === "failed" && missing.length === EVIDENCE_PARTS.length) {
          return make(
            "evidence",
            FAIL,
            "the deploy job failed and the release holds no evidence files for it",
            "release governance-evidence"
          );
        }
        if (permit) {
          if (permit.allow !== true)
            problems.push("the PERMIT does not allow the deploy");
          if (permit.commit !== sha)
            problems.push(
              `the PERMIT commit ${String(permit.commit).slice(0, 8)} is not ${sha.slice(0, 8)}`
            );
          if (!permitApprover(permit))
            problems.push("the PERMIT names no approver");
          const bad = (permit.checks || []).filter((c) =>
            BAD_OUTCOMES.has(c.outcome)
          );
          if (bad.length > 0)
            problems.push(`PERMIT check ${bad[0].rule} is ${bad[0].outcome}`);
        }
        if (evidence.files.verify && evidence.files.verify.status !== "pass") {
          problems.push(`the verify step is ${evidence.files.verify.status}`);
        }
        for (const part of ["gate", "validate"]) {
          const file = evidence.files[part];
          if (file && file.status !== "pass")
            problems.push(`the ${part} step is ${file.status}`);
        }
        if (permit)
          problems.push(...crossLinkProblems(evidence.files, options));
        if (problems.length > 0)
          return make(
            "evidence",
            FAIL,
            problems.join("; "),
            "release governance-evidence"
          );
        if (missing.length > 0) {
          return make(
            "evidence",
            UNKNOWN,
            `missing or unreadable: ${missing.join(", ")} (${evidence.problems.join("; ")})`,
            "release governance-evidence"
          );
        }
        return make(
          "evidence",
          PASS,
          `${runId}-permit, gate, validate and verify files all read. PERMIT ${permit.id} allows, commit ${sha.slice(0, 8)}, approver ${permitApprover(permit)}, verify ${evidence.files.verify.status}`,
          "release governance-evidence"
        );
      }
    )
  );
  const permit = evidence.files.permit;
  const verifyFile = evidence.files.verify;
  const facts = (verifyFile && verifyFile.facts) || {};

  // The deploy id with checkOnly false.
  add(
    await guarded(
      orgIds.deploy,
      orgTitles.deploy,
      "verify.json, DeployRequest query",
      async () => {
        const id = facts["verify.deploy_id"];
        if (typeof id !== "string" || !/^0Af[A-Za-z0-9]{12,15}$/.test(id)) {
          throw new Error("the verify file holds no deploy id");
        }
        if (facts["verify.check_only"] === true) {
          return make(
            "deploy",
            FAIL,
            `deploy ${id} was a check only deploy, so nothing reached production (verify file)`,
            "verify.json"
          );
        }
        if (facts["verify.check_only"] !== false)
          throw new Error(
            "the verify file does not say whether the deploy was check only"
          );
        if (facts["verify.commit"] && facts["verify.commit"] !== sha) {
          return make(
            "deploy",
            FAIL,
            `the verify file is for commit ${String(facts["verify.commit"]).slice(0, 8)}, not ${sha.slice(0, 8)}`,
            "verify.json"
          );
        }
        const rows = await org.query(
          `SELECT Id, Status, CheckOnly, NumberComponentsDeployed, NumberComponentsTotal FROM DeployRequest WHERE Id = ${soqlQuote(id)}`,
          true
        );
        if (rows.length === 0) {
          const old = ageMs !== null && ageMs > 25 * DAY_MS;
          return make(
            "deploy",
            old ? UNKNOWN : FAIL,
            `production holds no deploy request ${id}${old ? ", and the merge is old enough that Salesforce may have dropped it" : ""}`,
            "DeployRequest query"
          );
        }
        const r = rows[0];
        if (r.CheckOnly !== false) {
          return make(
            "deploy",
            r.CheckOnly === true ? FAIL : UNKNOWN,
            `DeployRequest ${id} has CheckOnly ${r.CheckOnly}`,
            "DeployRequest query"
          );
        }
        if (r.Status !== "Succeeded") {
          return make(
            "deploy",
            r.Status === "Failed" || r.Status === "Canceled" ? FAIL : UNKNOWN,
            `DeployRequest ${id} is ${r.Status}`,
            "DeployRequest query"
          );
        }
        return make(
          "deploy",
          PASS,
          `deploy ${id}: Succeeded, CheckOnly false, ${r.NumberComponentsDeployed} of ${r.NumberComponentsTotal} components, verify file agrees`,
          "verify.json, DeployRequest query"
        );
      }
    )
  );

  // The changed components, read back from production.
  add(
    await guarded(
      orgIds.components,
      orgTitles.components,
      "Tooling API queries, commit files",
      async () => {
        if (!ctx.filesComplete)
          throw new Error(
            "the commit lists 300 files or more, so the list may be cut off"
          );
        const groups = classify(files);
        const total =
          groups.classes.length +
          groups.triggers.length +
          groups.lwc.length +
          groups.other.length;
        if (total === 0) {
          return make(
            "components",
            NA,
            "the merge changed no component under packages",
            "commit files"
          );
        }
        const checked = [];
        const bad = [];
        const superseded = [];
        const read = async (items, key, soql, pick, tooling) => {
          if (items.length === 0) return;
          const names = [...new Set(items.map((i) => i.name))];
          const rows = await org.query(soql(names), tooling);
          for (const item of items) {
            const body = await reader.ghRaw(
              `repos/${repo}/contents/${item.file}?ref=${sha}`
            );
            const prod = rows.find((r) => pick(r, item));
            if (!prod) {
              bad.push(`${item.file} is not in production`);
              continue;
            }
            const text = prod.Body !== undefined ? prod.Body : prod.Source;
            if (normalise(text) === normalise(body)) {
              checked.push(item.file);
              continue;
            }
            // A later release may have replaced this file. Production then holds the version main
            // carries now, which differs from the one this merge brought.
            let current = null;
            try {
              current = await reader.ghRaw(
                `repos/${repo}/contents/${item.file}?ref=${options.branch}`
              );
            } catch {
              current = null;
            }
            if (
              current !== null &&
              normalise(current) !== normalise(body) &&
              normalise(text) === normalise(current)
            ) {
              checked.push(item.file);
              superseded.push(item.file);
            } else {
              bad.push(
                `${item.file} matches neither this merge's version nor the one on ${options.branch}`
              );
            }
          }
        };
        const inList = (names) => names.map(soqlQuote).join(", ");
        await read(
          groups.classes,
          "classes",
          (n) =>
            `SELECT Name, Body FROM ApexClass WHERE Name IN (${inList(n)})`,
          (r, i) => r.Name === i.name,
          true
        );
        await read(
          groups.triggers,
          "triggers",
          (n) =>
            `SELECT Name, Body FROM ApexTrigger WHERE Name IN (${inList(n)})`,
          (r, i) => r.Name === i.name,
          true
        );
        await read(
          groups.lwc,
          "lwc",
          (n) =>
            `SELECT FilePath, Source FROM LightningComponentResource WHERE LightningComponentBundle.DeveloperName IN (${inList(n)})`,
          (r, i) => r.FilePath === i.path,
          true
        );
        const bundles = new Set(groups.lwc.map((i) => i.name));
        const unread = groups.other.map((o) => `${o.file} (${o.why})`);
        const summary = `${checked.length} file(s) in ${groups.classes.length + groups.triggers.length} Apex and ${bundles.size} LWC bundle(s) match production${superseded.length > 0 ? `, ${superseded.length} of them replaced since by a later change and equal to ${options.branch}` : ""}`;
        if (bad.length > 0)
          return make(
            "components",
            FAIL,
            `${bad.join("; ")}. ${summary}`,
            "Tooling API queries"
          );
        if (checked.length === 0) {
          return make(
            "components",
            UNKNOWN,
            `no changed Apex or LWC file was found to compare. ${unread.length} other file(s) cannot be read back by this tool`,
            "Tooling API queries"
          );
        }
        if (unread.length > 0) {
          // Other metadata types are not compared here. The deploy's own component list is the
          // only cover for them, so it must say every plan member was deployed.
          const missing = facts["verify.members_missing"];
          const covered =
            Array.isArray(missing) &&
            missing.length === 0 &&
            Number.isInteger(facts["verify.plan_members"]) &&
            facts["verify.component_successes"] ===
              facts["verify.plan_members"];
          const note = `${unread.length} file(s) of other types were not compared, such as ${unread[0]}`;
          if (!covered)
            return make(
              "components",
              UNKNOWN,
              `${summary}. ${note}, and the verify file does not show every plan member deployed`,
              "Tooling API queries"
            );
          return make(
            "components",
            PASS,
            `${summary}. ${note}. The verify file lists all ${facts["verify.plan_members"]} plan members as deployed successes, which is the only cover for those`,
            "Tooling API queries, verify.json"
          );
        }
        return make(
          "components",
          PASS,
          summary,
          "Tooling API queries, commit files"
        );
      }
    )
  );

  // The Pipeline_Run__c row.
  let row = null;
  let rowError = null;
  try {
    const rows = await org.query(
      `SELECT Run_Key__c, Workflow__c, Status__c, Run_Id__c, Commit_Sha__c, Permit_Id__c, Approver__c, Gate_Checks__c, Tests_Run__c, Tests_Passed__c, Org_Coverage__c FROM Pipeline_Run__c WHERE Run_Key__c = ${soqlQuote(`deploy:${runId}`)}`,
      false
    );
    row = rows[0] || null;
    if (!row) rowError = "none";
  } catch (error) {
    rowError = message(error);
  }
  const rowLine = async (key, source, fn) => {
    if (rowError && rowError !== "none") {
      return add(unreadable(orgIds[key], orgTitles[key], rowError, source));
    }
    if (rowError === "none") {
      return add(
        make(
          key,
          FAIL,
          `production holds no Pipeline_Run__c row deploy:${runId}, so the run was not recorded`,
          source
        )
      );
    }
    return add(
      await guarded(orgIds[key], orgTitles[key], source, () => fn(row))
    );
  };
  const src = "Pipeline_Run__c query";

  await rowLine("status", src, async (r) => {
    if (r.Commit_Sha__c && r.Commit_Sha__c !== sha) {
      return make(
        "status",
        FAIL,
        `the row is for commit ${String(r.Commit_Sha__c).slice(0, 8)}, not ${sha.slice(0, 8)}`,
        src
      );
    }
    if (r.Status__c === "Success") {
      return make(
        "status",
        PASS,
        `row deploy:${runId} is Success${r.Commit_Sha__c ? ` on ${r.Commit_Sha__c.slice(0, 8)}` : ""}`,
        src
      );
    }
    if (r.Status__c === "Failure")
      return make("status", FAIL, `row deploy:${runId} is Failure`, src);
    throw new Error(
      `the status ${JSON.stringify(r.Status__c)} is not recognised`
    );
  });

  await rowLine("permit", src, async (r) => {
    if (!r.Permit_Id__c)
      return make(
        "permit",
        FAIL,
        "the row holds no PERMIT id, so it is not a governed deploy",
        src
      );
    if (!permit || !permit.id)
      throw new Error("the PERMIT file could not be read to compare");
    if (r.Permit_Id__c !== permit.id)
      return make(
        "permit",
        FAIL,
        `the row PERMIT ${r.Permit_Id__c} differs from the signed PERMIT ${permit.id}`,
        src
      );
    return make(
      "permit",
      PASS,
      `row PERMIT ${r.Permit_Id__c} equals the PERMIT in the evidence release`,
      src
    );
  });

  await rowLine("approver", src, async (r) => {
    const approver =
      typeof r.Approver__c === "string" ? r.Approver__c.trim() : "";
    if (!approver)
      return make("approver", FAIL, "the row records no approver", src);
    if (!permit)
      throw new Error("the PERMIT file could not be read to compare");
    const signed = permitApprover(permit);
    if (!signed)
      return make(
        "approver",
        FAIL,
        `the row names ${approver} but the signed PERMIT names no approver`,
        src
      );
    if (signed !== approver)
      return make(
        "approver",
        FAIL,
        `the row names ${approver}, the PERMIT names ${signed}`,
        src
      );
    return make(
      "approver",
      PASS,
      `approver ${approver} on the row and the PERMIT`,
      src
    );
  });

  await rowLine("checks", src, async (r) => {
    let checks;
    try {
      checks = JSON.parse(r.Gate_Checks__c);
    } catch {
      if (!r.Gate_Checks__c)
        return make("checks", FAIL, "the row records no gate checks", src);
      throw new Error("the gate checks are not JSON");
    }
    if (!Array.isArray(checks) || checks.length === 0)
      return make("checks", FAIL, "the row records no gate checks", src);
    const outcomes = checks.map((c) => c && c.outcome);
    if (outcomes.some((o) => BAD_OUTCOMES.has(o))) {
      const c = checks.find((x) => BAD_OUTCOMES.has(x.outcome));
      return make("checks", FAIL, `check ${c.rule} is ${c.outcome}`, src);
    }
    const strange = checks.filter((c) => !c || !CHECK_OUTCOMES.has(c.outcome));
    if (strange.length > 0)
      throw new Error(
        `unrecognised outcome ${JSON.stringify(strange[0] && strange[0].outcome)} for ${strange[0] && strange[0].rule}`
      );
    if (!permit || !Array.isArray(permit.checks))
      throw new Error("the PERMIT checks could not be read to compare");
    const key = (c) => `${c.rule}=${c.outcome}`;
    const a = checks.map(key).sort().join("|");
    const b = permit.checks.map(key).sort().join("|");
    if (a !== b)
      return make(
        "checks",
        FAIL,
        "the row checks differ from the signed PERMIT checks",
        src
      );
    const tally = {};
    for (const o of outcomes) tally[o] = (tally[o] || 0) + 1;
    return make(
      "checks",
      PASS,
      `${checks.length} checks equal the PERMIT (${Object.entries(tally)
        .map(([k, v]) => `${v} ${k}`)
        .join(", ")})`,
      src
    );
  });

  await rowLine("tests", src, async (r) => {
    const ran = r.Tests_Run__c;
    const passed = r.Tests_Passed__c;
    if (
      ran === null ||
      ran === undefined ||
      passed === null ||
      passed === undefined
    ) {
      if (
        facts["verify.deploy_quick"] === true &&
        facts["verify.tests_total"] === 0
      ) {
        throw new Error(
          "the row holds no test figures and the quick deploy reused an earlier validation, so the figures are not recorded here"
        );
      }
      throw new Error("the row holds no test figures");
    }
    if (typeof ran !== "number" || typeof passed !== "number")
      throw new Error("the test figures are not numbers");
    if (ran === 0) throw new Error("the row records zero tests run");
    if (passed < ran)
      return make("tests", FAIL, `${passed} of ${ran} tests passed`, src);
    if (passed > ran)
      throw new Error(`${passed} passed is more than the ${ran} run`);
    return make(
      "tests",
      PASS,
      `${passed} of ${ran} tests passed${typeof r.Org_Coverage__c === "number" ? `, org coverage ${r.Org_Coverage__c}%` : ""}`,
      src
    );
  });

  // The governed total.
  add(
    await guarded(
      orgIds.total,
      orgTitles.total,
      "Usage_Counter__c and Pipeline_Run__c queries",
      async () => {
        const sums = await org.query(
          "SELECT SUM(Count__c) total FROM Usage_Counter__c WHERE Kind__c = 'Glassops_Deploy'",
          false
        );
        const counted = await org.query(
          "SELECT COUNT(Id) n FROM Pipeline_Run__c WHERE Workflow__c = 'deploy' AND Permit_Id__c != null",
          false
        );
        const total = sums[0] && sums[0].total;
        const n = counted[0] && counted[0].n;
        if (typeof total !== "number" || typeof n !== "number")
          throw new Error("the counter answer had no numbers");
        if (total < n)
          return make(
            "total",
            FAIL,
            `the governed total ${total} is below the ${n} governed rows held, so a deploy was not counted`,
            "Usage_Counter__c, Pipeline_Run__c"
          );
        if (total < 1)
          return make(
            "total",
            FAIL,
            "the governed total is zero after a governed deploy",
            "Usage_Counter__c"
          );
        return make(
          "total",
          PASS,
          `governed total ${total}, at least the ${n} governed rows held`,
          "Usage_Counter__c, Pipeline_Run__c"
        );
      }
    )
  );
}

// ---------------------------------------------------------------------------------------------
// The result

function verdictOf(lines) {
  const counted = lines.filter((l) => l.status !== NA);
  if (counted.some((l) => l.status === FAIL)) return FAIL;
  if (counted.length === 0 || counted.some((l) => l.status === UNKNOWN))
    return UNKNOWN;
  return PASS;
}

function finish(options, lines, reader) {
  return {
    target: options.target,
    repo: options.repo,
    verdict: verdictOf(lines),
    lines,
    reads: reader.stats()
  };
}

function formatTable(result) {
  const out = [`Release check for ${result.target}`];
  for (const l of result.lines) {
    out.push(
      `${l.status.toUpperCase().padEnd(15)} ${l.id.padEnd(15)} ${l.title}`
    );
    out.push(`${" ".repeat(31)}${l.evidence} (${l.source})`);
  }
  const r = result.reads;
  out.push(`Verdict: ${result.verdict.toUpperCase()}`);
  out.push(
    `Reads: ${r.gh} gh, ${r.fetch} fetch, ${r.sf} sf commands, ${r.sfApi} Salesforce API requests (queries and the reserve check)`
  );
  return out.join("\n");
}

const EXIT = { pass: 0, fail: 1, unknown: 2 };

async function main(argv, deps = {}) {
  const log = deps.log || console.log;
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    log(`Not run: ${error.message}`);
    return 3;
  }
  let reader = deps.reader || createReader({ targetOrg: options.targetOrg });
  if (options.record) reader = recordingReader(reader, options.expectOrgId);
  const result = await verify(options, reader, deps.now);
  if (options.record)
    fs.writeFileSync(
      options.record,
      `${JSON.stringify(reader.dump(), null, 2)}\n`
    );
  log(options.json ? JSON.stringify(result, null, 2) : formatTable(result));
  return EXIT[result.verdict];
}

module.exports = {
  PASS,
  FAIL,
  UNKNOWN,
  NA,
  DEFAULTS,
  UsageError,
  parseArgs,
  parsePushPaths,
  globToRegExp,
  classify,
  verify,
  verdictOf,
  formatTable,
  createReader,
  fixtureReader,
  recordingReader,
  sanitise,
  main
};

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
      console.error(`verify-release could not run: ${message(error)}`);
      process.exit(3);
    }
  );
}

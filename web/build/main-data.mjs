/**
 * Places the results of a signed read of the default branch where `node build/build.mjs --read`
 * reads them, so the main site build needs no Salesforce login of its own.
 *
 *   node build/main-data.mjs place --read <dir>
 *
 * <dir> holds the statement, op.site-export.results.json, and the read's output folder,
 * op.site-export.out. Run it only after `glassops evidence verify-results` has passed, because
 * nothing here checks a signature. It checks that the statement is for a read of main made for
 * this run, commit and event, that every file is a plain file, and that the snapshot holds no
 * item that is unverified or not public and no past role without an item. Then it writes
 * web/.data and
 * web/functions/_generated/resume-snapshot.json. It removes those files from an earlier run
 * before it checks anything. Any miss exits 1, names the check that failed and writes nothing.
 *
 * The build job may have switched to an older commit of main first (build/use-commit.mjs). So
 * the commit of the run comes from GITHUB_SHA, the commit being built from BUILD_SHA, and
 * neither from the checkout. The read is made at the run's own commit, so it can carry keys an
 * older commit does not know yet. Those are dropped before the checks, and only for that build.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  MAX_RESULTS_BYTES,
  SIGNED_RESULTS,
  fileProblem,
  linkOnPath,
  readChecked,
  writeChecked
} from "./preview-data.mjs";
import { STATEMENT_NAME, MAX_STATEMENT_BYTES } from "./verify-read.mjs";
import { checkSnapshot, itemKeys } from "./export.mjs";
import { WEB_DIR } from "./site-plugin.mjs";

export const STATEMENT_SCHEMA = "glassops.op-results/v2";
const BRANCH = "main";
const RESULT_KEYS = ["orgId", "readAt", "results", "snapshot", "version"];
const SHA = /^[0-9a-f]{40}$/;
const WHOLE = /^[1-9][0-9]{0,11}$/;
const ISO_TIME =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-](\d{2}):(\d{2}))$/;
/**
 * Every key the snapshot contract gives `owner`, which is me, and a role, as
 * ResumeSnapshotService.toContract writes them and normalizeSnapshot orders them. checkSnapshot
 * already refuses an item key the contract does not name.
 */
const OWNER_KEYS = ["name", "currentEmployer"];
const ROLE_KEYS = ["id", "employer", "title", "start", "end", "current"];
/** The manifest is last, so a write that stops part way leaves nothing the build will take. */
const DESTINATIONS = [
  ".data/reads.json",
  "functions/_generated/resume-snapshot.json",
  ".data/manifest.json"
];

const isPlainObject = (value) =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

class Miss extends Error {
  constructor(check, problem) {
    super(`The signed read failed the ${check} check: ${problem}`);
    this.check = check;
  }
}

function require_(ok, check, problem) {
  if (!ok) throw new Miss(check, problem);
}

function wholeNumber(value) {
  const text =
    typeof value === "number" && Number.isSafeInteger(value)
      ? String(value)
      : value;
  return typeof text === "string" && WHOLE.test(text) ? text : null;
}

/** The output folder must be a real folder that holds the results file and nothing else. */
function checkFolder(folder) {
  const stat = fs.lstatSync(folder, { throwIfNoEntry: false });
  require_(stat, "plain files", `${folder} is missing.`);
  require_(!stat.isSymbolicLink(), "plain files", `${folder} is a link.`);
  require_(stat.isDirectory(), "plain files", `${folder} is not a folder.`);
  const results = path.basename(SIGNED_RESULTS);
  const extra = fs
    .readdirSync(folder)
    .filter((name) => name !== results).length;
  require_(
    !extra,
    "output folder",
    `The output folder holds ${extra} entries besides ${results}.`
  );
  const problem = fileProblem(path.join(folder, results), {
    max: MAX_RESULTS_BYTES
  });
  require_(!problem, "plain files", problem);
}

/**
 * Removes what an earlier place wrote, so a refused read leaves nothing for --read to build from.
 * Each file is named exactly. Nothing is removed through a linked folder, and the destination
 * check refuses that folder later.
 */
function removeEarlier(web) {
  // The manifest goes first, because --read takes nothing without it.
  for (const relative of [...DESTINATIONS].reverse()) {
    if (linkOnPath(web, path.dirname(relative))) continue;
    const file = path.join(web, relative);
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (stat && !stat.isDirectory()) fs.unlinkSync(file);
  }
}

/** True for an ISO time whose date and clock exist. Date.parse would take 30 February. */
function isRealTime(text) {
  const parts = typeof text === "string" ? ISO_TIME.exec(text) : null;
  if (!parts) return false;
  const [year, month, day, hour, minute, second, zoneHour, zoneMinute] = parts
    .slice(1)
    .map((part) => Number(part || 0));
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day &&
    hour <= 23 &&
    minute <= 59 &&
    second <= 59 &&
    zoneHour <= 23 &&
    zoneMinute <= 59
  );
}

function readJson(dir, relative, max, check) {
  let bytes;
  try {
    bytes = readChecked(dir, relative, max);
  } catch (error) {
    throw new Miss("plain files", error.message);
  }
  try {
    return JSON.parse(bytes.toString("utf8"));
  } catch (error) {
    // The parser's message quotes the text, which may be resume text, so it is not repeated.
    throw new Miss(check, `${path.basename(relative)} is not JSON.`);
  }
}

/** Throws a Miss when the statement is not a read of main made for this run. */
export function checkStatement(statement, env) {
  const runId = wholeNumber(env.GITHUB_RUN_ID);
  const attempt = wholeNumber(env.GITHUB_RUN_ATTEMPT);
  const commit = env.GITHUB_SHA;
  const event = env.GITHUB_EVENT_NAME;
  require_(
    runId && attempt,
    "environment",
    "GITHUB_RUN_ID and GITHUB_RUN_ATTEMPT are not set to whole numbers."
  );
  require_(
    SHA.test(commit || ""),
    "environment",
    "GITHUB_SHA is not a full commit SHA."
  );
  require_(event, "environment", "GITHUB_EVENT_NAME is not set.");

  require_(
    isPlainObject(statement),
    "statement",
    "The statement is not a JSON object."
  );
  require_(
    statement.schema === STATEMENT_SCHEMA,
    "default branch",
    `The statement is not ${STATEMENT_SCHEMA}.`
  );
  require_(
    !("pull_request" in statement),
    "default branch",
    "The statement is for a pull request."
  );
  const branch = statement.default_branch;
  require_(
    isPlainObject(branch),
    "default branch",
    "The statement has no default_branch block."
  );
  require_(
    branch.name === BRANCH,
    "branch",
    `The statement is not for branch ${BRANCH}.`
  );
  require_(
    branch.commit === commit,
    "commit",
    "The statement is for another commit than this run's GITHUB_SHA."
  );
  require_(
    branch.event === event,
    "event",
    `The statement is for another event than ${event}.`
  );

  const run = statement.run;
  require_(isPlainObject(run), "run id", "The statement has no run block.");
  require_(
    wholeNumber(run.id) === runId,
    "run id",
    `The statement is not for run ${runId}.`
  );
  // A rerun of only the failed jobs raises the build's attempt, while the read keeps the one it
  // ran in. That read is still this run's own, so any attempt up to the current one passes.
  const readAttempt = wholeNumber(run.attempt);
  require_(
    readAttempt && Number(readAttempt) <= Number(attempt),
    "run attempt",
    `The statement's attempt is not from 1 to ${attempt}.`
  );
}

/** The value with only the allowed keys, or the value itself when it is not a plain object. */
function onlyKeys(value, allowed) {
  if (!isPlainObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value).filter(([key]) => allowed.includes(key))
  );
}

/**
 * The results as an older commit of main knows them. A change that adds a key to the snapshot
 * can wait for its deploy while the schedule builds the commit before it, and that commit has no
 * use for the key. Every value it does know still goes through the checks. On 2026-12-29 a
 * scheduled build failed because three new project keys were refused here.
 */
function forOlderCommit(results) {
  const snapshot = isPlainObject(results) ? results.snapshot : null;
  if (!isPlainObject(snapshot)) return results;
  const each = (list, trim) => (Array.isArray(list) ? list.map(trim) : list);
  return {
    ...results,
    snapshot: {
      ...snapshot,
      owner: onlyKeys(snapshot.owner, OWNER_KEYS),
      roles: each(snapshot.roles, (role) => onlyKeys(role, ROLE_KEYS)),
      items: each(snapshot.items, (item) =>
        isPlainObject(item) ? onlyKeys(item, itemKeys(item.type)) : item
      )
    }
  };
}

/** Throws a Miss unless the results have exactly the agreed keys and only public, verified items. */
export function checkResults(results) {
  require_(
    isPlainObject(results),
    "results keys",
    "The results are not a JSON object."
  );
  const keys = Object.keys(results).sort();
  require_(
    keys.join() === RESULT_KEYS.join(),
    "results keys",
    `The results must have exactly ${RESULT_KEYS.join(", ")}.`
  );
  require_(results.version === 1, "results keys", "version is not 1.");
  require_(
    typeof results.orgId === "string" && results.orgId,
    "results keys",
    "orgId is not text."
  );
  require_(
    isRealTime(results.readAt),
    "results keys",
    "readAt is not a real ISO date and time."
  );
  require_(
    isPlainObject(results.results),
    "results keys",
    "results is not an object of reads."
  );
  require_(
    Object.keys(results.results).length > 0,
    "results keys",
    "results holds 0 reads."
  );

  const snapshot = results.snapshot;
  require_(
    isPlainObject(snapshot) && Array.isArray(snapshot.items),
    "snapshot",
    "The snapshot has no list of items."
  );
  const held = snapshot.items.filter(
    (item) => !item || item.verified !== true || item.visibility !== "public"
  ).length;
  require_(
    !held,
    "snapshot",
    `The snapshot holds ${held} items that are not verified and public.`
  );
  // The read drops a past role once no kept item names it, so one still here means it did not.
  const named = new Set(snapshot.items.map((item) => item.roleId));
  const roles = Array.isArray(snapshot.roles) ? snapshot.roles : [];
  const stray = roles.filter(
    (role) => !role || (role.current !== true && !named.has(role.id))
  ).length;
  require_(
    !stray,
    "snapshot",
    `The snapshot holds ${stray} roles that are not current and have no item.`
  );
  // A key the contract does not name, such as a phone number, would reach the written snapshot.
  const extraKeys = (value, allowed) =>
    isPlainObject(value)
      ? Object.keys(value).filter((key) => !allowed.includes(key)).length
      : 0;
  const unnamed = roles.reduce(
    (count, role) => count + extraKeys(role, ROLE_KEYS),
    extraKeys(snapshot.owner, OWNER_KEYS)
  );
  require_(
    !unnamed,
    "snapshot",
    `The snapshot's owner and roles hold ${unnamed} keys the contract does not name.`
  );
  // Only a count, because a problem can quote an id and the build log is public.
  const problems = checkSnapshot(snapshot).length;
  require_(
    !problems,
    "snapshot",
    `The snapshot breaks its contract in ${problems} places.`
  );
}

/** Why a destination cannot be written, or null. Every one is checked before any is written. */
function destinationProblem(web, relative) {
  const link = linkOnPath(web, path.dirname(relative));
  if (link) return `${link} is a link.`;
  let folder = web;
  for (const part of path.dirname(relative).split("/")) {
    folder = path.join(folder, part);
    const stat = fs.lstatSync(folder, { throwIfNoEntry: false });
    if (stat && !stat.isDirectory()) return `${folder} is not a folder.`;
  }
  return fileProblem(path.join(web, relative), {
    allowMissing: true,
    max: Infinity
  });
}

/**
 * The place command as a function. It first removes what an earlier place wrote, then throws
 * with the failed check's name, having written nothing.
 * @returns {{ reads: number, commit: string }}
 */
export function place({ read, env = process.env, web = WEB_DIR }) {
  removeEarlier(web);
  require_(read, "arguments", "place needs --read.");
  const readDir = path.resolve(read);
  const link = linkOnPath(readDir);
  require_(!link, "plain files", `${link} is a link.`);
  checkFolder(path.join(readDir, path.dirname(SIGNED_RESULTS)));
  checkStatement(
    readJson(readDir, STATEMENT_NAME, MAX_STATEMENT_BYTES, "statement"),
    env
  );
  const signed = readJson(
    readDir,
    SIGNED_RESULTS,
    MAX_RESULTS_BYTES,
    "results keys"
  );
  const older = Boolean(env.BUILD_SHA) && env.BUILD_SHA !== env.GITHUB_SHA;
  const results = older ? forOlderCommit(signed) : signed;
  checkResults(results);
  for (const relative of DESTINATIONS) {
    const problem = destinationProblem(web, relative);
    require_(!problem, "destination", problem);
  }

  const manifest = {
    builtAt: results.readAt,
    orgId: results.orgId,
    commit: env.BUILD_SHA || env.GITHUB_SHA,
    fixture: false,
    reads: Object.keys(results.results).length
  };
  const [readsFile, snapshotFile, manifestFile] = DESTINATIONS;
  writeChecked(web, readsFile, JSON.stringify(results.results));
  writeChecked(
    web,
    snapshotFile,
    `${JSON.stringify(results.snapshot, null, 2)}\n`
  );
  writeChecked(web, manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
  return { reads: manifest.reads, commit: manifest.commit };
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const [command, flag, dir, ...rest] = process.argv.slice(2);
  if (command !== "place" || flag !== "--read" || !dir || rest.length) {
    console.error("Usage: node build/main-data.mjs place --read <dir>");
    process.exit(2);
  }
  try {
    const placed = place({ read: dir });
    console.log(
      `Placed ${placed.reads} reads from the signed read, to build ${placed.commit.slice(0, 8)}.`
    );
  } catch (error) {
    console.error(
      `::error title=Site build::${error.message.replace(/\r?\n/g, " ")}`
    );
    process.exit(1);
  }
}

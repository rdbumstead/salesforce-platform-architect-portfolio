/**
 * Runs the production build's reads, as the read only login.
 *
 * GlassOps runs this file under a signed read PERMIT, signed in as that login with
 * SF_TARGET_ORG set. The request comes from build/main-read-plan.mjs and may have been planned
 * at an older commit than this one, so it is treated as data and checked again here: only calls
 * exactly on the export allowlist, and GraphQL queries, are run. The read keys are not compared
 * with the fixtures, because the request comes from main's own code.
 *
 * Production never falls back to sample data. A read that fails, or that the org does not serve
 * yet, fails the run and leaves no results file.
 *
 * The resume snapshot holds unverified items. They are dropped before anything is written, and
 * nothing about an item reaches the log, only counts.
 *
 * The log is public, and an error from the org or the sign in can quote data or the access
 * token. So a failure prints only a line built here.
 *
 * The read job installs nothing, so this file and everything it imports use Node's own modules.
 *
 *   node web/build/read-main.mjs <request> <results>
 *
 * The results file holds { version, orgId, readAt, results, snapshot }. Exit 0 when it is
 * written, 1 when a read failed, 2 on a bad request or a bad path.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  SNAPSHOT_CALL,
  assertSnapshot,
  NOT_YET_SERVED,
  connect,
  decodeEntities,
  exportCall,
  graphqlCall,
  keyOf,
  normalizeSnapshot,
  unverifiedIds
} from "./export.mjs";
import {
  ALLOWLIST_FILE,
  exportCalls,
  forbiddenCall,
  readJsonFile,
  validateRequest,
  withinDepth
} from "./preview-reads.mjs";
import {
  documentReads,
  resultsPathProblem,
  runPreviewReads
} from "./read-export.mjs";

const DOCS = { call: "SourceController.getDocs", params: {} };
const DOC_CALL = "SourceController.getDoc";
const API = { exportCall, graphqlCall, unverifiedIds };

/** A failure whose message was built here, so it is safe to print. */
class ReadFailure extends Error {}

/** An HTTP status or an error code from an org's error, never any of its words. */
function errorCode(error) {
  const text = String(error && error.message);
  const status = text.match(/\bfailed \(HTTP ([0-9]{1,3})\)$/);
  if (status) return ` (HTTP ${status[1]})`;
  const named = text.match(/\bfailed \(([A-Z][A-Z_]+): /);
  const code = named
    ? named[1]
    : [error?.code, error?.cause?.code].find((value) =>
        /^[A-Z][A-Z_]+$/.test(String(value ?? ""))
      );
  return code ? ` (${code})` : "";
}

/** The api with every error replaced by a line that names the call and no parameter. */
function guarded(api) {
  const run = async (what, call) => {
    try {
      return await call();
    } catch (error) {
      // Kept in the export's own words, which runPreviewReads looks for.
      if (NOT_YET_SERVED.test(String(error?.message))) {
        throw new ReadFailure(`NOT_ALLOWED: Unknown call ${what}.`);
      }
      throw new ReadFailure(`Reading ${what} failed${errorCode(error)}.`);
    }
  };
  return {
    exportCall: (connection, call, params) =>
      run(call, () => api.exportCall(connection, call, params)),
    graphqlCall: (connection, query, variables) =>
      run("graphql", () => api.graphqlCall(connection, query, variables)),
    unverifiedIds: (connection) =>
      run("the unverified Ids", () => api.unverifiedIds(connection))
  };
}

// What GraphQL passes over between tokens. A comment ends at either line break.
const IGNORED = /(?:[\uFEFF\t\n\r ,]+|#[^\n\r]*)*/y;
// A block string, a string, a name, a number or a punctuator.
const TOKEN =
  /"""(?:\\"""|(?!""")[\s\S])*"""|"(?!"")(?:\\[^\n\r]|[^"\\\n\r])*"|[_A-Za-z][_0-9A-Za-z]*|-?[0-9][0-9.eE+-]*|\.\.\.|[!$&():=@[\]{|}]/y;
const CLOSERS = { "(": ")", "[": "]", "{": "}" };

/** The document's tokens, or null when some part of it is not one. */
function tokensOf(text) {
  const tokens = [];
  let at = 0;
  for (;;) {
    IGNORED.lastIndex = at;
    IGNORED.exec(text);
    at = IGNORED.lastIndex;
    if (at >= text.length) return tokens;
    TOKEN.lastIndex = at;
    const match = TOKEN.exec(text);
    if (!match) return null;
    tokens.push(match[0]);
    at = TOKEN.lastIndex;
  }
}

/** The index after the bracket that closes the one at start, or -1. */
function pastGroup(tokens, start) {
  const open = [];
  for (let at = start; at < tokens.length; at += 1) {
    const token = tokens[at];
    if (CLOSERS[token]) open.push(CLOSERS[token]);
    else if (token === ")" || token === "]" || token === "}") {
      if (open.pop() !== token) return -1;
      if (!open.length) return at + 1;
    }
  }
  return -1;
}

/**
 * True when the document is exactly one query. It reads the raw text the org is sent. No query
 * the site makes uses a fragment, so a document with one is refused too.
 */
export function isSingleQuery(text) {
  const tokens = tokensOf(String(text));
  if (!tokens) return false;
  const isName = (token) => /^[_A-Za-z]/.test(token || "");
  let at = 0;
  if (tokens[0] === "query") {
    at = isName(tokens[1]) ? 2 : 1;
    if (tokens[at] === "(") at = pastGroup(tokens, at);
    while (at > 0 && tokens[at] === "@" && isName(tokens[at + 1])) {
      at += 2;
      if (tokens[at] === "(") at = pastGroup(tokens, at);
    }
  }
  return tokens[at] === "{" && pastGroup(tokens, at) === tokens.length;
}

/**
 * Objects that can hold rows no visitor may see, and that web/build/verified.mjs does not filter,
 * with the names their child lists go by. No page queries them. The results leave this job, so a
 * query that names one is refused rather than read. A test works the list out from the metadata.
 */
export const UNFILTERED_NAMES = [
  "Certification__c",
  "Certifications__r",
  "Experience_Highlight__c",
  "Experience_Highlights__r",
  "Resume_Variant__c",
  "Resume_Variants__r",
  "Testimonial__c",
  "Testimonials__r"
];

/** True when the query names one of those anywhere. GraphQL has no other way to write a name. */
export function namesUnfiltered(text) {
  const names = new Set(UNFILTERED_NAMES.map((name) => name.toLowerCase()));
  const tokens = tokensOf(String(text));
  return !tokens || tokens.some((token) => names.has(token.toLowerCase()));
}

/** The calls the export serves, as this commit's Apex lists them. */
export function allowedCalls(file = ALLOWLIST_FILE) {
  const calls = exportCalls(fs.readFileSync(file, "utf8"));
  if (!calls.size)
    throw new ReadFailure(
      "There is no export allowlist, so nothing can be checked."
    );
  return calls;
}

/**
 * The request with every read checked. Any problem refuses the whole request.
 * @returns {{ request: {expandDocs: boolean, reads: object[]} | null, problems: string[] }}
 */
export function checkMainRequest(value, calls) {
  if (!withinDepth(value))
    return { request: null, problems: ["The request nests too deep"] };
  const { request, problems } = validateRequest(value);
  if (!request) return { request: null, problems };
  const refused = [];
  // A production read leaves nothing out, so a request that lists left out reads is not one.
  if (value.leftOut !== undefined) refused.push("The request leaves reads out");
  request.reads.forEach((read, index) => {
    if (read.call === "graphql") {
      if (!isSingleQuery(read.query))
        refused.push(`reads[${index}] is not a single GraphQL query`);
      else if (namesUnfiltered(read.query))
        refused.push(`reads[${index}] asks for rows this read cannot filter`);
    } else if (forbiddenCall(read.call) || !calls.has(read.call)) {
      refused.push(`reads[${index}] is not a call on the export allowlist`);
    }
  });
  if (request.expandDocs && !(calls.has(DOCS.call) && calls.has(DOC_CALL))) {
    refused.push("The document calls are not on the export allowlist");
  }
  if (refused.length) return { request: null, problems: refused };
  return { request, problems: [] };
}

/**
 * The resume snapshot with only its verified, public items. A role stays when it is current or
 * a kept item names it, so a role whose bullets are all unverified does not go out with its
 * employer, title and dates. A failure says nothing about the snapshot, because the contract
 * check's messages can name an item.
 */
export async function verifiedSnapshot(connection, api = API) {
  let raw;
  try {
    raw = await api.exportCall(connection, SNAPSHOT_CALL, {});
  } catch (error) {
    throw new ReadFailure("Reading the resume snapshot failed.");
  }
  let snapshot;
  let kept;
  try {
    snapshot = assertSnapshot(normalizeSnapshot(raw), SNAPSHOT_CALL);
    const items = snapshot.items.filter(
      (item) => item.verified === true && item.visibility === "public"
    );
    const named = new Set(items.map((item) => item.roleId));
    const roles = snapshot.roles.filter(
      (role) => role.current === true || named.has(role.id)
    );
    kept = assertSnapshot({ ...snapshot, roles, items }, SNAPSHOT_CALL);
  } catch (error) {
    throw new ReadFailure("The resume snapshot does not match its contract.");
  }
  return {
    snapshot: kept,
    dropped: snapshot.items.length - kept.items.length,
    droppedRoles: snapshot.roles.length - kept.roles.length
  };
}

/** Text as the public pages hold it, for comparing. */
const tidy = (text) => decodeEntities(String(text)).trim();

const isRecord = (value) =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** The strings of a record and of the objects nested in it. A list is not entered. */
function recordStrings(record) {
  const found = [];
  const stack = [record];
  while (stack.length) {
    for (const value of Object.values(stack.pop())) {
      if (typeof value === "string") found.push(tidy(value));
      else if (isRecord(value)) stack.push(value);
    }
  }
  return found;
}

/** True when this record names the role: one of the two itself, the other itself or nested. */
function names(record, title, employer) {
  const own = Object.values(record)
    .filter((value) => typeof value === "string")
    .map(tidy);
  if (!employer) return own.includes(title);
  if (!own.includes(title) && !own.includes(employer)) return false;
  const all = recordStrings(record);
  return all.includes(title) && all.includes(employer);
}

/**
 * The roles the public site does not show. A role is shown when one record in the results the
 * public pages are built from holds a string equal to its title and one equal to its employer.
 * Two records in the same list do not count. A role with no employer needs its title alone.
 * @param {{title: string, employer: string|null}[]} roles from the resume snapshot
 * @param {Record<string, any>} results the reads by key
 * @returns {object[]} the roles that were not found
 */
export function unshownRoles(roles, results) {
  const records = [];
  const stack = Object.values(results);
  while (stack.length) {
    const value = stack.pop();
    if (!value || typeof value !== "object") continue;
    if (isRecord(value)) records.push(value);
    for (const child of Object.values(value)) stack.push(child);
  }
  return roles.filter((role) => {
    const title = tidy(role.title);
    const employer = role.employer ? tidy(role.employer) : "";
    return !records.some((record) => names(record, title, employer));
  });
}

/**
 * Reads everything a checked request asks for, and the resume snapshot.
 * @param {{expandDocs: boolean, reads: object[]}} request from checkMainRequest
 * @returns {Promise<{output: object, counts: object}>} throws when any read fails
 */
export async function readForMain(
  request,
  { connection, api = API, now = () => new Date() }
) {
  if (typeof connection.orgId !== "string" || !connection.orgId)
    throw new ReadFailure("The org Id is unknown.");
  const safe = guarded(api);
  const wanted = new Map(request.reads.map((read) => [keyOf(read), read]));
  const known = Object.create(null);
  let documents = 0;
  if (request.expandDocs) {
    let listed;
    try {
      listed = await documentReads(connection, safe);
    } catch (error) {
      if (error instanceof ReadFailure) throw error;
      throw new ReadFailure("Reading the document list failed.");
    }
    // documentReads passes over a key of an unexpected shape. Production may not lose a page.
    if (
      listed.reads.length !== listed.docs.filter((doc) => doc && doc.key).length
    ) {
      throw new ReadFailure(
        "The document list holds a key that cannot be read."
      );
    }
    documents = listed.reads.length;
    known[keyOf(DOCS)] = listed.docs;
    wanted.delete(keyOf(DOCS));
    listed.reads.forEach((read) => wanted.set(keyOf(read), read));
  }
  const read = await runPreviewReads(connection, [...wanted.values()], safe);
  if (read.notServed.length)
    throw new ReadFailure(
      `The org does not serve ${read.notServed.join(", ")} yet.`
    );
  const results = Object.assign(Object.create(null), known, read.results);
  // A missing result would drop out of the file unnoticed. An Apex read may answer null.
  for (const [key, asked] of wanted) {
    const result = results[key];
    if (
      result === undefined ||
      (asked.call === "graphql" && (result?.data ?? null) === null)
    ) {
      throw new ReadFailure(`Reading ${asked.call} returned nothing.`);
    }
  }
  const { snapshot, dropped, droppedRoles } = await verifiedSnapshot(
    connection,
    safe
  );
  // Counted only, because a role that is not public must not be named in the log.
  const unshown = unshownRoles(snapshot.roles, results).length;
  if (unshown) {
    throw new ReadFailure(
      `${unshown} resume snapshot roles are not shown by the public reads.`
    );
  }
  return {
    output: {
      version: 1,
      orgId: connection.orgId,
      readAt: now().toISOString(),
      results,
      snapshot
    },
    counts: {
      read: Object.keys(results).length,
      documents,
      items: snapshot.items.length,
      dropped,
      droppedRoles,
      requests: connection.requests || 0
    }
  };
}

/**
 * The command. The results file is removed first and written last, so a run that fails leaves
 * none behind.
 * @returns {Promise<number>} the exit code
 */
export async function runMain(
  argv,
  {
    signIn = () => connect(process.env.SF_TARGET_ORG),
    api = API,
    calls,
    log = console
  } = {}
) {
  const [requestFile, resultsFile] = argv;
  const problem = resultsPathProblem(resultsFile);
  if (!requestFile || problem) {
    log.error(
      problem || "Usage: node web/build/read-main.mjs <request> <results>"
    );
    return 2;
  }
  fs.rmSync(resultsFile, { force: true });
  const file = readJsonFile(requestFile);
  if (file.problem) {
    log.error(`The read request was refused: ${file.problem}`);
    return 2;
  }
  const { request, problems } = checkMainRequest(
    file.value,
    calls || allowedCalls()
  );
  if (!request) {
    log.error(`The read request was refused:\n${problems.join("\n")}`);
    return 2;
  }
  try {
    let connection;
    try {
      connection = signIn();
    } catch (error) {
      throw new ReadFailure("Signing in to the org failed.");
    }
    const { output, counts } = await readForMain(request, { connection, api });
    fs.mkdirSync(path.dirname(path.resolve(resultsFile)), { recursive: true });
    fs.writeFileSync(resultsFile, JSON.stringify(output));
    // Counts only. The results hold production data and stay out of the log.
    log.log(
      `Main reads: ${counts.read} read, ${counts.documents} of them documents. Resume snapshot: ${counts.items} items kept, ${counts.dropped} dropped, ${counts.droppedRoles} roles dropped. API requests: ${counts.requests}.`
    );
    return 0;
  } catch (error) {
    fs.rmSync(resultsFile, { force: true });
    log.error(
      error instanceof ReadFailure ? error.message : "The read failed."
    );
    return 1;
  }
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  runMain(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch(() => {
      console.error("The read failed.");
      process.exit(1);
    });
}

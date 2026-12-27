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
  connect,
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
import { normalizeQuery } from "../src/shims/graphql.js";

const DOCS = { call: "SourceController.getDocs", params: {} };
const DOC_CALL = "SourceController.getDoc";
const API = { exportCall, graphqlCall, unverifiedIds };

/** The calls the export serves, as this commit's Apex lists them. */
export function allowedCalls(file = ALLOWLIST_FILE) {
  const calls = exportCalls(fs.readFileSync(file, "utf8"));
  if (!calls.size)
    throw new Error("There is no export allowlist, so nothing can be checked.");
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
      // A read is a query. A document that starts any other way is refused.
      if (!/^(query\b|\{)/.test(normalizeQuery(read.query)))
        refused.push(`reads[${index}] is not a GraphQL query`);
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
    throw new Error("Reading the resume snapshot failed.");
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
    throw new Error("The resume snapshot does not match its contract.");
  }
  return {
    snapshot: kept,
    dropped: snapshot.items.length - kept.items.length,
    droppedRoles: snapshot.roles.length - kept.roles.length
  };
}

/** Every string value in a parsed value. It walks with its own stack, so depth cannot matter. */
function stringValues(value) {
  const found = [];
  const stack = [value];
  while (stack.length) {
    const item = stack.pop();
    if (typeof item === "string") found.push(item);
    else if (item && typeof item === "object") {
      for (const child of Object.values(item)) stack.push(child);
    }
  }
  return found;
}

/**
 * The roles the public site does not show. A role is shown when its title and its employer
 * each occur inside some string value of the results the public pages are built from. A role
 * with no employer has only its title to show. The parsed values are walked, because the JSON
 * text would spell a quote or a line break differently.
 * @param {{title: string, employer: string|null}[]} roles from the resume snapshot
 * @param {Record<string, any>} results the reads by key
 * @returns {object[]} the roles that were not found
 */
export function unshownRoles(roles, results) {
  const values = stringValues(results);
  const shown = (text) => values.some((value) => value.includes(text));
  return roles.filter(
    (role) => !shown(role.title) || (role.employer && !shown(role.employer))
  );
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
    throw new Error("The org Id is unknown.");
  const wanted = new Map(request.reads.map((read) => [keyOf(read), read]));
  const known = Object.create(null);
  let documents = 0;
  if (request.expandDocs) {
    const listed = await documentReads(connection, api);
    // documentReads passes over a key of an unexpected shape. Production may not lose a page.
    if (
      listed.reads.length !== listed.docs.filter((doc) => doc && doc.key).length
    ) {
      throw new Error("The document list holds a key that cannot be read.");
    }
    documents = listed.reads.length;
    known[keyOf(DOCS)] = listed.docs;
    wanted.delete(keyOf(DOCS));
    listed.reads.forEach((read) => wanted.set(keyOf(read), read));
  }
  const read = await runPreviewReads(connection, [...wanted.values()], api);
  if (read.notServed.length)
    throw new Error(`The org does not serve ${read.notServed.join(", ")} yet.`);
  const results = Object.assign(Object.create(null), known, read.results);
  const { snapshot, dropped, droppedRoles } = await verifiedSnapshot(
    connection,
    api
  );
  // Counted only, because a role that is not public must not be named in the log.
  const unshown = unshownRoles(snapshot.roles, results).length;
  if (unshown) {
    throw new Error(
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
      droppedRoles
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
    const { output, counts } = await readForMain(request, {
      connection: signIn(),
      api
    });
    fs.mkdirSync(path.dirname(path.resolve(resultsFile)), { recursive: true });
    fs.writeFileSync(resultsFile, JSON.stringify(output));
    // Counts only. The results hold production data and stay out of the log.
    log.log(
      `Main reads: ${counts.read} read, ${counts.documents} of them documents. Resume snapshot: ${counts.items} items kept, ${counts.dropped} dropped, ${counts.droppedRoles} roles dropped.`
    );
    return 0;
  } catch (error) {
    fs.rmSync(resultsFile, { force: true });
    log.error(error.message);
    return 1;
  }
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  runMain(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((error) => {
      console.error(error.message);
      process.exit(1);
    });
}

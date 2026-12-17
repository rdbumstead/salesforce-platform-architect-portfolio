/**
 * Runs a pull request preview's reads against production, as the read only login.
 *
 * GlassOps runs this file from main under a read PERMIT (`glassops op site-export`), signed in
 * as that login with SF_TARGET_ORG set. The request is GlassOps's private copy of the checked
 * file the PERMIT binds by hash (build/preview-reads.mjs check). It is checked again here with
 * main's rules, so only calls exactly on the export allowlist and keys main's fixtures hold are
 * read. The documents come from the org's own list. The resume snapshot is never read.
 *
 *   node web/build/read-export.mjs <checked request> <results>
 *
 * The results go in the read's own output folder (`{output}/results.json` in
 * .github/glassops/site-read.yaml), so the signed statement covers them. The file holds { version, orgId, readAt, results, notServed, skipped }. Exit 0 when
 * every allowed read was answered or was not served yet, 1 when a read failed, 2 on a bad
 * request or a bad path.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect, exportCall, graphqlCall, keyOf, unverifiedIds, NOT_YET_SERVED } from './export.mjs';
import { dropUnverified } from './verified.mjs';
import { MAX_REQUEST_BYTES, mainRules, screenReads, validateChecked, withinDepth } from './preview-reads.mjs';

export const RESULTS_FOLDER = 'op.site-export.out';
export const RESULTS_NAME = 'results.json';
const PARALLEL = 4;
const DOCS = { call: 'SourceController.getDocs', params: {} };
const DOC_KEY = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/;

/**
 * The results path must be a file named results.json directly inside a folder named
 * op.site-export.out. GlassOps makes that folder for the read and signs what is in it, so
 * anything written elsewhere is not covered by the statement. The path may be absolute or
 * relative to the working folder.
 */
export function resultsPathProblem(file, cwd = process.cwd()) {
  if (typeof file !== 'string' || !file) return 'No results path was given.';
  const resolved = path.resolve(cwd, file);
  if (path.basename(resolved) !== RESULTS_NAME || path.basename(path.dirname(resolved)) !== RESULTS_FOLDER) {
    return `The results path must be ${RESULTS_NAME} directly inside a folder named ${RESULTS_FOLDER}.`;
  }
  return null;
}

/**
 * Runs the reads a few at a time. A call the export does not serve yet is listed in notServed,
 * so the preview can take its sample data. Any other failure throws.
 * @returns {Promise<{results: Record<string, any>, notServed: string[]}>}
 */
export async function runPreviewReads(connection, reads, api = { exportCall, graphqlCall, unverifiedIds }) {
  const queue = [...reads];
  const results = Object.create(null);
  const notServed = [];
  const unverified = reads.some((read) => read.call === 'graphql') ? await api.unverifiedIds(connection) : new Set();
  async function worker() {
    while (queue.length) {
      const read = queue.shift();
      const key = keyOf(read);
      if (read.call === 'graphql') {
        results[key] = dropUnverified(await api.graphqlCall(connection, read.query, read.variables), unverified).response;
        continue;
      }
      try {
        results[key] = await api.exportCall(connection, read.call, read.params);
      } catch (error) {
        if (!NOT_YET_SERVED.test(error.message)) throw error;
        notServed.push(key);
      }
    }
  }
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  return { results, notServed: notServed.sort() };
}

/**
 * The org's own document list, read once, and one read for each document in it.
 * @returns {Promise<{docs: object[], reads: object[]}>}
 */
export async function documentReads(connection, api = { exportCall }) {
  const docs = await api.exportCall(connection, DOCS.call, DOCS.params);
  if (!Array.isArray(docs)) throw new Error('SourceController.getDocs did not return a list');
  const reads = docs
    .filter((doc) => doc && typeof doc.key === 'string' && DOC_KEY.test(doc.key))
    .map((doc) => ({ call: 'SourceController.getDoc', params: { docKey: doc.key } }));
  return { docs, reads };
}

/**
 * Reads what the checked request allows.
 * @param {string} requestText the checked request
 * @param {{connection: object, rules: {calls: Set<string>, keys: Set<string>}, api: object, now?: () => Date}} context
 */
export async function readForPreview(requestText, { connection, rules, api, now = () => new Date() }) {
  let parsed;
  try {
    parsed = JSON.parse(requestText);
  } catch (error) {
    return { code: 2, message: 'The read request is not JSON.' };
  }
  if (!withinDepth(parsed)) return { code: 2, message: 'The read request nests too deep.' };
  const { request, problems } = validateChecked(parsed);
  if (!request) return { code: 2, message: `The read request was refused:\n${problems.join('\n')}` };
  // The check before the PERMIT already screened these. Screening again keeps this file safe on
  // its own, whoever wrote the request.
  const screened = screenReads(request.reads, rules);
  const skipped = [...request.skipped, ...screened.skipped];
  let reads = screened.allowed;
  const known = Object.create(null);
  if (request.expandDocs) {
    const documents = await documentReads(connection, api);
    known[keyOf(DOCS)] = documents.docs;
    reads = [...reads.filter((read) => keyOf(read) !== keyOf(DOCS)), ...documents.reads];
  }
  const read = await runPreviewReads(connection, reads, api);
  const results = Object.assign(Object.create(null), known, read.results);
  return {
    code: 0,
    output: { version: 1, orgId: connection.orgId || null, readAt: now().toISOString(), results, notServed: read.notServed, skipped },
    counts: { read: Object.keys(results).length, notServed: read.notServed.length, skipped: skipped.length }
  };
}

async function main(argv) {
  const [requestFile, resultsFile] = argv;
  const problem = resultsPathProblem(resultsFile);
  if (!requestFile || problem) {
    console.error(problem || 'Usage: node web/build/read-export.mjs <checked request> <results>');
    return 2;
  }
  const stat = fs.lstatSync(requestFile, { throwIfNoEntry: false });
  if (!stat || !stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_REQUEST_BYTES) {
    console.error('The read request is missing, is not a plain file or is too large.');
    return 2;
  }
  const connection = connect(process.env.SF_TARGET_ORG);
  const outcome = await readForPreview(fs.readFileSync(requestFile, 'utf8'), {
    connection,
    rules: mainRules(),
    api: { exportCall, graphqlCall, unverifiedIds }
  });
  if (outcome.code !== 0) {
    console.error(outcome.message);
    return outcome.code;
  }
  fs.mkdirSync(path.dirname(path.resolve(resultsFile)), { recursive: true });
  fs.writeFileSync(resultsFile, JSON.stringify(outcome.output));
  // Counts only. The results hold production data and stay out of the log.
  console.log(
    `Preview reads: ${outcome.counts.read} read, ${outcome.counts.notServed} not served yet, ${outcome.counts.skipped} left out.`
  );
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((error) => {
      console.error(error.message);
      process.exit(1);
    });
}

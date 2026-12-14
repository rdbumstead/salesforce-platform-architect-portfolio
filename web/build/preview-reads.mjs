/**
 * The read request a pull request preview sends to production, and the trusted checks on it.
 *
 * A pull request run writes the request (build/read-plan.mjs) with no login. Site Preview Read
 * runs the copy of this file from main and treats the request as data. Main's rules decide what
 * is read:
 *   - a call that names a build only or request time call, in any casing or spacing, refuses the
 *     whole request
 *   - a call that is not exactly on the export's allowlist (PARAMS_BY_CALL in SiteExportCalls),
 *     or a read whose key main's web/fixtures/reads.json does not hold, is left out, and the
 *     preview shows its sample data
 *   - the document reads come from the org's own document list, never from the request
 * So the results hold only what main's pages already read.
 *
 *   node build/preview-reads.mjs check <request> <out>
 *     check a request and write the checked copy the read PERMIT binds
 *   node build/preview-reads.mjs outcome --gate <exit> --op <exit|none> --permit <file> --result <file>
 *     print read, reserve or failed for the GlassOps step
 *   node build/preview-reads.mjs answer --out <file> --pr <n> --head <sha> --run <id> --attempt <n> ...
 *     write the answer the pull request run reads, and its outcome to GITHUB_OUTPUT
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUILD_ONLY_CALLS, REQUEST_TIME_CALLS } from './calls.mjs';
import { keyOf } from './export.mjs';

const WEB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ALLOWLIST_FILE = path.resolve(WEB_DIR, '../packages/portfolio-site/main/default/classes/SiteExportCalls.cls');
export const FIXTURE_READS_FILE = path.join(WEB_DIR, 'fixtures/reads.json');

export const REQUEST_VERSION = 1;
export const MAX_READS = 400;
export const MAX_QUERY_CHARS = 20000;
export const MAX_PARAMS_CHARS = 2000;
export const MAX_KEY_CHARS = MAX_QUERY_CHARS + 1000;
export const MAX_REQUEST_BYTES = 1048576;
/** The deepest a request nests: request, reads, read, params, a list, its text. */
export const MAX_DEPTH = 6;
/** Why a read was left out. The pull request run shows its sample data for each. */
export const LEFT_OUT = Object.freeze({
  call: 'The call is not on the export allowlist on main.',
  key: 'The read is not one main reads.'
});

const CALL = /^[A-Za-z][A-Za-z0-9_]{0,79}\.[A-Za-z][A-Za-z0-9_]{0,79}$/;
const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const SHA = /^[0-9a-f]{40}$/;
const WHOLE = /^[1-9][0-9]{0,11}$/;
/** PERMIT check outcomes that allow. Every other outcome denies, as GlassOps reads them. */
const ALLOWING = new Set(['pass', 'skipped', 'waived_by_config', 'satisfied_by_approval']);
export const OUTCOMES = Object.freeze(['read', 'reserve', 'none', 'failed']);

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** Letters and digits only, lower case, so casing, spaces and separators cannot hide a name. */
export function foldCall(text) {
  return String(text)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

const FORBIDDEN = new Map([...BUILD_ONLY_CALLS.keys(), ...REQUEST_TIME_CALLS].map((call) => [foldCall(call), call]));

/** The forbidden call a text names in any casing or spacing, or null. */
export function forbiddenCall(text) {
  if (typeof text !== 'string') return null;
  const folded = foldCall(text);
  return FORBIDDEN.get(folded) || null;
}

/**
 * True when nothing in the value nests deeper than max. It walks with its own stack, so a deep
 * value cannot overflow the call stack, and it runs before anything stringifies the value.
 */
export function withinDepth(value, max = MAX_DEPTH) {
  const stack = [[value, 1]];
  while (stack.length) {
    const [item, depth] = stack.pop();
    if (item === null || typeof item !== 'object') continue;
    if (depth > max) return false;
    const children = Array.isArray(item) ? item : Object.values(item);
    for (const child of children) stack.push([child, depth + 1]);
  }
  return true;
}

/** The call names in SiteExportCalls.PARAMS_BY_CALL, read from the Apex source. */
export function exportCalls(source) {
  const start = String(source).indexOf('PARAMS_BY_CALL');
  if (start < 0) return new Set();
  const block = source.slice(start, source.indexOf('};', start));
  return new Set([...block.matchAll(/'([A-Za-z0-9_]+\.[A-Za-z0-9_]+)'\s*=>/g)].map((match) => match[1]));
}

/** Main's rules: the allowlisted calls and the read keys main's fixtures hold. */
export function mainRules({ allowlistFile = ALLOWLIST_FILE, fixtureFile = FIXTURE_READS_FILE } = {}) {
  const calls = exportCalls(fs.readFileSync(allowlistFile, 'utf8'));
  const keys = new Set(Object.keys(JSON.parse(fs.readFileSync(fixtureFile, 'utf8'))));
  if (!calls.size || !keys.size) throw new Error('Main has no export allowlist or no fixture reads, so nothing can be checked.');
  return { calls, keys };
}

function isParamValue(value) {
  if (['string', 'number', 'boolean'].includes(typeof value)) return true;
  return Array.isArray(value) && value.length <= 50 && value.every((item) => typeof item === 'string');
}

function checkExportRead(read, where, problems) {
  const extra = Object.keys(read).filter((key) => key !== 'call' && key !== 'params');
  if (extra.length) problems.push(`${where} has keys a read does not take`);
  const forbidden = forbiddenCall(read.call);
  if (forbidden) {
    problems.push(`${where} asks for ${forbidden}, which no preview may read`);
    return null;
  }
  if (!CALL.test(read.call)) problems.push(`${where}.call is not a Class.method name`);
  const params = read.params === undefined ? {} : read.params;
  if (!isPlainObject(params)) {
    problems.push(`${where}.params must be an object`);
    return null;
  }
  for (const [name, value] of Object.entries(params)) {
    if (!NAME.test(name)) problems.push(`${where}.params has a name that is not a plain word`);
    if (!isParamValue(value)) problems.push(`${where}.params holds a value that is not text, a number, true or false, or a list of text`);
  }
  if (JSON.stringify(params).length > MAX_PARAMS_CHARS) problems.push(`${where}.params is longer than ${MAX_PARAMS_CHARS} characters`);
  return { call: read.call, params };
}

function checkGraphqlRead(read, where, problems) {
  const extra = Object.keys(read).filter((key) => !['call', 'query', 'variables'].includes(key));
  if (extra.length) problems.push(`${where} has keys a GraphQL read does not take`);
  if (typeof read.query !== 'string' || !read.query.trim()) problems.push(`${where}.query must be text`);
  else if (read.query.length > MAX_QUERY_CHARS) problems.push(`${where}.query is longer than ${MAX_QUERY_CHARS} characters`);
  if (read.variables !== undefined) {
    if (!isPlainObject(read.variables)) problems.push(`${where}.variables must be an object`);
    else {
      for (const [name, value] of Object.entries(read.variables)) {
        if (!NAME.test(name) || !['string', 'number', 'boolean'].includes(typeof value)) {
          problems.push(`${where}.variables holds a value that is not plain text, a number, true or false`);
        }
      }
    }
  }
  return read.variables === undefined
    ? { call: 'graphql', query: read.query }
    : { call: 'graphql', query: read.query, variables: read.variables };
}

function checkReads(list, problems) {
  const reads = [];
  list.forEach((read, index) => {
    const where = `reads[${index}]`;
    if (!isPlainObject(read) || typeof read.call !== 'string') {
      problems.push(`${where} is not a read with a call`);
      return;
    }
    const checked = read.call === 'graphql' ? checkGraphqlRead(read, where, problems) : checkExportRead(read, where, problems);
    if (checked) reads.push(checked);
  });
  return reads;
}

function checkKeyList(list, where, problems) {
  if (!Array.isArray(list)) {
    problems.push(`${where} must be a list`);
    return [];
  }
  if (list.length > MAX_READS) problems.push(`${where} holds more than ${MAX_READS} entries`);
  list.forEach((key, index) => {
    if (typeof key !== 'string' || !key || key.length > MAX_KEY_CHARS) problems.push(`${where}[${index}] is not a read key`);
    else {
      const forbidden = forbiddenCall(key.split('|')[0]);
      if (forbidden) problems.push(`${where}[${index}] names ${forbidden}, which no preview may read`);
    }
  });
  return list;
}

function checkTop(value, allowed, problems) {
  if (!isPlainObject(value)) {
    problems.push('The request is not an object');
    return false;
  }
  if (!withinDepth(value)) {
    problems.push(`The request nests deeper than ${MAX_DEPTH} levels`);
    return false;
  }
  const extra = Object.keys(value).filter((key) => !allowed.includes(key));
  if (extra.length) problems.push('The request has keys it does not take');
  if (value.version !== REQUEST_VERSION) problems.push(`version must be ${REQUEST_VERSION}`);
  if (typeof value.expandDocs !== 'boolean') problems.push('expandDocs must be true or false');
  if (!Array.isArray(value.reads)) problems.push('reads must be a list');
  else if (value.reads.length > MAX_READS) problems.push(`reads holds more than ${MAX_READS} reads`);
  return problems.length === 0;
}

/**
 * Checks a request as the pull request run wrote it. Any problem refuses the whole request, so
 * a malformed file never reaches production half read. leftOut lists the keys the pull request
 * left out itself. It is checked for shape and dropped, because nothing reads it on this side.
 * @returns {{ request: {version: number, expandDocs: boolean, reads: object[]} | null, problems: string[] }}
 */
export function validateRequest(value) {
  const problems = [];
  if (!checkTop(value, ['version', 'expandDocs', 'reads', 'leftOut'], problems)) return { request: null, problems };
  const reads = checkReads(value.reads, problems);
  if (value.leftOut !== undefined) checkKeyList(value.leftOut, 'leftOut', problems);
  if (problems.length) return { request: null, problems };
  return { request: { version: REQUEST_VERSION, expandDocs: value.expandDocs, reads }, problems };
}

/**
 * Checks the copy this file wrote for the read PERMIT, as read-export.mjs reads it back. It holds
 * the reads main allows and the keys it left out, each with its reason.
 */
export function validateChecked(value) {
  const problems = [];
  if (!checkTop(value, ['version', 'expandDocs', 'reads', 'skipped'], problems)) return { request: null, problems };
  const reads = checkReads(value.reads, problems);
  const skipped = Array.isArray(value.skipped) ? value.skipped : null;
  if (!skipped || skipped.length > MAX_READS) problems.push('skipped must be a list of at most ' + MAX_READS);
  else {
    skipped.forEach((entry, index) => {
      const fits =
        isPlainObject(entry) &&
        Object.keys(entry).length === 2 &&
        typeof entry.key === 'string' &&
        entry.key.length > 0 &&
        entry.key.length <= MAX_KEY_CHARS &&
        Object.values(LEFT_OUT).includes(entry.reason);
      if (!fits) problems.push(`skipped[${index}] is not a left out read`);
    });
  }
  if (problems.length) return { request: null, problems };
  return { request: { version: REQUEST_VERSION, expandDocs: value.expandDocs, reads, skipped }, problems };
}

/**
 * Splits checked reads into the ones production may answer and the ones left out, by main's
 * rules. A read is answered only when its call is exactly on the allowlist and main's fixtures
 * hold its key. Duplicates are read once.
 * @param {object[]} reads from validateRequest
 * @param {{calls: Set<string>, keys: Set<string>}} rules from mainRules
 */
export function screenReads(reads, rules) {
  const allowed = [];
  const skipped = [];
  const seen = new Set();
  for (const read of reads) {
    const key = keyOf(read);
    if (seen.has(key)) continue;
    seen.add(key);
    if (read.call !== 'graphql' && !rules.calls.has(read.call)) skipped.push({ key, reason: LEFT_OUT.call });
    else if (!rules.keys.has(key)) skipped.push({ key, reason: LEFT_OUT.key });
    else if (read.call === 'graphql') {
      // The key holds the query with its spacing made even. The org gets that text, so a query
      // that differs from main's only in spacing is sent exactly as main sends it.
      const sent = JSON.parse(key.slice('graphql|'.length));
      allowed.push(
        sent.variables === undefined
          ? { call: 'graphql', query: sent.query }
          : { call: 'graphql', query: sent.query, variables: sent.variables }
      );
    } else allowed.push(read);
  }
  return { allowed, skipped };
}

/** One line of JSON with a trailing newline, the bytes the read PERMIT binds. */
export function canonicalRequest(request) {
  return `${JSON.stringify(request)}\n`;
}

/**
 * Reads a JSON file that must be a plain file, not a link, and not larger than max bytes.
 * @returns {{ value?: any, problem?: string }}
 */
export function readJsonFile(file, max = MAX_REQUEST_BYTES) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return { problem: `${path.basename(file)} is missing.` };
  if (stat.isSymbolicLink() || !stat.isFile() || stat.nlink > 1) return { problem: `${path.basename(file)} is not a plain file.` };
  if (stat.size > max) return { problem: `${path.basename(file)} is larger than ${max} bytes.` };
  try {
    return { value: JSON.parse(fs.readFileSync(file, 'utf8')) };
  } catch (error) {
    return { problem: `${path.basename(file)} is not JSON.` };
  }
}

/**
 * Checks a request with main's rules and returns the copy to write.
 * @returns {{ checked: object | null, problems: string[] }}
 */
export function checkRequest(value, rules) {
  const { request, problems } = validateRequest(value);
  if (!request) return { checked: null, problems };
  const { allowed, skipped } = screenReads(request.reads, rules);
  return { checked: { version: REQUEST_VERSION, expandDocs: request.expandDocs, reads: allowed, skipped }, problems: [] };
}

/**
 * What the read stage ended with. Only a reached API reserve falls back to the fixtures, and
 * only when it is the one thing that denied. Every other failure, a deny or an evidence error
 * included, is failed.
 *   read     the gate allowed and the read finished
 *   reserve  the read stopped at the reserve (op exit 3), or the gate denied for the reserve
 *            alone: PERMIT allow false, exactly one denying check, rule reserve with outcome
 *            fail, no evidence check, and no check in the gate result at status error
 * @param {{gateExit: number, opExit: number|null, permit: object|null, gateResult: object|null}} input
 * @returns {'read'|'reserve'|'failed'}
 */
export function classifyOutcome({ gateExit, opExit, permit, gateResult }) {
  if (gateExit === 0 && opExit === 0) return 'read';
  if (gateExit === 0 && opExit === 3) return 'reserve';
  if (gateExit !== 1 || opExit !== null) return 'failed';
  if (!isPlainObject(permit) || permit.allow !== false || !Array.isArray(permit.checks)) return 'failed';
  if (!isPlainObject(gateResult) || gateResult.status !== 'fail' || !Array.isArray(gateResult.checks)) return 'failed';
  if (gateResult.checks.some((check) => !isPlainObject(check) || check.status === 'error')) return 'failed';
  if (permit.checks.some((check) => !isPlainObject(check) || String(check.rule).startsWith('evidence.'))) return 'failed';
  const denying = permit.checks.filter((check) => !ALLOWING.has(check.outcome));
  if (denying.length !== 1) return 'failed';
  return denying[0].rule === 'reserve' && denying[0].outcome === 'fail' ? 'reserve' : 'failed';
}

/**
 * The answer for the pull request run, from the results of the jobs before it. A request or a
 * read that did not succeed is failed, whatever else it says.
 * @returns {{ outcome: string, reason: string }}
 */
export function decideAnswer({ request, stop, reason, production, read, outcome }) {
  if (request !== 'success') return { outcome: 'failed', reason: `The request job ended ${request || 'without a result'}.` };
  if (stop === 'failed') return { outcome: 'failed', reason: reason || 'The pull request could not be read.' };
  if (stop === 'none') return { outcome: 'none', reason: reason || 'This pull request gets no read.' };
  if (stop) return { outcome: 'failed', reason: 'The request job stopped for a reason it did not name.' };
  if (production !== 'true') {
    if (read !== 'skipped' && read !== '') return { outcome: 'failed', reason: `The read job ran with no read needed and ended ${read}.` };
    return { outcome: 'none', reason: 'This change needs no production data.' };
  }
  if (read !== 'success') return { outcome: 'failed', reason: `The read job ended ${read || 'without a result'}.` };
  if (outcome === 'read') return { outcome: 'read', reason: 'Read from production.' };
  if (outcome === 'reserve') return { outcome: 'reserve', reason: 'The API reserve is reached.' };
  return { outcome: 'failed', reason: 'The read job gave no outcome.' };
}

/** The answer file. Every field is checked again by the pull request run. */
export function answerFile({ pr, head, run, attempt }, { outcome, reason }) {
  return {
    version: 1,
    pr: WHOLE.test(String(pr)) ? Number(pr) : null,
    head: SHA.test(String(head)) ? head : null,
    run: WHOLE.test(String(run)) ? Number(run) : null,
    attempt: WHOLE.test(String(attempt)) ? Number(attempt) : null,
    outcome,
    reason
  };
}

function flags(argv) {
  const values = {};
  for (let index = 0; index < argv.length; index += 2) {
    const name = argv[index];
    if (!name || !name.startsWith('--') || index + 1 >= argv.length) return null;
    values[name.slice(2)] = argv[index + 1];
  }
  return values;
}

function writeOutput(name, value) {
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${String(value).replace(/[\r\n]+/g, ' ')}\n`);
}

/** The check command. Exit 0 with the checked copy written, 1 when refused, 2 on a usage error. */
export function runCheck(input, output, { rules, log = console } = {}) {
  if (!input || !output) {
    log.error('Usage: node build/preview-reads.mjs check <request> <out>');
    return 2;
  }
  const read = readJsonFile(input);
  if (read.problem) {
    log.error(`The read request was refused: ${read.problem}`);
    return 1;
  }
  const { checked, problems } = checkRequest(read.value, rules || mainRules());
  if (!checked) {
    log.error(`The read request was refused:\n${problems.map((problem) => `- ${problem}`).join('\n')}`);
    return 1;
  }
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, canonicalRequest(checked));
  log.log(
    `Read request: ${checked.reads.length} reads, ${checked.skipped.length} left out, documents ${checked.expandDocs ? 'read from the org list' : 'not read'}.`
  );
  return 0;
}

function exitNumber(text) {
  return /^[0-9]{1,3}$/.test(String(text)) ? Number(text) : -1;
}

/** The outcome command. Prints one word and exits 0, so the workflow decides. */
export function runOutcome(options, log = console) {
  const permit = options.permit ? (readJsonFile(options.permit).value ?? null) : null;
  const gateResult = options.result ? (readJsonFile(options.result).value ?? null) : null;
  const outcome = classifyOutcome({
    gateExit: exitNumber(options.gate),
    opExit: options.op === 'none' ? null : exitNumber(options.op),
    permit,
    gateResult
  });
  log.log(outcome);
  return 0;
}

/** The answer command. Writes the answer file and the outcome and a short description. */
export function runAnswer(options, log = console) {
  if (!options.out) {
    log.error('Usage: node build/preview-reads.mjs answer --out <file> --pr <n> --head <sha> --run <id> --attempt <n> ...');
    return 2;
  }
  const decided = decideAnswer(options);
  const answer = answerFile(options, decided);
  if (!answer.head || !answer.run || !answer.attempt) {
    answer.outcome = 'failed';
    answer.reason = 'The event named no head, run or attempt.';
  }
  fs.mkdirSync(path.dirname(options.out), { recursive: true });
  fs.writeFileSync(options.out, `${JSON.stringify(answer)}\n`);
  writeOutput('outcome', answer.outcome);
  writeOutput('description', `${answer.outcome}: ${answer.reason}`.slice(0, 140));
  log.log(`Answer for run ${answer.run} attempt ${answer.attempt}: ${answer.outcome}. ${answer.reason}`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, ...rest] = process.argv.slice(2);
  let code = 2;
  if (command === 'check') code = runCheck(rest[0], rest[1]);
  else if (command === 'outcome' || command === 'answer') {
    const options = flags(rest);
    if (!options) console.error('Every option takes a value.');
    else code = command === 'outcome' ? runOutcome(options) : runAnswer(options);
  } else console.error('Usage: node build/preview-reads.mjs check | outcome | answer');
  process.exit(code);
}

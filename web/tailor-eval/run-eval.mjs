/**
 * Runs the tailoring evaluation: every posting through every provider, in each mode, a number
 * of times, then scores the runs.
 *
 *   node tailor-eval/run-eval.mjs --providers fake --repeats 5 --mode both --postings all
 *
 * Options:
 *   --providers  comma separated: fake, gemini, workers-ai, paid. Default fake, or none
 *                when --router is given.
 *   --router     a policy name from routes.json, such as public or owner. The run goes
 *                through the router, falls through on failures and ends at the local template.
 *                The scorer then reports which route answered how often.
 *   --postings   all, synthetic, injection, or comma separated posting ids. Default all.
 *   --repeats    runs per posting, provider and mode. Default 5.
 *   --mode       both, owner or visitor. Default both.
 *   --out        folder for results. Default tailor-eval/private/runs. A folder inside the
 *                repository must be ignored by git, or nothing is written.
 *   --timeout-ms the wait allowed for the selector plus the letter. Default 115000.
 *   --pace-ms    a pause between runs, for a free tier's per minute limit. Default 0.
 *   --snapshot   the snapshot to select from. Default the committed one built from the fixture
 *                reads. A real one lives under tailor-eval/private/ (see build-snapshot.mjs).
 *
 * Real providers read their keys from the environment (see lib/providers.mjs) and refuse to
 * start without them. The client blocklist comes from SITE_DENYLIST, never from a file.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MODES, runOne, WAIT_LIMIT_MS } from './lib/pipeline.mjs';
import { assertSnapshot, COMMITTED_SNAPSHOT } from './build-snapshot.mjs';
import { assertPrivateFolder } from './lib/private.mjs';
import { createProvider, PROVIDER_NAMES } from './lib/providers.mjs';
import { createRouter, loadPolicy } from './lib/router.mjs';
import { loadValidators } from './lib/validators.mjs';
import { formatTable, scoreRuns } from './score.mjs';

export const EVAL_DIR = path.dirname(fileURLToPath(import.meta.url));
export const PRIVATE_DIR = path.join(EVAL_DIR, 'private');
export const DEFAULT_REPEATS = 5;
export { assertPrivateFolder };

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function readFolder(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => readJson(path.join(dir, name)));
}

/** Snapshot, categories, prices, postings and gold files. Private ones only when asked. The snapshot is checked against the contract. */
export async function loadInputs({ root = EVAL_DIR, includePrivate = true, snapshotPath } = {}) {
  const privateDir = path.join(root, 'private');
  const postings = readFolder(path.join(root, 'postings'));
  if (includePrivate) postings.push(...readFolder(path.join(privateDir, 'postings')).map((posting) => ({ ...posting, private: true })));
  const gold = {};
  if (includePrivate) for (const file of readFolder(path.join(privateDir, 'gold'))) gold[file.postingId] = file;
  const categories = readJson(path.join(root, 'categories.json')).categories;
  const snapshot = assertSnapshot(readJson(snapshotPath || path.join(root, 'snapshot', 'resume-snapshot.json')), { categories: categories.map((category) => category.id) });
  return {
    snapshot,
    categories,
    prices: readJson(path.join(root, 'prices.json')),
    postings,
    gold
  };
}

/**
 * The blocklist terms through the validators' parser, which returns { ok, errors, warnings, terms }.
 * A result that is not ok holds no terms, and the table then says the blocklist was not checked.
 * A plain split is used only when the validators cannot load at all.
 */
export async function parseBlocklistSafely(raw, validators) {
  if (!raw) return [];
  let parse;
  try {
    parse = validators?.parseBlocklist || (await loadValidators()).parseBlocklist;
  } catch {
    parse = null;
  }
  if (parse) {
    const result = parse(raw);
    if (Array.isArray(result)) return result;
    return result && result.ok && Array.isArray(result.terms) ? result.terms : [];
  }
  return String(raw)
    .split(/[,\n]/)
    .map((term) => term.trim())
    .filter(Boolean);
}

export function parseArgs(argv) {
  const args = { providers: ['fake'], router: null, postings: 'all', repeats: DEFAULT_REPEATS, mode: 'both', out: path.join(PRIVATE_DIR, 'runs'), timeoutMs: WAIT_LIMIT_MS, paceMs: 0, snapshot: COMMITTED_SNAPSHOT };
  let providersGiven = false;
  for (let i = 0; i < argv.length; i += 1) {
    const [flag, inline] = argv[i].split('=');
    const value = inline ?? argv[(i += 1)];
    if (value === undefined) throw new Error(`${flag} needs a value.`);
    if (flag === '--providers') {
      args.providers = value.split(',').map((name) => name.trim()).filter(Boolean);
      providersGiven = true;
    } else if (flag === '--router') args.router = value.trim();
    else if (flag === '--postings') args.postings = value;
    else if (flag === '--repeats') args.repeats = Number(value);
    else if (flag === '--mode') args.mode = value;
    else if (flag === '--out') args.out = path.resolve(value);
    else if (flag === '--timeout-ms') args.timeoutMs = Number(value);
    else if (flag === '--pace-ms') args.paceMs = Number(value);
    else if (flag === '--snapshot') args.snapshot = path.resolve(value);
    else throw new Error(`Unknown option ${flag}.`);
  }
  if (args.router && !providersGiven) args.providers = [];
  if (!Number.isInteger(args.repeats) || args.repeats < 1) throw new Error('--repeats must be a whole number of 1 or more.');
  if (!Number.isInteger(args.paceMs) || args.paceMs < 0) throw new Error('--pace-ms must be a whole number of 0 or more.');
  if (!['both', ...MODES].includes(args.mode)) throw new Error('--mode must be both, owner or visitor.');
  const unknown = args.providers.filter((name) => !PROVIDER_NAMES.includes(name));
  if (unknown.length) throw new Error(`Unknown provider ${unknown.join(', ')}.`);
  return args;
}

export function pickPostings(postings, which) {
  if (which === 'all') return postings;
  if (which === 'synthetic' || which === 'injection') return postings.filter((posting) => posting.kind === which);
  const ids = which.split(',').map((id) => id.trim());
  const missing = ids.filter((id) => !postings.some((posting) => posting.id === id));
  if (missing.length) throw new Error(`No posting with id ${missing.join(', ')}.`);
  return postings.filter((posting) => ids.includes(posting.id));
}

/** One line per run. A failed run names its validator error codes, never their text. */
export function runLine(record) {
  const outcome = record.error ? [record.error.code, (record.error.codes || []).join(', ')].filter(Boolean).join(' ') : record.letter?.finalOk ? 'done' : `LETTER_FAILED ${(record.letter?.codes || []).join(', ')}`;
  return `${record.provider} ${record.mode} ${record.postingId} #${record.repeat} ${outcome} ${record.waitMs.total} ms`;
}

/** Every run, in order: provider, mode, posting, repeat. */
export async function runEval({ providers, postings, snapshot, modes, repeats, validators, blocklist = [], categories, timeoutMs = WAIT_LIMIT_MS, paceMs = 0, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), now, onRun }) {
  const records = [];
  for (const provider of providers)
    for (const mode of modes)
      for (const posting of postings)
        for (let repeat = 1; repeat <= repeats; repeat += 1) {
          // A pause between runs keeps a free tier's requests a minute limit from refusing them.
          if (paceMs > 0 && records.length) await sleep(paceMs);
          if (provider.reset) provider.reset();
          const options = { provider, posting, snapshot, mode, validators, blocklist, categories, timeoutMs, now };
          // A router runs the whole selector and letter per route itself, so it replaces runOne.
          const record = provider.run ? await provider.run(options) : await runOne(options);
          record.repeat = repeat;
          records.push(record);
          if (onRun) onRun(record);
        }
  return records;
}

async function main(argv) {
  const args = parseArgs(argv);
  assertPrivateFolder(args.out);
  const inputs = await loadInputs({ snapshotPath: args.snapshot });
  const postings = pickPostings(inputs.postings, args.postings);
  const providers = args.providers.map((name) => createProvider(name));
  if (args.router) providers.push(createRouter(loadPolicy(args.router)));
  const validators = await loadValidators();
  const blocklist = await parseBlocklistSafely(process.env.SITE_DENYLIST, validators);
  if (!blocklist.length) console.warn('SITE_DENYLIST is not set, so client names are not checked in this run.');
  const modes = args.mode === 'both' ? MODES : [args.mode];
  const startedAt = new Date().toISOString();
  const records = await runEval({
    providers,
    postings,
    snapshot: inputs.snapshot,
    modes,
    repeats: args.repeats,
    validators,
    blocklist,
    categories: inputs.categories,
    timeoutMs: args.timeoutMs,
    paceMs: args.paceMs,
    onRun: (record) => console.error(runLine(record))
  });
  const scored = scoreRuns(records, { ...inputs, blocklist });
  fs.mkdirSync(args.out, { recursive: true });
  const stamp = startedAt.replace(/[:.]/g, '-');
  const label = [...args.providers, ...(args.router ? [`router-${args.router}`] : [])].join('-');
  const file = path.join(args.out, `${stamp}-${label}.json`);
  fs.writeFileSync(file, JSON.stringify({ startedAt, args: { ...args, out: undefined }, snapshotVersion: inputs.snapshot.version, records }, null, 2));
  fs.writeFileSync(file.replace(/\.json$/, '.summary.json'), JSON.stringify(scored, null, 2));
  console.log(formatTable(scored.groups));
  console.log(`Results written to ${file}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}

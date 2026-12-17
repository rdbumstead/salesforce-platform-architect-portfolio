/**
 * The pull request side of a preview read. The Site preview job of a pull request run uses it to
 * find the answer Site Preview Read uploaded for this run, check it, and place the production
 * data where `node build/build.mjs` reads saved data.
 *
 *   node build/preview-data.mjs find --run <this run id> --attempt <this attempt>
 *     Waits for the artifact site-read-<run>-<attempt>, and takes it only from a Site Preview
 *     Read run on main started by workflow_run. Writes run=<that run id> to GITHUB_OUTPUT.
 *
 *   node build/preview-data.mjs prepare --answer <dir> --request <file> --web <dir>
 *                                       --pr <n> --head <sha> --run <id> --attempt <n>
 *     Checks the answer is for this pull request, head, run and attempt. On a read it takes the
 *     results from <answer>/op.site-export.out/results.json, which build/verify-read.mjs and
 *     `glassops evidence verify-results` have already checked, and writes
 *     <web>/.data/reads.json and manifest.json, and copies the sample resume snapshot to
 *     <web>/functions/_generated, because the real one holds unverified items. A read that was
 *     left out, or that the org does not serve yet, takes this pull request's sample data.
 *     Writes outcome=<read|reserve|none> to GITHUB_OUTPUT, and exits 1 on a failed answer.
 *
 * Every file it reads or writes, and every folder on the way, is checked with lstat first. A
 * link, a junction or a file with a second hard link is refused, so a checked out tree cannot
 * send a read or a write anywhere else.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SHA = /^[0-9a-f]{40}$/;
const WHOLE = /^[1-9][0-9]{0,11}$/;
export const TRUSTED_PATH = '.github/workflows/site-preview.yml';
/**
 * Where the signed results sit inside the answer folder. GlassOps writes them in the read's own
 * output folder, so the signed statement covers them. An unsigned results.json beside the answer
 * is never read.
 */
export const SIGNED_RESULTS = 'op.site-export.out/results.json';
export const MAX_ANSWER_BYTES = 16384;
export const MAX_RESULTS_BYTES = 64 * 1048576;
export const MAX_FILE_BYTES = 64 * 1048576;

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

/**
 * The first link on the way from base to base/relative, base included, or null. A missing
 * part ends the walk, because there is nothing to follow yet.
 */
export function linkOnPath(base, relative = '') {
  let current = path.resolve(base);
  const parts = relative.split(/[\\/]/).filter(Boolean);
  for (let index = -1; index < parts.length; index += 1) {
    if (index >= 0) current = path.join(current, parts[index]);
    const stat = fs.lstatSync(current, { throwIfNoEntry: false });
    if (!stat) return null;
    if (stat.isSymbolicLink()) return current;
  }
  return null;
}

/** Why a file may not be read or replaced, or null. A missing file is fine when allowMissing. */
export function fileProblem(file, { allowMissing = false, max = MAX_FILE_BYTES } = {}) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return allowMissing ? null : `${file} is missing.`;
  if (stat.isSymbolicLink()) return `${file} is a link.`;
  if (!stat.isFile()) return `${file} is not a plain file.`;
  if (stat.nlink > 1) return `${file} has another hard link.`;
  if (stat.size > max) return `${file} is larger than ${max} bytes.`;
  return null;
}

/** Reads a plain file under base after checking the folders and the file. */
export function readChecked(base, relative, max) {
  const link = linkOnPath(base, path.dirname(relative));
  if (link) throw new Error(`${link} is a link, so nothing is read through it.`);
  const file = path.join(base, relative);
  const problem = fileProblem(file, { max });
  if (problem) throw new Error(problem);
  return fs.readFileSync(file);
}

/**
 * Writes a file under base. The folders on the way must not be links, and an existing file must
 * be a plain file with one link. It is removed first and the new one is created exclusively, so
 * the write lands in a new file of its own.
 */
export function writeChecked(base, relative, data) {
  const dir = path.dirname(relative);
  const before = linkOnPath(base, dir);
  if (before) throw new Error(`${before} is a link, so nothing is written through it.`);
  fs.mkdirSync(path.join(base, dir), { recursive: true });
  const after = linkOnPath(base, dir);
  if (after) throw new Error(`${after} is a link, so nothing is written through it.`);
  const file = path.join(base, relative);
  const problem = fileProblem(file, { allowMissing: true, max: Infinity });
  if (problem) throw new Error(`${problem} Nothing is written to it.`);
  fs.rmSync(file, { force: true });
  fs.writeFileSync(file, data, { flag: 'wx' });
}

function parseJson(bytes, what) {
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch (error) {
    throw new Error(`${what} is not JSON.`);
  }
}

/**
 * Checks the answer file against this pull request run.
 * @returns {{ outcome: string, reason: string }}
 */
export function checkAnswer(answer, expected) {
  if (!isPlainObject(answer) || answer.version !== 1) throw new Error('The answer does not have the shape Site Preview Read writes.');
  const mismatch = (field) => {
    throw new Error(`The answer is for ${field} ${answer[field]}, and this run is ${expected[field]}.`);
  };
  for (const field of ['run', 'attempt', 'head']) {
    if (String(answer[field]) !== String(expected[field])) mismatch(field);
  }
  if (!['read', 'reserve', 'none', 'failed'].includes(answer.outcome)) throw new Error('The answer names no outcome.');
  const reason = typeof answer.reason === 'string' ? answer.reason.slice(0, 300) : '';
  // A failed answer may name no pull request, when Site Preview Read could not find it.
  if (answer.outcome !== 'failed' && String(answer.pr) !== String(expected.pr)) mismatch('pr');
  return { outcome: answer.outcome, reason };
}

/**
 * Production results with this pull request's sample data for every read that was left out or
 * not served. Keys are copied as data into an object with no prototype.
 * @returns {{ reads: object, sampleReads: string[], orgId: string|null, readAt: string|null }}
 */
export function mergeResults(results, leftOut, fixtureReads) {
  const shapeOk =
    isPlainObject(results) &&
    results.version === 1 &&
    isPlainObject(results.results) &&
    Array.isArray(results.notServed) &&
    Array.isArray(results.skipped);
  if (!shapeOk) throw new Error('The results do not have the shape the read writes.');
  const reads = Object.create(null);
  for (const [key, value] of Object.entries(results.results)) reads[key] = value;
  const wanted = new Set(
    [...leftOut, ...results.notServed, ...results.skipped.map((entry) => entry && entry.key)].filter((key) => typeof key === 'string')
  );
  const sampleReads = [];
  for (const key of wanted) {
    if (!own(reads, key) && fixtureReads && own(fixtureReads, key)) {
      reads[key] = fixtureReads[key];
      sampleReads.push(key);
    }
  }
  return {
    reads,
    sampleReads: sampleReads.sort(),
    orgId: typeof results.orgId === 'string' ? results.orgId : null,
    readAt: typeof results.readAt === 'string' ? results.readAt : null
  };
}

function expectedFrom(options) {
  const expected = { pr: options.pr, head: options.head, run: options.run, attempt: options.attempt };
  if (
    !WHOLE.test(String(expected.pr)) ||
    !SHA.test(String(expected.head)) ||
    !WHOLE.test(String(expected.run)) ||
    !WHOLE.test(String(expected.attempt))
  ) {
    throw new Error('prepare needs --pr, --head (a full commit SHA), --run and --attempt.');
  }
  return expected;
}

/**
 * The prepare command as a function.
 * @returns {{ outcome: string, reason: string, reads?: number, sampleReads?: string[] }}
 */
export function prepare(options, now = () => new Date()) {
  if (!options.answer || !options.web) throw new Error('prepare needs --answer and --web.');
  const expected = expectedFrom(options);
  const answerDir = path.resolve(options.answer);
  const web = path.resolve(options.web);
  const answer = parseJson(readChecked(answerDir, 'answer.json', MAX_ANSWER_BYTES), 'The answer');
  const { outcome, reason } = checkAnswer(answer, expected);
  if (outcome !== 'read') return { outcome, reason };

  const results = parseJson(readChecked(answerDir, SIGNED_RESULTS, MAX_RESULTS_BYTES), 'The results');
  let leftOut = [];
  if (options.request) {
    const requestFile = path.resolve(options.request);
    const request = parseJson(readChecked(path.dirname(requestFile), path.basename(requestFile), MAX_ANSWER_BYTES * 64), 'The request');
    leftOut = Array.isArray(request.leftOut) ? request.leftOut.filter((key) => typeof key === 'string') : [];
  }
  const fixtureReads = parseJson(readChecked(web, 'fixtures/reads.json', MAX_FILE_BYTES), 'The sample reads');
  const merged = mergeResults(results, leftOut, fixtureReads);
  const snapshot = readChecked(web, 'fixtures/resume-snapshot.json', MAX_FILE_BYTES);
  const manifest = {
    builtAt: now().toISOString(),
    readAt: merged.readAt,
    orgId: merged.orgId,
    commit: expected.head,
    fixture: false,
    preview: true,
    reads: Object.keys(merged.reads).length,
    ...(merged.sampleReads.length ? { sampleReads: merged.sampleReads } : {})
  };
  writeChecked(web, '.data/reads.json', JSON.stringify(merged.reads));
  writeChecked(web, '.data/manifest.json', `${JSON.stringify(manifest, null, 2)}\n`);
  writeChecked(web, 'functions/_generated/resume-snapshot.json', snapshot);
  return { outcome, reason, reads: manifest.reads, sampleReads: merged.sampleReads };
}

/** True when a run is Site Preview Read on main, started by workflow_run in this repository. */
export function trustedRun(run, repo) {
  return (
    isPlainObject(run) &&
    run.path === TRUSTED_PATH &&
    run.event === 'workflow_run' &&
    run.head_branch === 'main' &&
    isPlainObject(run.repository) &&
    run.repository.full_name === repo &&
    isPlainObject(run.head_repository) &&
    run.head_repository.full_name === repo
  );
}

/**
 * Waits for the answer artifact and returns the id of the trusted run that uploaded it, or null
 * when none arrives in time. An artifact of that name from any other run is passed over.
 */
export async function findAnswer({ api, repo, token, runId, attempt, tries = 120, waitMs = 15000, fetchImpl = fetch, sleep }) {
  const pause = sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const name = `site-read-${runId}-${attempt}`;
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' };
  const get = async (url) => {
    const response = await fetchImpl(url, { headers });
    if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${url.replace(api, '')}`);
    return response.json();
  };
  for (let attemptNumber = 0; attemptNumber < tries; attemptNumber += 1) {
    const listed = await get(`${api}/repos/${repo}/actions/artifacts?name=${encodeURIComponent(name)}&per_page=100`);
    const artifacts = (Array.isArray(listed.artifacts) ? listed.artifacts : [])
      .filter((artifact) => artifact && artifact.name === name && !artifact.expired && isPlainObject(artifact.workflow_run))
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    for (const artifact of artifacts) {
      const id = artifact.workflow_run.id;
      if (!WHOLE.test(String(id))) continue;
      const run = await get(`${api}/repos/${repo}/actions/runs/${id}`);
      if (trustedRun(run, repo)) return { run: Number(id) };
    }
    if (attemptNumber + 1 < tries) await pause(waitMs);
  }
  return null;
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
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
}

async function main(argv) {
  const [command, ...rest] = argv;
  const options = flags(rest);
  if (!options) {
    console.error('Every option takes a value.');
    return 2;
  }
  if (command === 'find') {
    const repo = process.env.GITHUB_REPOSITORY;
    const found = await findAnswer({
      api: process.env.GITHUB_API_URL || 'https://api.github.com',
      repo,
      token: process.env.GITHUB_TOKEN,
      runId: options.run,
      attempt: options.attempt
    });
    if (!found) {
      console.error('::error title=Site preview::Site Preview Read gave no answer for this run in 30 minutes.');
      return 1;
    }
    writeOutput('run', found.run);
    console.log(`Site Preview Read run ${found.run} has the answer.`);
    return 0;
  }
  if (command === 'prepare') {
    const result = prepare(options);
    if (result.outcome === 'failed') {
      console.error(`::error title=Site preview::The preview read failed: ${result.reason}`);
      return 1;
    }
    writeOutput('outcome', result.outcome);
    if (result.outcome === 'read') {
      console.log(
        `Preview data: ${result.reads} reads from production${result.sampleReads.length ? `, ${result.sampleReads.length} from the sample data` : ''}, sample resume snapshot.`
      );
    } else console.log(`No production data: ${result.reason}`);
    return 0;
  }
  console.error('Usage: node build/preview-data.mjs find ... | prepare ...');
  return 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((error) => {
      console.error(`::error title=Site preview::${error.message}`);
      process.exit(1);
    });
}

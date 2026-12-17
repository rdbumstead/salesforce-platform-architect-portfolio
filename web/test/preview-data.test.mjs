import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  checkAnswer,
  fileProblem,
  findAnswer,
  linkOnPath,
  mergeResults,
  prepare,
  trustedRun,
  writeChecked
} from '../build/preview-data.mjs';

// The Site preview job of a pull request run takes its data from Site Preview Read. These tests
// pin that the answer must be for this run, attempt, head and pull request, that it is taken only
// from Site Preview Read on main, that a failed answer stops the preview, that left out reads
// take the sample data, and that no read or write goes through a link or a second hard link.

const HEAD = 'a'.repeat(40);
const EXPECTED = { pr: '12', head: HEAD, run: '345', attempt: '1' };
const REPO = 'owner/repo';

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'preview-data-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const RESULTS = {
  version: 1,
  orgId: '00D000000000001',
  readAt: '2026-12-08T00:00:00.000Z',
  results: { 'A.b': { value: 1 } },
  notServed: ['New.read'],
  skipped: [{ key: 'Left.byMain', reason: 'The read is not one main reads.' }]
};

function setUp(dir, { outcome = 'read', answer = {}, results = RESULTS, leftOut = ['Left.byPr'] } = {}) {
  const web = path.join(dir, 'web');
  fs.mkdirSync(path.join(web, 'fixtures'), { recursive: true });
  fs.writeFileSync(
    path.join(web, 'fixtures/reads.json'),
    JSON.stringify({
      'A.b': { value: 'sample' },
      'New.read': 'sample new',
      'Left.byMain': 'sample main',
      'Left.byPr': 'sample pr',
      Unused: 1
    })
  );
  fs.writeFileSync(path.join(web, 'fixtures/resume-snapshot.json'), '{"version":1}\n');
  const answerDir = path.join(dir, 'answer');
  fs.mkdirSync(answerDir);
  fs.writeFileSync(
    path.join(answerDir, 'answer.json'),
    JSON.stringify({ version: 1, pr: 12, head: HEAD, run: 345, attempt: 1, outcome, reason: 'why', ...answer })
  );
  if (results) {
    fs.mkdirSync(path.join(answerDir, 'op.site-export.out'));
    fs.writeFileSync(path.join(answerDir, 'op.site-export.out', 'results.json'), JSON.stringify(results));
  }
  const request = path.join(dir, 'request', 'request.json');
  fs.mkdirSync(path.dirname(request));
  fs.writeFileSync(request, JSON.stringify({ version: 1, expandDocs: false, reads: [], leftOut }));
  return { web, answerDir, request, options: { ...EXPECTED, answer: answerDir, request, web } };
}

function canLink(t, make) {
  try {
    make();
    return true;
  } catch (error) {
    t.skip(`this machine cannot make that link (${error.code})`);
    return false;
  }
}

test('an answer for another run, attempt, head or pull request is refused', () => {
  const answer = { version: 1, pr: 12, head: HEAD, run: 345, attempt: 1, outcome: 'read', reason: '' };
  assert.equal(checkAnswer(answer, EXPECTED).outcome, 'read');
  for (const [field, value] of [
    ['run', 346],
    ['attempt', 2],
    ['head', 'b'.repeat(40)],
    ['pr', 13]
  ]) {
    assert.throws(() => checkAnswer({ ...answer, [field]: value }, EXPECTED), new RegExp(`for ${field}`), field);
  }
  assert.throws(() => checkAnswer({ ...answer, outcome: 'maybe' }, EXPECTED), /no outcome/);
  assert.throws(() => checkAnswer({ ...answer, version: 2 }, EXPECTED), /shape/);
  assert.equal(checkAnswer({ ...answer, pr: null, outcome: 'failed' }, EXPECTED).outcome, 'failed');
});

test('a read writes the data, the manifest and the sample snapshot', (t) => {
  const { web, options } = setUp(tempDir(t));
  const result = prepare(options, () => new Date('2026-12-08T01:00:00.000Z'));
  assert.equal(result.outcome, 'read');
  const reads = JSON.parse(fs.readFileSync(path.join(web, '.data/reads.json'), 'utf8'));
  assert.deepEqual(reads, { 'A.b': { value: 1 }, 'New.read': 'sample new', 'Left.byMain': 'sample main', 'Left.byPr': 'sample pr' });
  const manifest = JSON.parse(fs.readFileSync(path.join(web, '.data/manifest.json'), 'utf8'));
  assert.equal(manifest.fixture, false);
  assert.equal(manifest.preview, true);
  assert.equal(manifest.commit, HEAD);
  assert.equal(manifest.reads, 4);
  assert.deepEqual(manifest.sampleReads, ['Left.byMain', 'Left.byPr', 'New.read']);
  assert.equal(fs.readFileSync(path.join(web, 'functions/_generated/resume-snapshot.json'), 'utf8'), '{"version":1}\n');
});

test('reserve and none write nothing, and failed carries its reason', (t) => {
  for (const outcome of ['reserve', 'none', 'failed']) {
    const { web, options } = setUp(fs.mkdtempSync(path.join(tempDir(t), `${outcome}-`)), { outcome, results: null });
    const result = prepare(options);
    assert.equal(result.outcome, outcome);
    assert.equal(fs.existsSync(path.join(web, '.data')), false, outcome);
    if (outcome === 'failed') assert.equal(result.reason, 'why');
  }
});

test('a missing results file or results of the wrong shape stop the preview', (t) => {
  const missing = setUp(fs.mkdtempSync(path.join(tempDir(t), 'missing-')), { results: null });
  assert.throws(() => prepare(missing.options), /results\.json is missing/);
  const wrong = setUp(fs.mkdtempSync(path.join(tempDir(t), 'wrong-')), { results: { version: 1, results: [] } });
  assert.throws(() => prepare(wrong.options), /shape/);
});

test('an unsigned results.json beside the answer is never read', (t) => {
  const unsigned = setUp(fs.mkdtempSync(path.join(tempDir(t), 'unsigned-')), { results: null });
  fs.writeFileSync(path.join(unsigned.answerDir, 'results.json'), JSON.stringify(RESULTS));
  assert.throws(() => prepare(unsigned.options), /results\.json is missing/);
});

test('result keys are data, so a __proto__ key changes no prototype', () => {
  const results = JSON.parse('{"version":1,"results":{"__proto__":{"polluted":true}},"notServed":[],"skipped":[]}');
  const merged = mergeResults(results, ['__proto__'], JSON.parse('{"__proto__":{"sample":true}}'));
  assert.equal({}.polluted, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(merged.reads)), JSON.parse('{"__proto__":{"polluted":true}}'));
  assert.deepEqual(merged.sampleReads, []);
});

test('a junction or link on a folder is refused for reads and writes', (t) => {
  const dir = tempDir(t);
  const { web, answerDir, options } = setUp(dir);
  const elsewhere = path.join(dir, 'elsewhere');
  fs.mkdirSync(elsewhere);
  if (!canLink(t, () => fs.symlinkSync(elsewhere, path.join(web, '.data'), 'junction'))) return;
  assert.equal(linkOnPath(web, '.data'), path.join(web, '.data'));
  assert.throws(() => prepare(options), /is a link/);
  assert.deepEqual(fs.readdirSync(elsewhere), []);
  const linkedAnswer = path.join(dir, 'linked-answer');
  fs.symlinkSync(answerDir, linkedAnswer, 'junction');
  assert.throws(() => prepare({ ...options, answer: linkedAnswer }), /is a link/);
});

test('a file with a second hard link is neither read nor written', (t) => {
  const dir = tempDir(t);
  const { web, answerDir, options } = setUp(dir);
  const victim = path.join(dir, 'victim.txt');
  fs.writeFileSync(victim, 'ORIGINAL');
  fs.mkdirSync(path.join(web, '.data'));
  if (!canLink(t, () => fs.linkSync(victim, path.join(web, '.data', 'reads.json')))) return;
  assert.match(fileProblem(path.join(web, '.data', 'reads.json')), /another hard link/);
  assert.throws(() => prepare(options), /another hard link/);
  assert.equal(fs.readFileSync(victim, 'utf8'), 'ORIGINAL');
  fs.rmSync(path.join(web, '.data'), { recursive: true });
  const outside = path.join(dir, 'secret.json');
  fs.writeFileSync(outside, '{}');
  fs.rmSync(path.join(answerDir, 'op.site-export.out', 'results.json'));
  fs.linkSync(outside, path.join(answerDir, 'op.site-export.out', 'results.json'));
  assert.throws(() => prepare(options), /another hard link/);
});

test('a symbolic link to a file is neither read nor written', (t) => {
  const dir = tempDir(t);
  const { web, options } = setUp(dir);
  const victim = path.join(dir, 'victim2.txt');
  fs.writeFileSync(victim, 'ORIGINAL2');
  const target = path.join(web, 'functions/_generated/resume-snapshot.json');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (!canLink(t, () => fs.symlinkSync(victim, target, 'file'))) return;
  assert.throws(() => writeChecked(web, 'functions/_generated/resume-snapshot.json', 'x'), /is a link/);
  assert.throws(() => prepare(options), /is a link/);
  assert.equal(fs.readFileSync(victim, 'utf8'), 'ORIGINAL2');
});

test('a plain file already there is replaced by a new file', (t) => {
  const dir = tempDir(t);
  fs.mkdirSync(path.join(dir, 'web/.data'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'web/.data/reads.json'), 'old');
  writeChecked(path.join(dir, 'web'), '.data/reads.json', 'new');
  assert.equal(fs.readFileSync(path.join(dir, 'web/.data/reads.json'), 'utf8'), 'new');
});

const TRUSTED = {
  path: '.github/workflows/site-preview.yml',
  event: 'workflow_run',
  head_branch: 'main',
  repository: { full_name: REPO },
  head_repository: { full_name: REPO }
};

test('only Site Preview Read on main, started by workflow_run, is trusted', () => {
  assert.equal(trustedRun(TRUSTED, REPO), true);
  for (const [name, change] of Object.entries({
    'a pull request run': { event: 'pull_request' },
    'another branch': { head_branch: 'feature' },
    'another workflow file': { path: '.github/workflows/site.yml' },
    'another repository': { repository: { full_name: 'someone/else' } },
    'another head repository': { head_repository: { full_name: 'someone/else' } }
  })) {
    assert.equal(trustedRun({ ...TRUSTED, ...change }, REPO), false, name);
  }
});

function fakeGitHub(artifactsByCall, runs) {
  const seen = [];
  let call = 0;
  const fetchImpl = async (url) => {
    seen.push(url);
    if (url.includes('/actions/artifacts?')) {
      const artifacts = artifactsByCall[Math.min(call, artifactsByCall.length - 1)];
      call += 1;
      return { ok: true, json: async () => ({ artifacts }) };
    }
    const id = url.split('/').pop();
    return runs[id] ? { ok: true, json: async () => runs[id] } : { ok: false, status: 404 };
  };
  return { fetchImpl, seen };
}

test('the answer is found only from a trusted run, and an impostor artifact is passed over', async () => {
  const name = 'site-read-345-1';
  const impostor = { name, expired: false, created_at: '2026-12-08T02:00:00Z', workflow_run: { id: 900 } };
  const trusted = { name, expired: false, created_at: '2026-12-08T01:00:00Z', workflow_run: { id: 901 } };
  const { fetchImpl } = fakeGitHub([[impostor], [impostor, trusted]], {
    900: { ...TRUSTED, event: 'pull_request', head_branch: 'feature' },
    901: TRUSTED
  });
  const found = await findAnswer({
    api: 'https://api',
    repo: REPO,
    token: 't',
    runId: '345',
    attempt: '1',
    tries: 3,
    fetchImpl,
    sleep: async () => {}
  });
  assert.deepEqual(found, { run: 901 });
});

test('no trusted answer in time is null', async () => {
  const { fetchImpl, seen } = fakeGitHub([[]], {});
  const found = await findAnswer({
    api: 'https://api',
    repo: REPO,
    token: 't',
    runId: '345',
    attempt: '1',
    tries: 3,
    fetchImpl,
    sleep: async () => {}
  });
  assert.equal(found, null);
  assert.equal(seen.length, 3);
  assert.match(seen[0], /name=site-read-345-1/);
});

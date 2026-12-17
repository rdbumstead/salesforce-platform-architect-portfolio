import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { bindingProblem, checkRead, claimsRead } from '../build/verify-read.mjs';

// glassops evidence verify-results proves who signed the read and that the results folder matches
// the statement. It does not compare run ids. These tests pin that the build compares the
// statement's pull request run and attempt with its own, refuses a statement that is missing,
// unreadable or missing a field, and uses only the results file the statement covers.

const ENV = { GITHUB_RUN_ID: '345', GITHUB_RUN_ATTEMPT: '2' };
const STATEMENT = { version: 1, pull_request: { run_id: 345, run_attempt: 2 }, run: { id: 999, attempt: 1 } };
const SCRIPT = fileURLToPath(new URL('../build/verify-read.mjs', import.meta.url));

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-read-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function setUp(dir, { statement = STATEMENT, results = '{"version":1}', outcome = 'read' } = {}) {
  fs.writeFileSync(path.join(dir, 'answer.json'), JSON.stringify({ version: 1, outcome }));
  if (statement !== null) {
    fs.writeFileSync(path.join(dir, 'op.site-export.results.json'), typeof statement === 'string' ? statement : JSON.stringify(statement));
  }
  if (results !== null) {
    fs.mkdirSync(path.join(dir, 'op.site-export.out'));
    fs.writeFileSync(path.join(dir, 'op.site-export.out', 'results.json'), results);
  }
  return dir;
}

test('a statement for this run and attempt matches, as numbers or as strings', () => {
  assert.equal(bindingProblem(STATEMENT, ENV), null);
  assert.equal(bindingProblem({ pull_request: { run_id: '345', run_attempt: '2' } }, ENV), null);
});

test('another run id or another attempt is refused, and the message names both', () => {
  assert.match(bindingProblem({ pull_request: { run_id: 346, run_attempt: 2 } }, ENV), /run 346, and this run is 345/);
  assert.match(bindingProblem({ pull_request: { run_id: 345, run_attempt: 1 } }, ENV), /attempt 1, and this attempt is 2/);
});

test('the read own run block is not what is compared', () => {
  const onlyReadRun = { pull_request: { run_id: 1, run_attempt: 1 }, run: { id: 345, attempt: 2 } };
  assert.match(bindingProblem(onlyReadRun, ENV), /run 1/);
});

test('a missing field or block is refused', () => {
  assert.match(bindingProblem({}, ENV), /no pull_request block/);
  assert.match(bindingProblem({ pull_request: [] }, ENV), /no pull_request block/);
  assert.match(bindingProblem({ pull_request: { run_attempt: 2 } }, ENV), /no pull_request\.run_id/);
  assert.match(bindingProblem({ pull_request: { run_id: 345 } }, ENV), /no pull_request\.run_attempt/);
  assert.match(bindingProblem({ pull_request: { run_id: null, run_attempt: 2 } }, ENV), /no pull_request\.run_id/);
  assert.match(bindingProblem({ pull_request: { run_id: '34x', run_attempt: 2 } }, ENV), /no pull_request\.run_id/);
  assert.match(bindingProblem('text', ENV), /not a JSON object/);
  assert.match(bindingProblem(null, ENV), /not a JSON object/);
});

test('a run with no run id or attempt of its own matches nothing', () => {
  assert.match(bindingProblem(STATEMENT, {}), /GITHUB_RUN_ID/);
  assert.match(bindingProblem(STATEMENT, { GITHUB_RUN_ID: '345' }), /GITHUB_RUN_ATTEMPT/);
  assert.match(bindingProblem(STATEMENT, { GITHUB_RUN_ID: '', GITHUB_RUN_ATTEMPT: '2' }), /GITHUB_RUN_ID/);
});

test('a matching statement with its results file passes, and nothing is rewritten', (t) => {
  const dir = setUp(tempDir(t));
  const before = fs.readFileSync(path.join(dir, 'op.site-export.results.json'));
  assert.deepEqual(checkRead({ answer: dir, env: ENV }), { ok: true });
  assert.deepEqual(fs.readFileSync(path.join(dir, 'op.site-export.results.json')), before);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['answer.json', 'op.site-export.out', 'op.site-export.results.json']);
});

test('a statement given by path is used in place of the default', (t) => {
  const dir = setUp(tempDir(t), { statement: null });
  const elsewhere = path.join(tempDir(t), 's.json');
  fs.writeFileSync(elsewhere, JSON.stringify(STATEMENT));
  assert.equal(checkRead({ answer: dir, statement: elsewhere, env: ENV }).ok, true);
});

test('each mismatch fails the run binding check', (t) => {
  for (const [name, statement] of [
    ['run', { pull_request: { run_id: 1, run_attempt: 2 } }],
    ['attempt', { pull_request: { run_id: 345, run_attempt: 9 } }],
    ['missing block', { run: { id: 345 } }],
    ['missing field', { pull_request: { run_id: 345 } }]
  ]) {
    const dir = setUp(fs.mkdtempSync(path.join(tempDir(t), `${name.replace(' ', '-')}-`)), { statement });
    const result = checkRead({ answer: dir, env: ENV });
    assert.equal(result.ok, false, name);
    assert.equal(result.check, 'run binding', name);
  }
});

test('a missing or unreadable statement fails the run binding check', (t) => {
  const missing = setUp(fs.mkdtempSync(path.join(tempDir(t), 'missing-')), { statement: null });
  const none = checkRead({ answer: missing, env: ENV });
  assert.equal(none.ok, false);
  assert.match(none.problem, /op\.site-export\.results\.json is missing/);
  const broken = setUp(fs.mkdtempSync(path.join(tempDir(t), 'broken-')), { statement: '{not json' });
  assert.match(checkRead({ answer: broken, env: ENV }).problem, /is not JSON/);
  assert.equal(checkRead({ env: ENV }).ok, false);
});

test('a missing results file fails the signed results check', (t) => {
  const dir = setUp(tempDir(t), { results: null });
  const result = checkRead({ answer: dir, env: ENV });
  assert.equal(result.ok, false);
  assert.equal(result.check, 'signed results');
  assert.match(result.problem, /results\.json is missing/);
});

test('an unsigned results.json beside the answer does not stand in for the signed file', (t) => {
  const dir = setUp(tempDir(t), { results: null });
  fs.writeFileSync(path.join(dir, 'results.json'), '{}');
  assert.equal(checkRead({ answer: dir, env: ENV }).check, 'signed results');
});

test('a results folder that is a link is refused', (t) => {
  const dir = setUp(tempDir(t), { results: null });
  const elsewhere = tempDir(t);
  fs.writeFileSync(path.join(elsewhere, 'results.json'), '{}');
  try {
    fs.symlinkSync(elsewhere, path.join(dir, 'op.site-export.out'), 'junction');
  } catch (error) {
    t.skip('links are not allowed here');
    return;
  }
  const result = checkRead({ answer: dir, env: ENV });
  assert.equal(result.ok, false);
  assert.match(result.problem, /is a link/);
});

test('only an answer that claims a read carries a statement', (t) => {
  assert.equal(claimsRead(setUp(fs.mkdtempSync(path.join(tempDir(t), 'read-')))), true);
  for (const outcome of ['reserve', 'none', 'failed']) {
    assert.equal(claimsRead(setUp(fs.mkdtempSync(path.join(tempDir(t), `${outcome}-`)), { outcome })), false, outcome);
  }
  assert.equal(claimsRead(tempDir(t)), false);
});

test('the command exits 1 with one line naming the failed check, and 0 on a match', (t) => {
  const dir = setUp(tempDir(t));
  const run = (args, env) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });
  const ok = run(['check', '--answer', dir], ENV);
  assert.equal(ok.status, 0, ok.stderr);
  const wrong = run(['check', '--answer', dir], { GITHUB_RUN_ID: '1', GITHUB_RUN_ATTEMPT: '2' });
  assert.equal(wrong.status, 1);
  assert.match(wrong.stderr, /^::error title=Site preview::The signed read failed the run binding check: /);
  assert.equal(wrong.stderr.trim().split('\n').length, 1);
  assert.equal(run(['check'], ENV).status, 2);
  const out = path.join(tempDir(t), 'output');
  assert.equal(run(['outcome', '--answer', dir], { ...ENV, GITHUB_OUTPUT: out }).status, 0);
  assert.equal(fs.readFileSync(out, 'utf8'), 'signed=true\n');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyToReads,
  applyValidateFigures,
  coverageFrom,
  stripFromReads,
  validateUrl
} from '../build/governance-validate.mjs';

// The Governance page shows test figures only from the public validation file of each deploy.
// These tests use an injected fetch, so none of them reaches the network.

const GOOD = {
  schema: 'glassops.result/v1',
  step: 'validate',
  status: 'pass',
  facts: {
    'salesforce.tests_total': 1687,
    'salesforce.tests_failed': 0,
    'validate.test_level': 'RunLocalTests',
    'salesforce.coverage.AlphaClass.lines': 10000,
    'salesforce.coverage.AlphaClass.lines_covered': 9950,
    'salesforce.coverage.BetaClass.lines': 1602,
    'salesforce.coverage.BetaClass.lines_covered': 1552
  }
};

function reply(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) };
}

function evidence() {
  return {
    governedTotal: 3,
    runs: [
      { runId: '46886221381', workflow: 'deploy', permitId: 'p1', testsRun: 5, testsPassed: 5, coverage: 80 },
      { runId: '46886221382', workflow: 'drill', permitId: 'd1', testsRun: 1, testsPassed: 0, coverage: 10 }
    ]
  };
}

const quiet = () => {};

test('a good validation file sets the three figures and drops the old ones', async () => {
  const urls = [];
  const fetchFn = async (url, init) => {
    urls.push([String(url), init.redirect]);
    return reply(GOOD);
  };
  const result = await applyValidateFigures(evidence(), { fetchFn, warn: quiet });
  const run = result.runs[0];
  assert.equal(run.validateTestsRun, 1687);
  assert.equal(run.validateTestsFailed, 0);
  assert.equal(run.validateCoverage, 99.1);
  assert.deepEqual(urls, [
    [
      'https://github.com/rdbumstead/salesforce-platform-architect-portfolio/releases/download/governance-evidence/46886221381-validate.json',
      'follow'
    ]
  ]);
  assert.ok(!('testsRun' in run) && !('testsPassed' in run) && !('coverage' in run));
});

test('the coverage is summed lines covered over summed lines', () => {
  assert.equal(coverageFrom(GOOD.facts), 99.1);
  assert.equal(coverageFrom({ 'salesforce.coverage.A.lines': 3, 'salesforce.coverage.A.lines_covered': 1 }), 33.3);
});

test('a 404 leaves the figures out, warns once and keeps the build going', async () => {
  const warnings = [];
  const result = await applyValidateFigures(evidence(), { fetchFn: async () => reply('Not Found', 404), warn: (line) => warnings.push(line) });
  const run = result.runs[0];
  assert.ok(!('validateTestsRun' in run) && !('validateCoverage' in run));
  assert.ok(!('testsRun' in run) && !('coverage' in run));
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /46886221381/);
});

test('a network error is handled the same way', async () => {
  const warnings = [];
  const fetchFn = async () => {
    throw new Error('socket hang up');
  };
  const result = await applyValidateFigures(evidence(), { fetchFn, warn: (line) => warnings.push(line) });
  assert.ok(!('validateTestsRun' in result.runs[0]));
  assert.equal(warnings.length, 1);
});

test('bad JSON leaves the figures out', async () => {
  const warnings = [];
  const result = await applyValidateFigures(evidence(), { fetchFn: async () => reply('{not json'), warn: (line) => warnings.push(line) });
  assert.ok(!('validateTestsRun' in result.runs[0]));
  assert.equal(warnings.length, 1);
});

test('a wrong schema or a wrong step leaves the figures out', async () => {
  for (const body of [{ ...GOOD, schema: 'other/v1' }, { ...GOOD, step: 'verify' }, null, []]) {
    const warnings = [];
    const result = await applyValidateFigures(evidence(), { fetchFn: async () => reply(body), warn: (line) => warnings.push(line) });
    assert.ok(!('validateTestsRun' in result.runs[0]));
    assert.ok(!('validateCoverage' in result.runs[0]));
    assert.equal(warnings.length, 1);
  }
});

test('a file with no class lines gives the test counts and no coverage', async () => {
  const body = { ...GOOD, facts: { 'salesforce.tests_total': 12, 'salesforce.tests_failed': 1 } };
  const result = await applyValidateFigures(evidence(), { fetchFn: async () => reply(body), warn: quiet });
  const run = result.runs[0];
  assert.equal(run.validateTestsRun, 12);
  assert.equal(run.validateTestsFailed, 1);
  assert.ok(!('validateCoverage' in run));
});

test('a figure that is not a finite number of the right kind is left out', async () => {
  const body = {
    ...GOOD,
    facts: {
      'salesforce.tests_total': '1687',
      'salesforce.tests_failed': -1,
      'salesforce.coverage.A.lines': 'many',
      'salesforce.coverage.A.lines_covered': 5
    }
  };
  const result = await applyValidateFigures(evidence(), { fetchFn: async () => reply(body), warn: quiet });
  const run = result.runs[0];
  assert.ok(!('validateTestsRun' in run) && !('validateTestsFailed' in run) && !('validateCoverage' in run));
});

test('a run id that is not all digits is never fetched', async () => {
  const calls = [];
  const data = { runs: [{ runId: '123/../x', workflow: 'deploy', permitId: 'p', testsRun: 1 }, { runId: 'sample-deploy-1', workflow: 'deploy', permitId: 'p' }] };
  const result = await applyValidateFigures(data, { fetchFn: async (url) => (calls.push(url), reply(GOOD)), warn: quiet });
  assert.equal(calls.length, 0);
  assert.equal(validateUrl('123/../x'), null);
  assert.ok(!('testsRun' in result.runs[0]));
});

test('a deploy with no permit id is never fetched', async () => {
  const calls = [];
  const data = { runs: [{ runId: '555', workflow: 'deploy', permitId: '', testsRun: 1, coverage: 50 }, { runId: '556', workflow: 'deploy', testsPassed: 1 }] };
  const result = await applyValidateFigures(data, { fetchFn: async (url) => (calls.push(url), reply(GOOD)), warn: quiet });
  assert.equal(calls.length, 0);
  assert.deepEqual(result.runs, [{ runId: '555', workflow: 'deploy', permitId: '' }, { runId: '556', workflow: 'deploy' }]);
});

test('a drill gets no validate fields and loses the old ones', async () => {
  const calls = [];
  const result = await applyValidateFigures(evidence(), { fetchFn: async (url) => (calls.push(String(url)), reply(GOOD)), warn: quiet });
  assert.equal(calls.length, 1);
  assert.deepEqual(result.runs[1], { runId: '46886221382', workflow: 'drill', permitId: 'd1' });
});

test('the old fields are removed even when the fetch worked or failed, in reads keyed by params', async () => {
  const reads = { 'GovernanceController.getGovernanceEvidence': evidence(), 'Other.read': { runs: [{ testsRun: 9 }] } };
  await applyToReads(reads, { fetchFn: async () => reply('no', 500), warn: quiet });
  assert.ok(!('testsRun' in reads['GovernanceController.getGovernanceEvidence'].runs[0]));
  assert.equal(reads['Other.read'].runs[0].testsRun, 9);
});

test('stripFromReads removes the old fields without fetching', () => {
  const reads = { 'GovernanceController.getGovernanceEvidence': evidence() };
  stripFromReads(reads);
  for (const run of reads['GovernanceController.getGovernanceEvidence'].runs) {
    assert.ok(!('testsRun' in run) && !('testsPassed' in run) && !('coverage' in run));
  }
});

test('no more than the set number of fetches run at once', async () => {
  const runs = Array.from({ length: 9 }, (_, i) => ({ runId: String(100 + i), workflow: 'deploy', permitId: 'p' }));
  let active = 0;
  let peak = 0;
  const fetchFn = async () => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active -= 1;
    return reply(GOOD);
  };
  await applyValidateFigures({ runs }, { fetchFn, concurrency: 3, warn: quiet });
  assert.ok(peak <= 3);
  assert.ok(runs.every((run) => run.validateTestsRun === 1687));
});

test('the leak scan allows the fields the build adds from the validation file', async () => {
  const { declaredNames } = await import('../build/leak-scan.mjs');
  const { VALIDATE_FIELDS } = await import('../build/governance-validate.mjs');
  const names = declaredNames();
  assert.deepEqual(VALIDATE_FIELDS, ['validateTestsRun', 'validateTestsFailed', 'validateCoverage']);
  VALIDATE_FIELDS.forEach((field) => assert.ok(names.has(field), field));
});

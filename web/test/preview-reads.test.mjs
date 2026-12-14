import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  LEFT_OUT,
  MAX_DEPTH,
  MAX_READS,
  checkRequest,
  classifyOutcome,
  decideAnswer,
  exportCalls,
  forbiddenCall,
  mainRules,
  runAnswer,
  runCheck,
  runOutcome,
  validateChecked,
  validateRequest,
  withinDepth
} from '../build/preview-reads.mjs';
import { BUILD_ONLY_CALLS, REQUEST_TIME_CALLS } from '../build/calls.mjs';
import { keyOf } from '../build/export.mjs';

// Site Preview Read runs main's copy of this file on a request the pull request run wrote. These
// tests pin main's rules: a forbidden call in any casing refuses the whole request, a call not
// exactly on the export allowlist or a key main's fixtures do not hold is left out, a deep value
// is refused before anything stringifies it, and only a reserve stop falls back to the fixtures.

const RULES = mainRules();
const request = (reads, extra = {}) => ({ version: 1, expandDocs: false, reads, ...extra });
const quiet = { log() {}, error() {} };

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'preview-reads-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('main rules come from the export allowlist and main fixtures', () => {
  assert.ok(RULES.calls.has('ResumeController.getHeader'));
  assert.ok(RULES.calls.has('ResumeSnapshotService.getSnapshot'), 'the allowlist serves the snapshot to the build');
  assert.ok(RULES.keys.has('ResumeController.getHeader'));
  assert.equal(RULES.keys.has('ResumeSnapshotService.getSnapshot'), false, 'no fixture key reads the snapshot');
  assert.deepEqual(exportCalls("x PARAMS_BY_CALL = new Map{ 'A.b' => new Set(), 'C.d' => new Set{ 'e' } };"), new Set(['A.b', 'C.d']));
});

test('every forbidden call refuses the whole request in any casing or spacing', () => {
  const forbidden = [...BUILD_ONLY_CALLS.keys(), ...REQUEST_TIME_CALLS];
  assert.ok(forbidden.length >= 9);
  for (const call of forbidden) {
    const [cls, method] = call.split('.');
    const variants = [
      call,
      call.toLowerCase(),
      call.toUpperCase(),
      `${cls.toLowerCase()}.${method}`,
      `${cls}.${method.charAt(0).toUpperCase()}${method.slice(1)}`,
      ` ${call}`,
      `${call} `,
      `${cls} . ${method}`,
      `${cls}_.${method}`
    ];
    for (const variant of variants) {
      assert.equal(forbiddenCall(variant), call, variant);
      const { request: checked, problems } = validateRequest(request([{ call: 'ResumeController.getHeader' }, { call: variant }]));
      assert.equal(checked, null, variant);
      assert.match(problems.join('\n'), new RegExp(`asks for ${call.replace('.', '\\.')}`), variant);
    }
  }
});

test('a forbidden call named in leftOut refuses the request too', () => {
  const { request: checked } = validateRequest(request([], { leftOut: ['resumesnapshotservice.GETSNAPSHOT'] }));
  assert.equal(checked, null);
  assert.ok(validateRequest(request([], { leftOut: ['New.call'] })).request);
});

test('a call not exactly on the allowlist is left out with sample data, not refused', () => {
  const reads = [
    { call: 'ResumeController.getHeader' },
    { call: 'resumecontroller.getheader' },
    { call: 'New.call' },
    { call: 'ApiLabController.invoke' }
  ];
  const { checked, problems } = checkRequest(request(reads), RULES);
  assert.deepEqual(problems, []);
  assert.deepEqual(checked.reads, [{ call: 'ResumeController.getHeader', params: {} }]);
  assert.deepEqual(
    checked.skipped.map((entry) => [entry.key, entry.reason]),
    [
      ['resumecontroller.getheader', LEFT_OUT.call],
      ['New.call', LEFT_OUT.call],
      ['ApiLabController.invoke', LEFT_OUT.call]
    ]
  );
});

test('only keys main fixtures hold are read, so a new parameter value is left out', () => {
  const reads = [
    { call: 'ResumeController.getResume', params: { persona: 'Architect' } },
    { call: 'ResumeController.getResume', params: { persona: 'Someone' } },
    { call: 'SourceController.getDoc', params: { docKey: 'sas' } },
    { call: 'SourceController.getDoc', params: { docKey: 'not-a-doc' } },
    { call: 'graphql', query: 'query Other{uiapi{query{Skill__c{edges{node{Id}}}}}}' }
  ];
  const { checked } = checkRequest(request(reads), RULES);
  assert.deepEqual(checked.reads.map(keyOf), [keyOf(reads[0]), keyOf(reads[2])]);
  assert.deepEqual(
    checked.skipped.map((entry) => entry.reason),
    [LEFT_OUT.key, LEFT_OUT.key, LEFT_OUT.key]
  );
});

test('a GraphQL read is sent with main text and only with the variables main sends', () => {
  const galleryKey = [...RULES.keys].find((key) => key.startsWith('graphql|') && key.includes('ProjectAssetGallery'));
  const params = JSON.parse(galleryKey.slice('graphql|'.length));
  const spaced = { call: 'graphql', query: `  ${params.query.replace(/\{/g, ' { ')}  `, variables: params.variables };
  const exact = { call: 'graphql', query: params.query, variables: params.variables };
  const otherPillar = { call: 'graphql', query: params.query, variables: { pillar: 'Z' } };
  // One extra field right after the query's first brace.
  const brace = params.query.indexOf('{') + 1;
  const extraField = { call: 'graphql', query: `${params.query.slice(0, brace)} Id ${params.query.slice(brace)}`, variables: params.variables };
  const { checked } = checkRequest(request([spaced, exact, otherPillar, extraField]), RULES);
  assert.deepEqual(checked.reads, [{ call: 'graphql', query: params.query, variables: params.variables }]);
  assert.deepEqual(
    checked.skipped.map((entry) => entry.reason),
    [LEFT_OUT.key, LEFT_OUT.key]
  );
});

test('a value nested deeper than the bound is refused before anything stringifies it', () => {
  let deepList = 'x';
  for (let i = 0; i < 5000; i += 1) deepList = [deepList];
  const deepObject = {};
  let cursor = deepObject;
  for (let i = 0; i < 100000; i += 1) {
    cursor.a = {};
    cursor = cursor.a;
  }
  for (const value of [
    request([{ call: 'X.y', params: { a: deepList } }]),
    request([{ call: 'graphql', query: 'q', variables: deepObject }]),
    request([{ call: 'X.y', params: { a: deepObject } }])
  ]) {
    const { request: checked, problems } = validateRequest(value);
    assert.equal(checked, null);
    assert.match(problems[0], /nests deeper/);
  }
  assert.equal(withinDepth({ a: [['x']] }, MAX_DEPTH), true);
  assert.equal(withinDepth({ a: { b: { c: { d: { e: { f: 1 } } } } } }, MAX_DEPTH), true);
  assert.equal(withinDepth({ a: { b: { c: { d: { e: { f: { g: 1 } } } } } } }, MAX_DEPTH), false);
});

test('a request of the wrong shape is refused whole', () => {
  for (const bad of [
    null,
    [],
    request([], { version: '1' }),
    request([], { expandDocs: 'true' }),
    request([], { extra: 1 }),
    request(Array.from({ length: MAX_READS + 1 }, () => ({ call: 'A.b' }))),
    request([{ call: 5 }]),
    request([{ call: 'A.b', params: [] }]),
    request([{ call: 'A.b', params: { 'not a word': 1 } }]),
    request([{ call: 'A.b', extra: 1 }]),
    request([{ call: 'graphql', query: ['q'] }]),
    request([], { leftOut: 'x' }),
    request([], { skipped: [] })
  ]) {
    assert.equal(validateRequest(bad).request, null, JSON.stringify(bad)?.slice(0, 80));
  }
});

test('the checked copy is read back only in its own shape', () => {
  const { checked } = checkRequest(request([{ call: 'ResumeController.getHeader' }, { call: 'New.call' }]), RULES);
  assert.ok(validateChecked(JSON.parse(JSON.stringify(checked))).request);
  assert.equal(validateChecked({ ...checked, skipped: [{ key: 'x', reason: 'made up' }] }).request, null);
  assert.equal(validateChecked({ ...checked, leftOut: [] }).request, null);
});

test('the check command writes the checked copy and refuses a link or an oversized file', (t) => {
  const dir = tempDir(t);
  const input = path.join(dir, 'request.json');
  const output = path.join(dir, 'out', 'reads.json');
  fs.writeFileSync(input, JSON.stringify(request([{ call: 'ResumeController.getHeader' }], { leftOut: ['New.call'] })));
  assert.equal(runCheck(input, output, { rules: RULES, log: quiet }), 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(output, 'utf8')), {
    version: 1,
    expandDocs: false,
    reads: [{ call: 'ResumeController.getHeader', params: {} }],
    skipped: []
  });
  fs.writeFileSync(input, 'x'.repeat(1048577));
  assert.equal(runCheck(input, output, { rules: RULES, log: quiet }), 1);
  fs.writeFileSync(input, '['.repeat(200000) + ']'.repeat(200000));
  assert.equal(runCheck(input, output, { rules: RULES, log: quiet }), 1);
  const real = path.join(dir, 'real.json');
  fs.writeFileSync(real, JSON.stringify(request([])));
  const linked = path.join(dir, 'linked.json');
  fs.linkSync(real, linked);
  assert.equal(runCheck(linked, output, { rules: RULES, log: quiet }), 1, 'a second hard link is refused');
});

const reserveOnly = {
  permit: {
    allow: false,
    checks: [
      { rule: 'read_only.code', outcome: 'pass' },
      { rule: 'reserve', outcome: 'fail' },
      { rule: 'validate_passed', outcome: 'skipped' }
    ]
  },
  gateResult: {
    status: 'fail',
    checks: [
      { name: 'reserve', status: 'fail' },
      { name: 'read_only.code', status: 'pass' }
    ]
  }
};

test('a read and an op reserve stop are the only outcomes from a gate that allowed', () => {
  assert.equal(classifyOutcome({ gateExit: 0, opExit: 0, permit: null, gateResult: null }), 'read');
  assert.equal(classifyOutcome({ gateExit: 0, opExit: 3, permit: null, gateResult: null }), 'reserve');
  for (const opExit of [1, 2, 4, null, -1]) {
    assert.equal(classifyOutcome({ gateExit: 0, opExit, permit: null, gateResult: null }), 'failed', String(opExit));
  }
});

test('a gate deny falls back only when the reserve alone denied', () => {
  assert.equal(classifyOutcome({ gateExit: 1, opExit: null, ...reserveOnly }), 'reserve');
  const variants = {
    'gate exit 2': { gateExit: 2 },
    'an op exit after a deny': { opExit: 1 },
    'allow true': { permit: { ...reserveOnly.permit, allow: true } },
    'a second deny': {
      permit: { ...reserveOnly.permit, checks: [...reserveOnly.permit.checks, { rule: 'read_only.flows', outcome: 'fail' }] }
    },
    'an unknown outcome': { permit: { ...reserveOnly.permit, checks: [...reserveOnly.permit.checks, { rule: 'x', outcome: 'maybe' }] } },
    'an evidence check that passed': {
      permit: { ...reserveOnly.permit, checks: [...reserveOnly.permit.checks, { rule: 'evidence.facts', outcome: 'pass' }] }
    },
    'an evidence reserve failure': { permit: { allow: false, checks: [{ rule: 'evidence.reserve', outcome: 'fail' }] } },
    'a check at status error': {
      gateResult: { status: 'fail', checks: [...reserveOnly.gateResult.checks, { name: 'read_only.code', status: 'error' }] }
    },
    'a gate result at status error': { gateResult: { ...reserveOnly.gateResult, status: 'error' } },
    'no gate result': { gateResult: null },
    'no PERMIT': { permit: null },
    'the deny is not the reserve': { permit: { allow: false, checks: [{ rule: 'read_only.code', outcome: 'fail' }] } }
  };
  for (const [name, change] of Object.entries(variants)) {
    assert.equal(classifyOutcome({ gateExit: 1, opExit: null, ...reserveOnly, ...change }), 'failed', name);
  }
});

test('the outcome command reads the PERMIT and gate result files', (t) => {
  const dir = tempDir(t);
  const permit = path.join(dir, 'permit.json');
  const result = path.join(dir, 'gate.json');
  fs.writeFileSync(permit, JSON.stringify(reserveOnly.permit));
  fs.writeFileSync(result, JSON.stringify(reserveOnly.gateResult));
  const said = [];
  const log = { log: (line) => said.push(line), error() {} };
  runOutcome({ gate: '1', op: 'none', permit, result }, log);
  runOutcome({ gate: '1', op: 'none', permit: path.join(dir, 'missing.json'), result }, log);
  runOutcome({ gate: '0', op: '3' }, log);
  runOutcome({ gate: '0', op: '0' }, log);
  runOutcome({ gate: 'x', op: '0' }, log);
  assert.deepEqual(said, ['reserve', 'failed', 'reserve', 'read', 'failed']);
});

test('the answer is failed whenever the request or the read job did not succeed', () => {
  const ok = { request: 'success', stop: '', reason: '', production: 'true', read: 'success', outcome: 'read' };
  assert.equal(decideAnswer(ok).outcome, 'read');
  assert.equal(decideAnswer({ ...ok, outcome: 'reserve' }).outcome, 'reserve');
  for (const result of ['failure', 'cancelled', 'skipped', '']) {
    assert.equal(decideAnswer({ ...ok, request: result }).outcome, 'failed', `request ${result}`);
  }
  for (const read of ['failure', 'cancelled', 'skipped', '']) {
    assert.equal(decideAnswer({ ...ok, read }).outcome, 'failed', `read ${read}`);
  }
  assert.equal(decideAnswer({ ...ok, outcome: '' }).outcome, 'failed');
  assert.equal(decideAnswer({ ...ok, outcome: 'failed' }).outcome, 'failed');
  assert.equal(decideAnswer({ ...ok, production: 'false', read: 'skipped', outcome: '' }).outcome, 'none');
  assert.equal(decideAnswer({ ...ok, production: 'false', read: 'failure', outcome: '' }).outcome, 'failed');
  assert.equal(decideAnswer({ ...ok, stop: 'none', reason: 'a bot', read: 'skipped' }).outcome, 'none');
  assert.equal(decideAnswer({ ...ok, stop: 'failed', reason: 'closed', read: 'skipped' }).outcome, 'failed');
  assert.equal(decideAnswer({ ...ok, stop: 'other' }).outcome, 'failed');
});

test('the answer command writes the answer and its outcome', (t) => {
  const dir = tempDir(t);
  const out = path.join(dir, 'answer', 'answer.json');
  const output = path.join(dir, 'output.txt');
  const before = process.env.GITHUB_OUTPUT;
  process.env.GITHUB_OUTPUT = output;
  t.after(() => {
    if (before === undefined) delete process.env.GITHUB_OUTPUT;
    else process.env.GITHUB_OUTPUT = before;
  });
  const head = 'a'.repeat(40);
  runAnswer(
    {
      out,
      pr: '12',
      head,
      run: '345',
      attempt: '2',
      request: 'success',
      stop: '',
      reason: '',
      production: 'true',
      read: 'success',
      outcome: 'reserve'
    },
    quiet
  );
  assert.deepEqual(JSON.parse(fs.readFileSync(out, 'utf8')), {
    version: 1,
    pr: 12,
    head,
    run: 345,
    attempt: 2,
    outcome: 'reserve',
    reason: 'The API reserve is reached.'
  });
  assert.match(fs.readFileSync(output, 'utf8'), /^outcome=reserve$/m);
  runAnswer(
    {
      out,
      pr: '',
      head: 'main',
      run: '345',
      attempt: '2',
      request: 'success',
      stop: '',
      reason: '',
      production: 'true',
      read: 'success',
      outcome: 'read'
    },
    quiet
  );
  assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).outcome, 'failed', 'an answer with no head is failed');
});

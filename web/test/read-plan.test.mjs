import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planRequest } from '../build/read-plan.mjs';

// The pull request run writes the read request with no login. These tests pin that it sends
// only reads whose key main's fixtures hold, lists the rest as left out, keeps a stable order,
// asks the org for the documents when a route reaches the document call, and reports a plan
// problem or a forbidden call.

const DOC = '\0site:apex:SourceController.getDoc';
const MAIN_KEYS = new Set(['AController.getA', 'SourceController.getDocs', 'ZController.getB']);

function fakePlan(byRoute) {
  return (route, modules, org) => {
    assert.deepEqual(org, { docKeys: [] }, 'the plan never sees document keys from the org');
    return byRoute[route.key] || { reads: [], problems: [] };
  };
}

test('reads main reads are sent once, sorted by key, and the rest are left out', () => {
  const routes = [{ key: 'home' }, { key: 'docs' }];
  const reachable = new Map([
    ['home', new Set(['x'])],
    ['docs', new Set([DOC])]
  ]);
  const plan = fakePlan({
    home: {
      reads: [
        { call: 'ZController.getB', params: {} },
        { call: 'AController.getA', params: {} },
        { call: 'NewController.getNew', params: {} }
      ],
      problems: []
    },
    docs: {
      reads: [
        { call: 'AController.getA', params: {} },
        { call: 'SourceController.getDocs', params: {} },
        { call: 'AController.getA', params: { mode: 'new' } }
      ],
      problems: []
    }
  });
  const { request, problems } = planRequest(routes, reachable, MAIN_KEYS, plan);
  assert.deepEqual(problems, []);
  assert.equal(request.expandDocs, true);
  assert.deepEqual(
    request.reads.map((read) => read.call),
    ['AController.getA', 'SourceController.getDocs', 'ZController.getB']
  );
  assert.deepEqual(request.leftOut, ['AController.getA|{"mode":"new"}', 'NewController.getNew']);
});

test('no route reaching the document call means no documents', () => {
  const { request } = planRequest([{ key: 'home' }], new Map([['home', new Set()]]), MAIN_KEYS, fakePlan({}));
  assert.equal(request.expandDocs, false);
  assert.deepEqual(request.reads, []);
  assert.deepEqual(request.leftOut, []);
});

test('a plan problem or a forbidden call is reported', () => {
  const withProblem = planRequest(
    [{ key: 'home' }],
    new Map(),
    MAIN_KEYS,
    fakePlan({ home: { reads: [], problems: ['home: getSourceFiles is imported but no View source key was found'] } })
  );
  assert.equal(withProblem.problems.length, 1);
  const refused = planRequest(
    [{ key: 'home' }],
    new Map(),
    MAIN_KEYS,
    fakePlan({ home: { reads: [{ call: 'ResumeSnapshotService.getSnapshot', params: {} }], problems: [] } })
  );
  assert.equal(refused.request, null);
  assert.equal(refused.problems.length, 1);
});

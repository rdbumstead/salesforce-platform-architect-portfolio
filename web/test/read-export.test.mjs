import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { documentReads, readForPreview, resultsPathProblem, runPreviewReads } from '../build/read-export.mjs';
import { LEFT_OUT, canonicalRequest, checkRequest, mainRules } from '../build/preview-reads.mjs';

// GlassOps runs this file from main under a read PERMIT. These tests pin that it reads only what
// main's rules allow, takes the documents from the org's own list, never reads the snapshot,
// keeps the left out reads for the preview's sample data, and writes only under its folder.

const RULES = mainRules();
const NOW = () => new Date('2026-12-08T00:00:00.000Z');

function fakeApi({ docs = [{ key: 'sas' }], notServed = [] } = {}) {
  const calls = [];
  return {
    calls,
    api: {
      async exportCall(connection, call, params) {
        calls.push(params && Object.keys(params).length ? `${call} ${JSON.stringify(params)}` : call);
        if (call === 'SourceController.getDocs') return docs;
        if (notServed.includes(call)) throw new Error('NOT_ALLOWED: Unknown call.');
        return { call };
      },
      async graphqlCall() {
        calls.push('graphql');
        return { data: {} };
      },
      async unverifiedIds() {
        return new Set();
      }
    }
  };
}

function checkedText(reads, expandDocs = false) {
  const { checked } = checkRequest({ version: 1, expandDocs, reads }, RULES);
  return canonicalRequest(checked);
}

test('only the allowed reads are run, and the left out ones are carried for the sample data', async () => {
  const { calls, api } = fakeApi();
  const text = checkedText([{ call: 'ResumeController.getHeader' }, { call: 'New.call' }]);
  const out = await readForPreview(text, { connection: { orgId: '00D000000000001' }, rules: RULES, api, now: NOW });
  assert.equal(out.code, 0);
  assert.deepEqual(calls, ['ResumeController.getHeader']);
  assert.deepEqual(Object.keys(out.output.results), ['ResumeController.getHeader']);
  assert.deepEqual(out.output.skipped, [{ key: 'New.call', reason: LEFT_OUT.call }]);
  assert.equal(out.output.orgId, '00D000000000001');
  assert.equal(out.output.readAt, '2026-12-08T00:00:00.000Z');
});

test('a checked file edited after the check is screened again', async () => {
  const { calls, api } = fakeApi();
  const edited = JSON.stringify({
    version: 1,
    expandDocs: false,
    reads: [
      { call: 'ResumeController.getResume', params: { persona: 'Someone' } },
      { call: 'Other.call', params: {} }
    ],
    skipped: []
  });
  const out = await readForPreview(edited, { connection: {}, rules: RULES, api, now: NOW });
  assert.equal(out.code, 0);
  assert.deepEqual(calls, []);
  assert.equal(out.output.skipped.length, 2);
});

test('a forbidden call, a pull request form or a deep value is refused before any read', async () => {
  const { calls, api } = fakeApi();
  // Written as text, because JSON.stringify itself overflows on a value this deep.
  const deep = `${'['.repeat(50000)}"x"${']'.repeat(50000)}`;
  const bad = [
    JSON.stringify({ version: 1, expandDocs: false, reads: [{ call: 'ResumeSnapshotService.getSnapshot' }], skipped: [] }),
    JSON.stringify({ version: 1, expandDocs: false, reads: [{ call: 'resumeSnapshotService.getsnapshot' }], skipped: [] }),
    JSON.stringify({ version: 1, expandDocs: false, reads: [], leftOut: [] }),
    `{"version":1,"expandDocs":false,"reads":[{"call":"X.y","params":{"a":${deep}}}],"skipped":[]}`,
    'not json'
  ];
  for (const text of bad) {
    const out = await readForPreview(text, { connection: {}, rules: RULES, api, now: NOW });
    assert.equal(out.code, 2, text.slice(0, 60));
  }
  assert.deepEqual(calls, []);
});

test('documents come from the org list, and a doc key of the wrong shape is not read', async () => {
  const { calls, api } = fakeApi({ docs: [{ key: 'sas' }, { key: 'new-doc' }, { key: '../x' }, { key: 5 }, null] });
  const out = await readForPreview(checkedText([{ call: 'SourceController.getDocs' }], true), {
    connection: {},
    rules: RULES,
    api,
    now: NOW
  });
  assert.equal(out.code, 0);
  assert.deepEqual(calls.sort(), [
    'SourceController.getDoc {"docKey":"new-doc"}',
    'SourceController.getDoc {"docKey":"sas"}',
    'SourceController.getDocs'
  ]);
  assert.ok(Object.keys(out.output.results).includes('SourceController.getDocs'));
  const { reads } = await documentReads({}, api);
  assert.equal(reads.length, 2);
});

test('a call the org does not serve yet is listed, any other failure throws', async () => {
  const { api } = fakeApi({ notServed: ['ResumeController.getHeader'] });
  const out = await runPreviewReads({}, [{ call: 'ResumeController.getHeader', params: {} }], api);
  assert.deepEqual(out.notServed, ['ResumeController.getHeader']);
  const failing = { ...api, exportCall: async () => Promise.reject(new Error('INVALID_SESSION_ID')) };
  await assert.rejects(runPreviewReads({}, [{ call: 'ResumeController.getHeader', params: {} }], failing), /INVALID_SESSION_ID/);
});

test('the results go only in results.json directly inside op.site-export.out', () => {
  const cwd = process.platform === 'win32' ? 'C:\\work' : '/work';
  const abs = (...parts) => path.resolve(cwd, ...parts);
  assert.equal(resultsPathProblem('.glassops/results/op.site-export.out/results.json', cwd), null);
  assert.equal(resultsPathProblem(abs('.glassops/results/op.site-export.out/results.json'), cwd), null);
  assert.equal(resultsPathProblem('op.site-export.out/results.json', cwd), null);
  assert.match(resultsPathProblem('results.json', cwd), /directly inside/);
  assert.match(resultsPathProblem('.glassops/site-read/results.json', cwd), /directly inside/);
  assert.match(resultsPathProblem('op.site-export.out/other.json', cwd), /directly inside/);
  assert.match(resultsPathProblem('op.site-export.out/sub/results.json', cwd), /directly inside/);
  assert.match(resultsPathProblem('op.site-export.out/../results.json', cwd), /directly inside/);
  assert.match(resultsPathProblem('op.other.out/results.json', cwd), /directly inside/);
  assert.match(resultsPathProblem('op.site-export.out', cwd), /directly inside/);
  assert.match(resultsPathProblem('', cwd), /No results path/);
  assert.match(resultsPathProblem(undefined, cwd), /No results path/);
});

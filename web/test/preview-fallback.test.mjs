import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runReads, keyOf } from '../build/export.mjs';

// A preview of a pull request that adds a read reads production before that read is deployed
// there. The export then answers NOT_ALLOWED: Unknown call. These tests pin when the preview
// may use the read's sample data and when the build must still fail.

const CONNECTION = { instanceUrl: 'https://example.my.salesforce.com', token: 'token', targetOrg: 'test' };
const KNOWN = { call: 'ProjectCardController.getBuildCounts' };
const NEW_READ = { call: 'GovernanceController.getGovernanceEvidence' };

/** The export behind fetch. An org from before SPAP-264 answers a list with its allowlist. */
function mockExport(t, answers, { lists = true } = {}) {
  const reply = (body, status = 200) => ({ status, text: async () => JSON.stringify(body) });
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (String(url).endsWith('/limits')) return reply({});
    const query = new URL(String(url)).searchParams;
    if (query.has('calls')) {
      if (!lists) return reply({ calls: {} });
      const entry = ({ call }) => {
        const { error, message } = answers[call] || {};
        return error ? { call, error, message } : { call, result: answers[call] };
      };
      return reply({ results: JSON.parse(query.get('calls')).map(entry) });
    }
    const call = query.get('call');
    const answer = answers[call];
    if (answer && answer.error) return reply({ call, error: answer.error, message: answer.message }, answer.status || 400);
    return reply({ call, result: answer });
  });
  t.mock.method(console, 'log', () => {});
}

for (const lists of [true, false]) {
  const org = lists ? 'an org that serves lists' : 'an org that serves one call at a time';
  test(`a preview uses the sample data for a read ${org} does not have yet, and says which`, async (t) => {
    const answers = {
      [KNOWN.call]: { apexPassed: 1 },
      [NEW_READ.call]: { error: 'NOT_ALLOWED', message: 'Unknown call.' }
    };
    mockExport(t, answers, { lists });
    const sample = { governedTotal: 7, runs: [] };
    const usedFallback = [];
    const results = await runReads({ ...CONNECTION }, [KNOWN, NEW_READ], {
      fallback: { [keyOf(NEW_READ)]: sample },
      usedFallback
    });
    assert.deepEqual(results[keyOf(KNOWN)], { apexPassed: 1 }, 'a served read still comes from the org');
    assert.deepEqual(results[keyOf(NEW_READ)], sample, 'the new read takes its sample data');
    assert.deepEqual(usedFallback, [keyOf(NEW_READ)]);
  });
}

test('a production build has no fallback, so a read the org does not serve fails the build', async (t) => {
  mockExport(t, { [NEW_READ.call]: { error: 'NOT_ALLOWED', message: 'Unknown call.' } });
  await assert.rejects(runReads(CONNECTION, [NEW_READ]), /NOT_ALLOWED: Unknown call/);
});

test('any other export failure still fails a preview, even with sample data for that read', async (t) => {
  mockExport(t, { [NEW_READ.call]: { error: 'CALL_FAILED', message: 'Something broke.', status: 500 } });
  await assert.rejects(
    runReads(CONNECTION, [NEW_READ], { fallback: { [keyOf(NEW_READ)]: { governedTotal: 1 } } }),
    /CALL_FAILED/
  );
});

test('a read with no sample data still fails a preview when the org does not serve it', async (t) => {
  mockExport(t, { [NEW_READ.call]: { error: 'NOT_ALLOWED', message: 'Unknown call.' } });
  await assert.rejects(runReads(CONNECTION, [NEW_READ], { fallback: {} }), /NOT_ALLOWED: Unknown call/);
});

// A GraphQL read never falls back. A field the org does not have, or the reader cannot read,
// answers FieldUndefined, with the quotes HTML encoded, and that fails every build.
const GRAPHQL_READ = { call: 'graphql', query: 'query { uiapi { query { Project_Skill__c { edges { node { Id } } } } } }' };
const UNDEFINED_ONE =
  "GraphQL query failed: Validation error (FieldUndefined@[uiapi/query/Project_Skill__c/edges/node/Project__r/Start_Date__c]) : Field &#39;Start_Date__c&#39; in type &#39;Project__c&#39; is undefined";

function mockGraphql(t, message) {
  const reply = (body, status = 200) => ({ status, text: async () => JSON.stringify(body) });
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (String(url).endsWith('/limits')) return reply({});
    if (String(url).includes('/query?q=')) return reply({ records: [] });
    return reply(message ? { errors: [{ message: message.replace(/^GraphQL query failed: /, '') }] } : { data: { ok: true } });
  });
  t.mock.method(console, 'log', () => {});
}

test('an undefined field fails every build, even with sample data for that read', async (t) => {
  mockGraphql(t, UNDEFINED_ONE);
  const fallback = { [keyOf(GRAPHQL_READ)]: { data: {}, errors: [] } };
  await assert.rejects(runReads(CONNECTION, [GRAPHQL_READ]), /FieldUndefined/);
  await assert.rejects(runReads(CONNECTION, [GRAPHQL_READ], { fallback }), /FieldUndefined/);
});

test('a GraphQL read that production answers is never replaced by sample data', async (t) => {
  mockGraphql(t, null);
  const results = await runReads(CONNECTION, [GRAPHQL_READ], {
    fallback: { [keyOf(GRAPHQL_READ)]: { data: { sample: true }, errors: [] } },
    usedFallback: []
  });
  assert.deepEqual(results[keyOf(GRAPHQL_READ)].data, { ok: true });
});

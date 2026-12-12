import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runReads, keyOf, onlyNewFieldsUndefined, parseNewFields } from '../build/export.mjs';

// A preview of a pull request that adds a read reads production before that read is deployed
// there. The export then answers NOT_ALLOWED: Unknown call. These tests pin when the preview
// may use the read's sample data and when the build must still fail.

const CONNECTION = { instanceUrl: 'https://example.my.salesforce.com', token: 'token', targetOrg: 'test' };
const KNOWN = { call: 'ProjectCardController.getBuildCounts' };
const NEW_READ = { call: 'GovernanceController.getGovernanceEvidence' };

function mockExport(t, answers) {
  const reply = (body, status = 200) => ({ status, text: async () => JSON.stringify(body) });
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (String(url).endsWith('/limits')) return reply({});
    const call = new URL(String(url)).searchParams.get('call');
    const answer = answers[call];
    if (answer && answer.error) return reply({ call, error: answer.error, message: answer.message }, answer.status || 400);
    return reply({ call, result: answer });
  });
  t.mock.method(console, 'log', () => {});
}

test('a preview uses the sample data for a read the org does not serve yet, and says which', async (t) => {
  mockExport(t, {
    [KNOWN.call]: { apexPassed: 1 },
    [NEW_READ.call]: { error: 'NOT_ALLOWED', message: 'Unknown call.' }
  });
  const sample = { governedTotal: 7, runs: [] };
  const usedFallback = [];
  const results = await runReads(CONNECTION, [KNOWN, NEW_READ], {
    fallback: { [keyOf(NEW_READ)]: sample },
    usedFallback
  });
  assert.deepEqual(results[keyOf(KNOWN)], { apexPassed: 1 }, 'a served read still comes from the org');
  assert.deepEqual(results[keyOf(NEW_READ)], sample, 'the new read takes its sample data');
  assert.deepEqual(usedFallback, [keyOf(NEW_READ)]);
});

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

// A pull request that adds a field, or opens one to the build user, previews against production
// before the field is there. The GraphQL answer is FieldUndefined, with the quotes HTML encoded.
const GRAPHQL_READ = { call: 'graphql', query: 'query { uiapi { query { Project_Skill__c { edges { node { Id } } } } } }' };
const UNDEFINED_ONE =
  "GraphQL query failed: Validation error (FieldUndefined@[uiapi/query/Project_Skill__c/edges/node/Project__r/Start_Date__c]) : Field &#39;Start_Date__c&#39; in type &#39;Project__c&#39; is undefined";
const UNDEFINED_TWO = `${UNDEFINED_ONE}; Validation error (FieldUndefined@[uiapi/query/Project_Skill__c/edges/node/Project__r/Date_Completed__c]) : Field &#39;Date_Completed__c&#39; in type &#39;Project__c&#39; is undefined`;

function mockGraphql(t, message) {
  const reply = (body, status = 200) => ({ status, text: async () => JSON.stringify(body) });
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (String(url).endsWith('/limits')) return reply({});
    if (String(url).includes('/query?q=')) return reply({ records: [] });
    return reply(message ? { errors: [{ message: message.replace(/^GraphQL query failed: /, '') }] } : { data: { ok: true } });
  });
  t.mock.method(console, 'log', () => {});
}

test('the message check names only fields it was told to expect', () => {
  const fields = ['Project__c.Start_Date__c', 'Project__c.Date_Completed__c'];
  assert.equal(onlyNewFieldsUndefined(UNDEFINED_ONE, fields), true);
  assert.equal(onlyNewFieldsUndefined(UNDEFINED_TWO, fields), true);
  assert.equal(onlyNewFieldsUndefined(UNDEFINED_TWO, ['Project__c.Start_Date__c']), false, 'one field is not named');
  assert.equal(onlyNewFieldsUndefined(UNDEFINED_ONE, []), false, 'no list, no fallback');
  assert.equal(onlyNewFieldsUndefined('GraphQL query failed: Syntax error', fields), false);
  assert.equal(onlyNewFieldsUndefined(`${UNDEFINED_ONE}; Syntax error`, fields), false, 'a mixed failure still fails');
  assert.deepEqual(parseNewFields(' A.B, C.D ,,'), ['A.B', 'C.D']);
  assert.deepEqual(parseNewFields(undefined), []);
});

test('a preview uses the sample data for a GraphQL read whose new field is not in production yet', async (t) => {
  mockGraphql(t, UNDEFINED_TWO);
  const sample = { data: { sample: true }, errors: [] };
  const usedFallback = [];
  const results = await runReads(CONNECTION, [GRAPHQL_READ], {
    fallback: { [keyOf(GRAPHQL_READ)]: sample },
    usedFallback,
    newFields: ['Project__c.Start_Date__c', 'Project__c.Date_Completed__c']
  });
  assert.deepEqual(results[keyOf(GRAPHQL_READ)], sample);
  assert.deepEqual(usedFallback, [keyOf(GRAPHQL_READ)]);
});

test('a misspelled field still fails a preview, because the pull request does not add it', async (t) => {
  mockGraphql(t, UNDEFINED_ONE);
  await assert.rejects(
    runReads(CONNECTION, [GRAPHQL_READ], {
      fallback: { [keyOf(GRAPHQL_READ)]: { data: {}, errors: [] } },
      newFields: ['Project__c.Other__c']
    }),
    /FieldUndefined/
  );
});

test('a production build still fails on an undefined field, with or without a list', async (t) => {
  mockGraphql(t, UNDEFINED_ONE);
  await assert.rejects(runReads(CONNECTION, [GRAPHQL_READ], { newFields: ['Project__c.Start_Date__c'] }), /FieldUndefined/);
  await assert.rejects(runReads(CONNECTION, [GRAPHQL_READ]), /FieldUndefined/);
});

test('a GraphQL read with no sample data still fails, even for a new field', async (t) => {
  mockGraphql(t, UNDEFINED_ONE);
  await assert.rejects(
    runReads(CONNECTION, [GRAPHQL_READ], { fallback: {}, newFields: ['Project__c.Start_Date__c'] }),
    /FieldUndefined/
  );
});

test('a GraphQL read that production answers is never replaced by sample data', async (t) => {
  mockGraphql(t, null);
  const results = await runReads(CONNECTION, [GRAPHQL_READ], {
    fallback: { [keyOf(GRAPHQL_READ)]: { data: { sample: true }, errors: [] } },
    usedFallback: [],
    newFields: ['Project__c.Start_Date__c']
  });
  assert.deepEqual(results[keyOf(GRAPHQL_READ)].data, { ok: true });
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { AFTER_PAINT_CALLS, readKey, setSiteData, lookup } from '../src/shims/site-data.js';
import { apexMethod, refreshApex, setRequestHandler, NOT_IN_BUILD } from '../src/shims/apex.js';
import { gql, graphqlParams, normalizeQuery, graphql } from '../src/shims/graphql.js';
import { keyOf, decodeEntities } from '../build/export.mjs';
import { siteOrigin, SALESFORCE_ORIGIN } from '../src/shims/site-host.js';
import { currentPageReference } from '../src/shims/navigation.js';

test('a read key sorts parameters and drops undefined ones', () => {
  assert.equal(readKey('A.b', { z: 1, a: 2, gone: undefined }), 'A.b|{"a":2,"z":1}');
  assert.equal(readKey('A.b', {}), 'A.b');
  assert.equal(readKey('A.b', { list: ['y', 'x'] }), 'A.b|{"list":["y","x"]}', 'list order is kept');
});

test('lookup answers inline reads and reports missing ones', async () => {
  setSiteData({ reads: { 'A.b': [1] }, lazy: {}, build: {} });
  assert.deepEqual(await lookup('A.b', {}), { found: true, value: [1] });
  const missing = await lookup('A.c', {});
  assert.equal(missing.found, false);
});

/** Runs a check with a fake fetch and a browser that reports its first paint when told to. */
async function withSlowPaint(check) {
  const kept = ['fetch', 'PerformanceObserver'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  const asked = [];
  const observers = [];
  const put = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  put('fetch', (url) => { asked.push(url); return Promise.resolve({ ok: true, json: () => Promise.resolve([{ path: url }]) }); });
  put('PerformanceObserver', class {
    static supportedEntryTypes = ['paint'];
    constructor(run) { observers.push(run); }
    observe() {}
    disconnect() {}
  });
  const paint = () => observers.forEach((run) => run({ getEntriesByName: () => [{}] }));
  try {
    await check({ asked, paint });
  } finally {
    kept.forEach(([name, was]) => (was ? Object.defineProperty(globalThis, name, was) : delete globalThis[name]));
  }
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test('the code behind View source is fetched after the first paint, and once for every reader', async () => {
  const call = 'SourceController.getSourceFiles';
  assert.ok(AFTER_PAINT_CALLS.has(call));
  setSiteData({ reads: {}, lazy: { [`${call}|{"sourceKey":"heroBanner"}`]: '/data/hero-code.json' }, build: {} });
  await withSlowPaint(async ({ asked, paint }) => {
    const first = lookup(call, { sourceKey: 'heroBanner' });
    const second = lookup(call, { sourceKey: 'heroBanner' });
    await settle();
    assert.deepEqual(asked, [], 'nothing is asked for before the first paint');
    paint();
    assert.deepEqual(await first, { found: true, value: [{ path: '/data/hero-code.json' }] });
    assert.deepEqual(await second, await first);
    assert.deepEqual(asked, ['/data/hero-code.json']);
  });
});

test('every other large read is fetched as soon as it is asked for', async () => {
  setSiteData({ reads: {}, lazy: { 'DecisionMatrixController.getMatrix': '/data/matrix.json' }, build: {} });
  await withSlowPaint(async ({ asked }) => {
    assert.equal((await lookup('DecisionMatrixController.getMatrix', {})).found, true);
    assert.deepEqual(asked, ['/data/matrix.json']);
  });
});

function wire(method, config) {
  const emitted = [];
  const adapter = new method.adapter((value) => emitted.push(value));
  adapter.connect();
  adapter.update(config);
  return new Promise((resolve) => setTimeout(() => resolve(emitted), 10));
}

test('a build time wire sends the build data', async () => {
  setSiteData({ reads: { 'R.get|{"persona":"Consultant"}': { ok: true } }, lazy: {}, build: {} });
  const emitted = await wire(apexMethod('R.get', 'build'), { persona: 'Consultant' });
  assert.deepEqual(emitted, [{ data: { ok: true }, error: undefined }]);
});

test('a wire with an undefined parameter is not provisioned, as on the platform', async () => {
  setSiteData({ reads: {}, lazy: {}, build: {} });
  const emitted = await wire(apexMethod('R.get', 'build'), { persona: undefined });
  assert.deepEqual(emitted, []);
});

test('a read missing from the build comes back as an error, never as data', async () => {
  setSiteData({ reads: {}, lazy: {}, build: {} });
  const [only] = await wire(apexMethod('R.get', 'build'), {});
  assert.equal(only.data, undefined);
  assert.equal(only.error.body.message, NOT_IN_BUILD);
});

test('a request time call rejects until the site functions exist', async () => {
  await assert.rejects(apexMethod('C.submit', 'request')({ a: 1 }), (error) => error.body.message === NOT_IN_BUILD);
  assert.equal(await refreshApex(), undefined);
});

test('refreshApex on a live wire reads the live value again and provides it', async () => {
  const call = 'GovernanceController.getPipelineStatus';
  setSiteData({ reads: { [call]: { state: 'build' } }, lazy: {}, build: {} });
  const answers = [{ state: 'green' }, { state: 'red' }];
  setRequestHandler(() => Promise.resolve(answers.shift()));
  try {
    const emitted = await wire(apexMethod(call, 'build'), {});
    assert.deepEqual(
      emitted.map((value) => value.data.state),
      ['build', 'green'],
      'the build data paints first, then the live reading'
    );
    await refreshApex(emitted[emitted.length - 1]);
    assert.equal(emitted[emitted.length - 1].data.state, 'red', 'a refresh shows the newer live state');
    setRequestHandler(() => Promise.reject(new Error('down')));
    await refreshApex(emitted[emitted.length - 1]);
    assert.equal(emitted[emitted.length - 1].data.state, 'red', 'a failed refresh keeps what is shown');
  } finally {
    setRequestHandler(null);
  }
});

test('the gql tag and the export file a query under the same key', () => {
  const text = `
    query ProjectAssetGallery($pillar: Picklist) {
      uiapi { query { Project__c(where: { Pillar__c: { eq: $pillar } }) { edges { node { Id } } } } }
    }`;
  const tagged = gql([text]);
  const shimKey = readKey('graphql', graphqlParams({ query: tagged, variables: { pillar: 'A' } }));
  assert.equal(shimKey, keyOf({ call: 'graphql', query: text, variables: { pillar: 'A' } }));
  assert.equal(normalizeQuery('a  {\n b }'), 'a{b}');
});

test('the graphql wire sends data and errors in the platform shape', async () => {
  const query = gql(['query Q { uiapi { query { Skill__c { edges { node { Id } } } } } }']);
  setSiteData({
    reads: { [readKey('graphql', graphqlParams({ query }))]: { data: { uiapi: {} }, errors: [] } },
    lazy: {},
    build: {}
  });
  const emitted = await wire({ adapter: graphql }, { query });
  assert.deepEqual(emitted[0].data, { uiapi: {} });
  assert.deepEqual(emitted[0].errors, []);
});

test('the page reference names the route the page was built for', () => {
  setSiteData({ reads: {}, lazy: {}, build: { routeName: 'Docs__c' } });
  assert.equal(currentPageReference().attributes.name, 'Docs__c');
});

test('a failed section load is dropped when the page is being left and thrown otherwise', async () => {
  const { unlessLeaving, setLeaving } = await import('../src/shims/leaving.js');
  const failure = new TypeError('Importing a module script failed.');
  setLeaving(false);
  assert.throws(() => unlessLeaving(failure), /Importing a module script failed/);
  setLeaving(true);
  assert.equal(unlessLeaving(failure), null);
  setLeaving(false);
});

test('the build decodes the HTML encoded text of a GraphQL response once', () => {
  const data = { node: { Name: { value: 'AI &amp; Innovation' }, list: ['a &lt; b', 'it&#39;s'], n: 3 } };
  assert.deepEqual(decodeEntities(data), { node: { Name: { value: 'AI & Innovation' }, list: ['a < b', "it's"], n: 3 } });
  assert.equal(decodeEntities('&amp;amp;'), '&amp;');
  assert.equal(decodeEntities('AI & Innovation'), 'AI & Innovation');
});

test('the static host gives the API Lab the Salesforce site origin, not its own', () => {
  setSiteData({ reads: {}, lazy: {}, build: {} });
  assert.equal(siteOrigin(), 'https://ryan-bumstead-dev-ed.develop.my.site.com');
  assert.equal(siteOrigin(), SALESFORCE_ORIGIN);
  setSiteData({ reads: {}, lazy: {}, build: { salesforceOrigin: 'https://example.test' } });
  assert.equal(siteOrigin(), 'https://example.test');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkCopy, loadFacts, pinnedDigest, readProductFacts, statusOf, MAX_AGE_DAYS } from '../build/product-facts.mjs';
import { readProductList, repoOf } from '../build/product-list.mjs';
import { rollup } from 'rollup';
import { sitePlugin } from '../build/site-plugin.mjs';

const NOW = new Date('2026-12-17T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const LIST = [{ key: 'tool', repo: 'https://github.com/a/tool' }];
const iso = (daysAgo) => `${new Date(NOW.getTime() - daysAgo * DAY).toISOString().slice(0, 19)}Z`;
const copy = (daysAgo, extra = {}) => ({
  readAt: iso(daysAgo),
  stale: false,
  products: { tool: { tag: 'v1.2.3', publishedAt: iso(daysAgo + 1), finalReleases: 2, archived: false, status: 'active', ...extra } }
});

function seedFile(data) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'facts-')), 'facts.json');
  fs.writeFileSync(file, JSON.stringify(data));
  return file;
}

/** Answers from a map of address to body, and fails for every other address. */
function answers(map) {
  return async (url) => {
    const key = Object.keys(map).find((part) => url.includes(part));
    if (key === undefined) return { ok: false, status: 503 };
    return { ok: true, json: async () => map[key] };
  };
}

const options = (get, seed) => ({ get, now: NOW, list: LIST, live: 'https://site.test/product-facts.json', seed, log() {} });

test('a good read keeps four fields and drops everything else a release says', async () => {
  const get = answers({
    'releases/latest': { tag_name: 'v2.0.0', published_at: iso(1), body: 'text that must not travel' },
    'releases?': [
      { tag_name: 'v2.0.0', draft: false, prerelease: false },
      { tag_name: 'v2.0.0-rc.1', draft: false, prerelease: true },
      { tag_name: 'v1.0.0', draft: false, prerelease: false }
    ],
    'repos/a/tool': { archived: false, description: 'nor this' }
  });
  assert.deepEqual(await readProductFacts({ get, now: NOW, list: LIST }), {
    readAt: '2026-12-17T12:00:00Z',
    stale: false,
    products: { tool: { tag: 'v2.0.0', publishedAt: iso(1), finalReleases: 2, archived: false, status: 'active' } }
  });
});

test('a failed read uses the newest good copy, marked stale with its own date', async () => {
  const seed = seedFile(copy(20));
  const live = await loadFacts(options(answers({ 'site.test': copy(2) }), seed));
  assert.equal(live.readAt, iso(2));
  assert.equal(live.stale, true);
  const committed = await loadFacts(options(answers({}), seed));
  assert.equal(committed.readAt, iso(20));
  assert.equal(committed.stale, true);
});

test('only a copy past the limit, or no copy at all, stops the build', async () => {
  const edge = await loadFacts(options(answers({}), seedFile(copy(MAX_AGE_DAYS))));
  assert.equal(edge.stale, true);
  await assert.rejects(loadFacts(options(answers({}), seedFile(copy(MAX_AGE_DAYS + 1)))), /more than 30 days ago/);
  await assert.rejects(loadFacts(options(answers({}), seedFile({}))), /no earlier copy is usable/);
});

test('a copy with a broken field or a date in the future is refused', () => {
  assert.equal(checkCopy(copy(1, { tag: '<b>v1</b>' }), NOW), null);
  assert.equal(checkCopy(copy(1, { publishedAt: 'yesterday' }), NOW), null);
  assert.equal(checkCopy(copy(1, { finalReleases: '2' }), NOW), null);
  assert.equal(checkCopy(copy(-3), NOW), null);
  assert.equal(checkCopy(null, NOW), null);
});

/** Records every call with its headers, and answers each the way its service would. */
function recorder(digest, { githubDown = false } = {}) {
  const calls = [];
  const get = async (url, init = {}) => {
    calls.push({ url, headers: init.headers || {} });
    const reply = (body) => ({ ok: true, json: async () => body, headers: { get: () => digest } });
    if (url.startsWith('https://api.github.com/')) {
      if (githubDown) return { ok: false, status: 503 };
      if (url.includes('/releases/latest')) return reply({ tag_name: 'v1.0.0', published_at: iso(1) });
      if (url.includes('/releases?')) return reply([{ tag_name: 'v1.0.0', draft: false, prerelease: false }]);
      return reply({ archived: false });
    }
    if (url.startsWith('https://ghcr.io/token')) return reply({ token: 'registry-token' });
    if (url.includes('/tags/list')) return reply({ tags: ['v1.0.0'] });
    if (url.includes('/manifests/')) return reply({});
    return { ok: false, status: 404 };
  };
  return { calls, get };
}

const hasToken = (call, token) => Object.values(call.headers).some((value) => String(value).includes(token));

test('the GitHub token goes to api.github.com only, never to the registry or the live copy', async () => {
  const token = 'token-that-must-stay-on-github';
  const list = [{ key: 'tool', repo: 'https://github.com/a/tool', image: 'a/tool' }];
  const { calls, get } = recorder(pinnedDigest());
  await readProductFacts({ get, token, now: NOW, list });
  assert.ok(calls.some((call) => call.url.startsWith('https://ghcr.io/')), 'the registry was not called');
  calls.forEach((call) =>
    assert.equal(hasToken(call, token), call.url.startsWith('https://api.github.com/'), `token handling for ${call.url}`)
  );

  const down = recorder(pinnedDigest(), { githubDown: true });
  await loadFacts({ ...options(down.get, seedFile(copy(1))), token, list });
  assert.ok(down.calls.some((call) => call.url === 'https://site.test/product-facts.json'), 'the live copy was not read');
  down.calls
    .filter((call) => !call.url.startsWith('https://api.github.com/'))
    .forEach((call) => assert.equal(hasToken(call, token), false, `token sent to ${call.url}`));
});

test('a copy has its status worked out again', () => {
  assert.equal(statusOf({ publishedAt: iso(90) }, iso(0)), 'active');
  const old = checkCopy(copy(1, { publishedAt: iso(120), status: 'active', note: 'dropped' }), NOW);
  assert.equal(old.products.tool.status, 'quiet');
  assert.equal(old.products.tool.note, undefined);
});

test('the real list and the sample list each mark one featured product and name GitHub repositories', async () => {
  for (const file of [undefined, path.resolve('fixtures/product-list-sample.js')]) {
    const list = await readProductList(file);
    assert.equal(list.filter((item) => item.featured === true).length, 1);
    list.forEach((item) => assert.match(repoOf(item), /^[\w.-]+\/[\w.-]+$/));
  }
  assert.throws(() => repoOf({ key: 'x', repo: 'https://example.com/a/b' }), /no GitHub repository/);
});

test('the committed copy covers the real list', async () => {
  const saved = JSON.parse(fs.readFileSync('fixtures/product-facts.json', 'utf8'));
  const checked = checkCopy(saved, new Date(saved.readAt));
  assert.deepEqual(Object.keys(checked.products), (await readProductList()).map((item) => item.key));
});

test('the bundle carries the facts it is given in place of the Salesforce module', async () => {
  const entry = path.join(path.dirname(seedFile({})), 'entry.js');
  fs.writeFileSync(entry, "import { readFacts } from 'c/productFacts'; console.log(readFacts());");
  const build = await rollup({ input: entry, plugins: [sitePlugin({ productFacts: copy(1) })], onwarn() {} });
  const { output } = await build.generate({ format: 'es' });
  await build.close();
  assert.match(output[0].code, /v1\.2\.3/);
});

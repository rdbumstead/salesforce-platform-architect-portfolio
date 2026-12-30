// The check that stops a deploy when the live site lacks a secret. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { decide, NEEDED, secretNames } from '../build/check-pages-secrets.mjs';

const listOf = (names) => `The "production" environment of your Pages project "sample" has access to the following secrets:\n${names.map((name) => `  - ${name}: Value Encrypted`).join('\n')}\n`;

test('a project with every needed secret may deploy', () => {
  assert.deepEqual(decide(secretNames(listOf([...NEEDED, 'ANOTHER_ONE']))), { ok: true, read: true, missing: [] });
});

test('a missing secret stops the deploy and is named', () => {
  const names = secretNames(listOf(NEEDED.filter((name) => name !== 'SITE_DENYLIST')));
  assert.deepEqual(decide(names), { ok: false, read: true, missing: ['SITE_DENYLIST'] });
});

test('a project with no secrets at all is stopped', () => {
  assert.deepEqual(decide(secretNames(listOf([]))).missing, NEEDED);
});

test('a list that could not be read does not stop the deploy', () => {
  assert.equal(secretNames('Authentication error'), null);
  assert.deepEqual(decide(null), { ok: true, read: false, missing: [] });
});

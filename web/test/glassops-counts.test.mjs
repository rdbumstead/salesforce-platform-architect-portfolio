import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { checkCounts, countsOf, goFilesOf, permitChecks, readGlassopsCounts } from '../build/glassops-counts.mjs';
import { checkCopy, pinnedDigest, pinnedImageTag, readProductFacts } from '../build/product-facts.mjs';

const DIGEST = `sha256:${'a'.repeat(64)}`;
const NOW = new Date('2026-12-18T12:00:00Z');

/** One tar entry. A long path goes in a pax record, the way GitHub writes its tarballs. */
function entry(name, body = '', type = '0') {
  const data = Buffer.from(body);
  const header = Buffer.alloc(512);
  header.write(name.slice(0, 100), 0);
  header.write('0000644\0', 100);
  header.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124);
  header.write(type, 156);
  header.write('ustar\0', 257);
  return Buffer.concat([header, data, Buffer.alloc((512 - (data.length % 512)) % 512)]);
}

function tarball(files, { pax = false } = {}) {
  const parts = [entry('pax_global_header', '52 comment=0000000000000000000000000000000000000000\n', 'g')];
  for (const [name, body] of Object.entries(files)) {
    const path = `repo-abc/${name}`;
    if (pax) {
      const record = ` path=${path}\n`;
      const length = String(record.length + String(record.length).length);
      parts.push(entry('pax', `${length}${record}`, 'x'));
    }
    parts.push(entry(pax ? 'short' : path, body));
  }
  parts.push(Buffer.alloc(1024));
  return zlib.gzipSync(Buffer.concat(parts));
}

const POLICY = `package policy

func Default() []Rule {
	return []Rule{
		Alpha{},
		Beta{},
	}
}
`;
const RULES = {
  'internal/core/policy/policy.go': POLICY,
  'internal/core/policy/alpha.go': 'package policy\nfunc (Alpha) Name() string { return "alpha" }\nvar _ = one("alpha", Fail, "x")\n',
  'internal/core/policy/beta.go': 'package policy\nfunc (Beta) Name() string { return "beta" }\nvar _ = one("beta", Fail, "x")\n',
  'internal/cli/gate.go': [
    'package cli',
    'checks := []policy.Result{guardCheck, bound}',
    'vp := gr.validatePassed(t, cs)',
    'const rule = "validate_passed"',
    'Rule: "guard", Outcome: policy.Fail',
    'Rule: "validation.bound", Outcome: policy.Skipped',
    'Rule: "validation.bound", Outcome: policy.Pass',
    'return policy.Result{Rule: rule, Outcome: policy.Fail}',
    ''
  ].join('\n')
};
const FILES = {
  ...RULES,
  'main.go': 'package main\n\nfunc main() {}\n',
  'main_test.go': 'package main\n\nfunc TestOne(t *testing.T) {}\nfunc Test_two(t *testing.T) {}\nfunc Testing() {}\nfunc TestA(t *testing.T) {}\n'
};

const lines = (text) => text.split('\n').length - 1;
const FILE_LINES = (name) => lines(FILES[name]);

test('the files and counts come from a tarball held in memory, long paths included', () => {
  for (const pax of [false, true]) {
    const files = goFilesOf(tarball({ ...FILES, 'README.md': 'not go\n' }, { pax }));
    assert.deepEqual([...files.keys()].sort(), Object.keys(FILES).sort());
    const counts = countsOf(files);
    const goLines = Object.keys(FILES)
      .filter((name) => !name.endsWith('_test.go'))
      .reduce((sum, name) => sum + FILE_LINES(name), 0);
    assert.deepEqual(counts, {
      checks: 5,
      canDeny: 4,
      goLines,
      goTestLines: FILE_LINES('main_test.go'),
      testFunctions: 3
    });
  }
});

test('a check that cannot fail does not count as one that can deny', () => {
  const files = goFilesOf(
    tarball({
      ...FILES,
      'internal/core/policy/beta.go': 'package policy\nfunc (Beta) Name() string { return "beta" }\nvar _ = one("beta", Pass, "x")\n'
    })
  );
  assert.deepEqual(permitChecks(files), { checks: 5, canDeny: 3 });
});

test('a gate or policy that has changed shape stops the read and never guesses', () => {
  const read = (changes) => permitChecks(goFilesOf(tarball({ ...FILES, ...changes })));
  assert.throws(() => read({ 'internal/core/policy/policy.go': 'package policy\n' }), /no rules/);
  assert.throws(() => read({ 'internal/core/policy/beta.go': 'package policy\n' }), /Beta has no name/);
  assert.throws(() => read({ 'internal/cli/gate.go': 'package cli\n' }), /no longer starts its checks/);
  assert.throws(
    () => read({ 'internal/cli/gate.go': RULES['internal/cli/gate.go'].replace('vp := gr.validatePassed(', 'x(') }),
    /validate_passed/
  );
  assert.throws(
    () => read({ 'internal/cli/gate.go': RULES['internal/cli/gate.go'].replace(/Rule: "validation.bound".*\n/g, '') }),
    /validation\.bound is not in the gate source/
  );
  assert.throws(() => permitChecks(new Map()), /not where this reader expects/);
});

test('the name of validate_passed is read in place or from the constant 1.10 shares', () => {
  const read = (names) =>
    permitChecks(
      goFilesOf(
        tarball({
          ...FILES,
          'internal/cli/gate.go': RULES['internal/cli/gate.go'].replace('const rule = "validate_passed"', names)
        })
      )
    );
  assert.deepEqual(read('const validateRule = "validate_passed"\nconst rule = validateRule'), { checks: 5, canDeny: 4 });
  for (const names of ['const validateRule = "validate_passed"', 'const rule = validateRule', 'const validateRule = "other"\nconst rule = validateRule']) {
    assert.throws(() => read(names), /validate_passed/, names);
  }
});

test('counts are held to one shape', () => {
  const good = { tag: 'v1.8.0-rc.2', checks: 10, canDeny: 9, goLines: 1, goTestLines: 2, testFunctions: 3 };
  assert.deepEqual(checkCounts(good), good);
  assert.deepEqual(checkCounts({ ...good, extra: '<b>x</b>' }), good);
  for (const bad of [
    null,
    'x',
    { ...good, tag: 'main' },
    { ...good, tag: '<b>v1.0.0</b>' },
    { ...good, canDeny: 11 },
    { ...good, goLines: 0 },
    { ...good, goTestLines: '2' },
    { ...good, testFunctions: 1.5 },
    { ...good, checks: undefined }
  ]) {
    assert.equal(checkCounts(bad), null, JSON.stringify(bad));
  }
});

/** Answers the registry and the source the way each would, and records every call. */
function service({ digest = DIGEST, tar = tarball(FILES), sourceStatus = 200 } = {}) {
  const calls = [];
  const get = async (url, init = {}) => {
    calls.push({ url, headers: init.headers || {} });
    if (url.startsWith('https://ghcr.io/token')) return { ok: true, json: async () => ({ token: 'registry-token' }) };
    if (url.includes('/manifests/')) return { ok: true, headers: { get: () => digest } };
    if (url.includes('/tarball/')) {
      return sourceStatus === 200
        ? { ok: true, arrayBuffer: async () => tar.buffer.slice(tar.byteOffset, tar.byteOffset + tar.length) }
        : { ok: false, status: sourceStatus };
    }
    return { ok: false, status: 404 };
  };
  return { calls, get };
}

const PIN = { repo: 'a/tool', image: 'a/tool', imageTag: '1.8.0-rc.2', digest: DIGEST };

test('the pinned image is confirmed, then one tarball of its tag is read', async () => {
  const { calls, get } = service();
  const counts = await readGlassopsCounts(PIN, { get, token: 'secret-token' });
  assert.equal(counts.tag, 'v1.8.0-rc.2');
  assert.equal(counts.checks, 5);
  assert.equal(calls.filter((call) => call.url.includes('/tarball/')).length, 1);
  assert.ok(calls.some((call) => call.url === 'https://api.github.com/repos/a/tool/tarball/v1.8.0-rc.2'));
  // The token goes to api.github.com only.
  for (const call of calls) {
    const has = Object.values(call.headers).some((value) => String(value).includes('secret-token'));
    assert.equal(has, call.url.startsWith('https://api.github.com/'), call.url);
  }
});

test('a tag that is not the pinned digest, or a source that cannot be read, gives no counts', async () => {
  await assert.rejects(readGlassopsCounts(PIN, { get: service({ digest: `sha256:${'b'.repeat(64)}` }).get }), /not the pinned digest/);
  await assert.rejects(readGlassopsCounts(PIN, { get: service({ sourceStatus: 404 }).get }), /answered 404/);
  await assert.rejects(readGlassopsCounts(PIN, { get: service({ tar: Buffer.from('not a tarball') }).get }));
  for (const bad of [{ imageTag: 'latest' }, { imageTag: '../x' }, { digest: 'sha256:short' }, { repo: 'a/b/../c' }]) {
    await assert.rejects(readGlassopsCounts({ ...PIN, ...bad }, { get: service().get }), /expected shape/);
  }
});

test('the deploy workflow names the image tag, and a copy keeps counts that pass and drops ones that do not', () => {
  assert.equal(pinnedImageTag(`env:\n  GLASSOPS_IMAGE: ghcr.io/a/tool:1.8.0-rc.2@${DIGEST}\n`), '1.8.0-rc.2');
  assert.equal(pinnedImageTag('GLASSOPS_IMAGE: ghcr.io/a/tool@' + DIGEST), null);
  assert.match(pinnedImageTag(), /^\d+\.\d+\.\d+/);

  const counts = { tag: 'v1.8.0-rc.2', checks: 10, canDeny: 9, goLines: 100, goTestLines: 200, testFunctions: 30 };
  const copy = (extra) => ({
    readAt: '2026-12-17T12:00:00Z',
    stale: false,
    products: { tool: { tag: 'v1.2.3', publishedAt: '2026-12-16T12:00:00Z', finalReleases: 2, archived: false, ...extra } }
  });
  assert.deepEqual(checkCopy(copy({ counts }), NOW).products.tool.counts, counts);
  assert.equal(checkCopy(copy({ counts: { ...counts, canDeny: 11 } }), NOW).products.tool.counts, undefined);
  assert.equal(checkCopy(copy({}), NOW).products.tool.counts, undefined);
});

test('a product read carries the counts, and a failed count read costs only the counts', async () => {
  const github = (sourceStatus) => {
    const inner = service({ digest: pinnedDigest(), sourceStatus }).get;
    return async (url, init) => {
      const reply = (body) => ({ ok: true, json: async () => body, headers: { get: () => pinnedDigest() } });
      if (url.includes('/releases/latest')) return reply({ tag_name: 'v1.0.0', published_at: '2026-12-17T12:00:00Z' });
      if (url.includes('/releases?')) return reply([{ tag_name: 'v1.0.0', draft: false, prerelease: false }]);
      if (url.includes('/tags/list')) return reply({ tags: [] });
      if (url === 'https://api.github.com/repos/a/tool') return reply({ archived: false });
      return inner(url, init);
    };
  };
  const list = [{ key: 'tool', repo: 'https://github.com/a/tool', image: 'a/tool' }];
  const logged = [];
  const good = await readProductFacts({ get: github(200), now: NOW, list, log: (line) => logged.push(line) });
  assert.equal(good.products.tool.counts.tag, 'v' + pinnedImageTag());
  assert.equal(good.products.tool.counts.checks, 5);
  assert.deepEqual(logged, []);
  const failed = await readProductFacts({ get: github(404), now: NOW, list, log: (line) => logged.push(line) });
  assert.equal(failed.products.tool.counts, undefined);
  assert.equal(failed.products.tool.tag, 'v1.0.0');
  assert.match(logged[0], /counts could not be read/);
});

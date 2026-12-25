import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { liveCommit, decide } from '../build/check-newest.mjs';

const SCRIPT = fileURLToPath(new URL('../build/check-newest.mjs', import.meta.url));
const page = (commit) => `<html><body><script type="application/json" id="site-data">${JSON.stringify({ build: { builtAt: 'x', commit }, reads: {} })}</script></body></html>`;

// A git hook sets GIT_DIR and friends, and they would point these commands at the real repository.
// The site build job sets BUILD_SHA, which would stand in for the commit each test gives.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_') && name !== 'BUILD_SHA'));
const commits = {};
let dir;
let server;
let url;
let answer;
let runs = 0;

const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=none', ...args], { cwd: dir, env, encoding: 'utf8' }).trim();
const commit = (message) => {
  git('commit', '--allow-empty', '-q', '-m', message);
  return git('rev-parse', 'HEAD');
};

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-newest-'));
  git('init', '-q', '-b', 'main');
  commits.old = commit('old');
  commits.middle = commit('middle');
  commits.newest = commit('newest');
  git('checkout', '-q', '-b', 'side', commits.old);
  commits.side = commit('side');
  server = http.createServer((request, response) => {
    response.statusCode = answer.status || 200;
    response.end(answer.body || '');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${server.address().port}/`;
});

after(() => {
  server.closeAllConnections();
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** Runs the script as the workflow does, against the local page and the small repository. */
function run(head, live, extra = {}) {
  answer = live;
  runs += 1;
  const out = path.join(dir, `output-${runs}`);
  fs.writeFileSync(out, '');
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [SCRIPT], {
      env: { ...env, GITHUB_SHA: head, SITE_URL: url, GITHUB_OUTPUT: out, NEWEST_REPO_DIR: dir, NEWEST_WAIT_MS: '1', ...extra }
    });
    let log = '';
    child.stdout.on('data', (chunk) => (log += chunk));
    child.stderr.on('data', (chunk) => (log += chunk));
    child.on('close', (code) => resolve({ code, log, output: fs.readFileSync(out, 'utf8') }));
  });
}

test('an older build does not publish over a newer live site, and the run says so', async () => {
  const result = await run(commits.old, { body: page(commits.newest) });
  assert.equal(result.code, 0, result.log);
  assert.equal(result.output, `publish=false\nlive=${commits.newest}\n`);
  assert.match(result.log, /::warning title=Newest version check::The live site already runs .* newer than this build/);
});

test('a newer build and a build of the same commit publish', async () => {
  assert.match((await run(commits.newest, { body: page(commits.middle) })).output, /^publish=true$/m);
  assert.match((await run(commits.middle, { body: page(commits.middle) })).output, /^publish=true$/m);
});

test('the commit that was built counts, not the newer one the run started on', async () => {
  assert.match((await run(commits.newest, { body: page(commits.middle) }, { BUILD_SHA: commits.old })).output, /^publish=false$/m);
});

test('a build publishes and says why when the live commit cannot be read', async () => {
  for (const live of [{ status: 503 }, { body: '<html></html>' }, { body: page(null) }]) {
    const result = await run(commits.old, live);
    assert.equal(result.code, 0, result.log);
    assert.match(result.output, /^publish=true$/m);
    assert.match(result.log, /Reading the live site: /);
    assert.match(result.log, /::warning .*could not read the live commit/);
  }
});

test('a build publishes when git does not know the live commit or neither commit is older', async () => {
  const unknown = await run(commits.old, { body: page('a'.repeat(40)) });
  assert.match(unknown.output, /^publish=true$/m);
  assert.match(unknown.log, /could not compare .* not in the history of main/);
  assert.match((await run(commits.side, { body: page(commits.newest) })).output, /^publish=true$/m);
});

test('only the site data block names the live commit', () => {
  assert.equal(liveCommit(`<p>"commit":"${'b'.repeat(40)}"</p>${page('c'.repeat(40))}`), 'c'.repeat(40));
  assert.equal(liveCommit(page('main and more')), null);
  assert.equal(liveCommit('<script id="site-data">not json</script>'), null);
  assert.equal(decide({ head: undefined, live: 'c'.repeat(40) }).publish, true);
});

test('the production deploy step waits for the check, and only an explicit false stops it', () => {
  const workflow = fs.readFileSync(new URL('../../.github/workflows/site.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const build = workflow.slice(workflow.indexOf('\n  build:'), workflow.indexOf('\n  page-checks:'));
  const steps = build.split(/\n(?= {6}- name: )/);
  const at = (name) => steps.findIndex((step) => step.includes(`- name: ${name}\n`));
  const check = at('Check that no newer version is live');
  assert.ok(check > 0, 'the check is in the build job');
  assert.equal(check + 1, at('Deploy to Cloudflare Pages'), 'nothing runs between the check and the deploy');
  assert.match(steps[check], /id: newest\n/);
  assert.match(steps[check], /run: node build\/check-newest\.mjs/);
  const condition = (step) => /\n {8}if: (.*)/.exec(step)[1];
  assert.equal(condition(steps[check + 1]), `${condition(steps[check])} && steps.newest.outputs.publish != 'false'`, 'the check runs whenever the deploy would');
});

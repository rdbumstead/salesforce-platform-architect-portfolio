import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DEPLOYED_PATHS, DEPLOYED_TAG } from '../build/pick-commit.mjs';

const SCRIPT = fileURLToPath(new URL('../build/pick-commit.mjs', import.meta.url));
const USE = fileURLToPath(new URL('../build/use-commit.mjs', import.meta.url));
const workflowText = (name) => fs.readFileSync(new URL(`../../.github/workflows/${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const page = (commit) => `<script type="application/json" id="site-data">${JSON.stringify({ build: { commit } })}</script>`;

// A git hook sets GIT_DIR and friends, and they would point these commands at the real repository.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_') && !name.startsWith('GITHUB_')));
const APEX = 'packages/portfolio-site/main/default/classes/A.cls';
const LWC = 'packages/portfolio-site/main/default/lwc/a';
const c = {};
let root;
let work;
let server;
let url;
let live;
let runs = 0;

const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=none', '-c', 'core.autocrlf=false', ...args], { cwd: work, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const commit = (file, text) => {
  fs.mkdirSync(path.dirname(path.join(work, file)), { recursive: true });
  fs.writeFileSync(path.join(work, file), text);
  git('add', '-A');
  git('commit', '-q', '-m', `${file} ${text}`);
  return git('rev-parse', 'HEAD');
};
/** Puts the deployed tag on GitHub's side only, or takes it away, as the runner would find it. */
const deployTo = (sha) => {
  if (sha) git('push', '-q', '--force', 'origin', `${sha}:refs/tags/${DEPLOYED_TAG}`);
  else if (git('ls-remote', 'origin', `refs/tags/${DEPLOYED_TAG}`)) git('push', '-q', 'origin', `:refs/tags/${DEPLOYED_TAG}`);
};

before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'pick-commit-'));
  work = path.join(root, 'work');
  fs.mkdirSync(work);
  git('init', '-q', '-b', 'main');
  git('init', '-q', '--bare', path.join(root, 'origin.git'));
  git('remote', 'add', 'origin', path.join(root, 'origin.git'));
  // main: deployed, a site change, a Salesforce change that waits, and a site change behind it.
  c.deployed = commit(APEX, '1');
  c.site = commit('web/a.js', '1');
  c.waiting = commit(APEX, '2');
  c.behind = commit('web/a.js', '2');
  // The same history with the waiting change taken back.
  git('checkout', '-q', '-b', 'reverted', c.behind);
  c.reverted = commit(APEX, '1');
  // Changes an ordinary deploy never carries.
  git('checkout', '-q', '-b', 'tests-only', c.site);
  c.testsOnly = commit(`${LWC}/__tests__/a.test.js`, '1');
  c.agentOnly = commit('packages/portfolio-site/main/default/bots/B/B.bot-meta.xml', '1');
  // A pull request merged with a merge commit, so its own commits are not on main's first line.
  git('checkout', '-q', '-b', 'pr', c.site);
  c.half = commit('web/b.js', '1');
  commit(`${LWC}/a.js`, '1');
  git('checkout', '-q', '-b', 'merged', c.site);
  git('merge', '-q', '--no-ff', '-m', 'merge', 'pr');
  c.merge = git('rev-parse', 'HEAD');
  server = http.createServer((request, response) => {
    response.statusCode = live ? 200 : 503;
    response.end(live ? page(live) : '');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${server.address().port}/`;
});

after(() => {
  server.closeAllConnections();
  server.close();
  fs.rmSync(root, { recursive: true, force: true });
});

/** Runs the script as the order job does. */
function run(event, head, { tag, site }) {
  deployTo(tag);
  live = site;
  runs += 1;
  const out = path.join(root, `output-${runs}`);
  const summary = path.join(root, `summary-${runs}`);
  fs.writeFileSync(out, '');
  fs.writeFileSync(summary, '');
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [SCRIPT], {
      env: { ...env, GITHUB_SHA: head, GITHUB_EVENT_NAME: event, GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: summary, SITE_URL: url, PICK_REPO_DIR: work, NEWEST_WAIT_MS: '1' }
    });
    let log = '';
    child.stdout.on('data', (chunk) => (log += chunk));
    child.stderr.on('data', (chunk) => (log += chunk));
    child.on('close', (code) => resolve({ code, log, output: fs.readFileSync(out, 'utf8'), summary: fs.readFileSync(summary, 'utf8') }));
  });
}
const builds = (sha) => `defer=false\nsha=${sha}\n`;
const ASIDE = 'defer=true\nsha=\n';

// A deploy that waits, one I rejected and one that failed all leave the deployed tag where it was,
// so these two tests cover all three.
test('while a deploy waits, or after it is rejected or fails, the schedule and a run by hand build the newest commit without its change', async () => {
  for (const event of ['schedule', 'workflow_dispatch']) {
    const result = await run(event, c.waiting, { tag: c.deployed, site: c.deployed });
    assert.equal(result.code, 0, result.log);
    assert.equal(result.output, builds(c.site), event);
    assert.match(result.log, /::warning title=Unapproved change held back::/);
    assert.match(result.summary, new RegExp(`${c.waiting.slice(0, 8)} holds a Salesforce change .* ${c.site.slice(0, 8)}`));
  }
});

test('while a deploy waits, or after it is rejected or fails, a push that changes only the site stands aside', async () => {
  const result = await run('push', c.behind, { tag: c.deployed, site: c.site });
  assert.equal(result.code, 0, result.log);
  assert.equal(result.output, ASIDE);
  assert.match(result.summary, /goes live with the first scheduled build/);
});

test('after the deploy finishes, every run builds the newest commit, with no warning', async () => {
  for (const event of ['schedule', 'workflow_dispatch', 'push']) {
    const result = await run(event, c.behind, { tag: c.waiting, site: c.waiting });
    assert.equal(result.output, builds(c.behind), event);
    assert.doesNotMatch(result.log, /::warning/);
    assert.equal(result.summary, '');
  }
});

test('with nothing waiting, a site push builds its own commit, and a revert ends the hold', async () => {
  assert.equal((await run('push', c.site, { tag: c.deployed, site: c.deployed })).output, builds(c.site));
  assert.equal((await run('push', c.reverted, { tag: c.deployed, site: c.site })).output, builds(c.reverted));
});

test('tests and agent files never hold a build back', async () => {
  assert.equal((await run('schedule', c.agentOnly, { tag: c.deployed, site: c.deployed })).output, builds(c.agentOnly));
  assert.equal((await run('push', c.testsOnly, { tag: c.deployed, site: c.deployed })).output, builds(c.testsOnly));
});

test('a commit whose Salesforce code is already live is safe, though the tag did not move', async () => {
  assert.equal((await run('schedule', c.behind, { tag: c.deployed, site: c.waiting })).output, builds(c.behind));
});

test('only commits main went through count, never one from inside a pull request', async () => {
  assert.equal((await run('schedule', c.merge, { tag: c.deployed, site: c.deployed })).output, builds(c.site));
});

test('with one of the two commits unreadable, newer Salesforce code still does not build', async () => {
  assert.equal((await run('schedule', c.waiting, { tag: null, site: c.site })).output, builds(c.site));
  assert.equal((await run('schedule', c.waiting, { tag: c.deployed, site: null })).output, builds(c.site));
});

test('with neither commit readable, nothing builds and the run says so', async () => {
  for (const site of [null, 'a'.repeat(40)]) {
    const result = await run('schedule', c.waiting, { tag: null, site });
    assert.equal(result.code, 0, result.log);
    assert.equal(result.output, ASIDE);
    assert.match(result.log, /::warning .*nothing builds and the live site stays as it is/);
  }
});

test('a run older than production builds its own commit, and the newest version check decides', async () => {
  assert.equal((await run('schedule', c.site, { tag: c.waiting, site: c.waiting })).output, builds(c.site));
});

test('a job switches to a commit from main and refuses any other', () => {
  const copy = path.join(root, 'copy');
  execFileSync('git', ['clone', '-q', work, copy], { env });
  const at = () => execFileSync('git', ['rev-parse', 'HEAD'], { cwd: copy, env, encoding: 'utf8' }).trim();
  const use = (picked) => spawnSync(process.execPath, [USE], { env: { ...env, PICKED_SHA: picked, GITHUB_SHA: c.waiting, USE_REPO_DIR: copy }, encoding: 'utf8' });
  assert.equal(use(c.site).status, 0);
  assert.equal(at(), c.site);
  for (const [picked, why] of [[c.testsOnly, /not in the history/], ['a'.repeat(40), /not in the history/], ['--help', /not a full commit name/], ['', /not a full commit name/]]) {
    const result = use(picked);
    assert.equal(result.status, 1, picked);
    assert.match(result.stdout, /::error title=Picked commit refused::/);
    assert.match(result.stdout, why);
  }
  assert.equal(at(), c.site, 'a refusal leaves the job where it was');
});

test('the tag and the agent folders are the ones Deploy to Production uses', () => {
  const deploy = workflowText('deploy.yml');
  assert.equal(/\n {2}GLASSOPS_TAG: (.*)/.exec(deploy)[1], DEPLOYED_TAG);
  const agent = /\n {2}AGENT_PATHS: (.*)/.exec(deploy)[1].split(' ').map((folder) => path.posix.basename(folder));
  const left = DEPLOYED_PATHS.slice(1).map((spec) => /\*\*\/([^/]+)\/\*\*$/.exec(spec)[1]);
  assert.deepEqual(left.sort(), ['__tests__', ...agent].sort());
});

test('site.yml builds, stamps, checks and reports the picked commit', () => {
  const site = workflowText('site.yml');
  const job = (name) => new RegExp(`\\n {2}${name}:\\n[\\s\\S]*?(?=\\n {2}[a-z][a-z-]*:\\n|$)`).exec(site)[0];
  const order = job('order');
  const direct = "github.event_name != 'pull_request' && inputs.after_deploy != true";
  assert.ok(order.includes(`- name: Checkout\n        if: ${direct}\n`));
  assert.ok(order.includes(`id: pick\n        if: ${direct} && steps.check.outputs.defer != 'true'\n`));
  assert.match(order, /run: node build\/pick-commit\.mjs\n/);
  assert.match(order, /defer: \$\{\{ steps\.check\.outputs\.defer == 'true' \|\| steps\.pick\.outputs\.defer == 'true' \}\}/);
  const build = job('build');
  assert.match(build, /needs\.order\.result == 'success' && needs\.order\.outputs\.defer != 'true' &&/);
  assert.match(job('read-plan'), /if: needs\.order\.outputs\.defer != 'true' && /);
  // The read job stays on the run's own commit, the only one GlassOps signs for.
  assert.doesNotMatch(job('read'), /use-commit\.mjs/);
  assert.match(build, /BUILD_SHA: \$\{\{ needs\.order\.outputs\.sha \|\| github\.sha \}\}/);
  assert.match(build, /commit: \$\{\{ needs\.order\.outputs\.sha \}\}/);
  assert.doesNotMatch(site, /\n {10}ref: /, 'no checkout takes a commit from another job unchecked');
  assert.match(build, /--commit-hash=\$\{\{ env\.BUILD_SHA \}\}/);
  for (const [name, source] of [['read-plan', 'needs.order.outputs.sha'], ['build', 'needs.order.outputs.sha'], ['page-checks', 'needs.build.outputs.commit'], ['lighthouse', 'needs.build.outputs.commit'], ['smoke', 'needs.build.outputs.commit']]) {
    const [, checkout, use] = job(name).split(/\n(?= {6}- name: )/);
    assert.match(checkout, /uses: actions\/checkout@v4\n[\s\S]*fetch-depth: 0/, `${name} has the full history`);
    assert.ok(use.includes(`if: ${source} != ''\n`) && use.includes(`PICKED_SHA: \${{ ${source} }}\n`), `${name} switches right after its checkout`);
    assert.match(use, /run: node build\/use-commit\.mjs/);
  }
  // The event names the picked commit, but its job stays on the run's own, the only one GlassOps signs for.
  assert.match(job('report'), /EVENT_SHA: \$\{\{ needs\.build\.outputs\.commit \|\| github\.sha \}\}/);
  assert.doesNotMatch(job('report'), /use-commit\.mjs/);
  assert.match(fs.readFileSync(new URL('../build/build.mjs', import.meta.url), 'utf8'), /commit: process\.env\.BUILD_SHA \|\| process\.env\.GITHUB_SHA/);
});

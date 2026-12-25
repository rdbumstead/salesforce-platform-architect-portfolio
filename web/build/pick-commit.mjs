/**
 * Picks the commit a production build may use when Deploy to Production did not start it: the
 * schedule, a run by hand or a push that changes only the site. The newest commit on main can
 * hold a Salesforce change that still waits for my approval, or whose deploy I rejected or that
 * failed. On 2026-12-25 a scheduled build published one of those, so the site half of a change
 * was live before its Salesforce half.
 *
 * Two commits are known to be safe. The deployed tag, which moves only after a deploy succeeds,
 * names the code production runs. The live home page names the commit it was built from, and a
 * deploy that found nothing to deploy publishes without moving the tag. A newer commit is safe
 * when its Salesforce code is the same as at either of them.
 *
 *   node build/pick-commit.mjs      in the site.yml order job
 *
 * The schedule and a run by hand build the newest safe commit, so the data still refreshes. A
 * push stands aside when its own commit is not safe, because an older build would not carry it.
 * When neither safe commit can be read, nothing builds and the live site stays as it is.
 *
 * Reads GITHUB_SHA, GITHUB_EVENT_NAME and SITE_URL (default https://ryanbumstead.com). Writes
 * defer=true or defer=false, and sha=<commit> when a build may run, to GITHUB_OUTPUT.
 */
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readLive } from './check-newest.mjs';
import { REPO_DIR } from './site-plugin.mjs';

/** GlassOps moves this tag to the commit it deployed, only after the deploy succeeds. */
export const DEPLOYED_TAG = 'glassops/deployed/prod';

/**
 * The Salesforce code an ordinary deploy carries. Jest tests are never deployed and the agent's
 * four folders are released on their own, so a change to either never moves the deployed tag.
 */
export const DEPLOYED_PATHS = [
  'packages',
  ...['__tests__', 'bots', 'genAiPlannerBundles', 'genAiPlugins', 'genAiFunctions'].map((folder) => `:(exclude,glob)**/${folder}/**`)
];

const short = (sha) => sha.slice(0, 8);

/** The git questions the choice needs. Each one throws when git cannot answer. */
export function gitReader(cwd) {
  const git = (...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });
  const yesOrNo = (args) => {
    const { status, stderr } = git(...args);
    if (status !== 0 && status !== 1) throw new Error(`git ${args[0]} ended with ${status}: ${(stderr || '').trim()}`);
    return status === 0;
  };
  return {
    /** The commit of the deployed tag, read from GitHub by name, or null. */
    deployed() {
      const ref = `refs/tags/${DEPLOYED_TAG}`;
      if (git('fetch', '--force', '--no-tags', '--quiet', 'origin', `${ref}:${ref}`).status !== 0) return null;
      const { status, stdout } = git('rev-parse', '-q', '--verify', `${ref}^{commit}`);
      return status === 0 ? stdout.trim() : null;
    },
    has: (sha) => git('cat-file', '-e', `${sha}^{commit}`).status === 0,
    isAncestor: (older, newer) => yesOrNo(['merge-base', '--is-ancestor', older, newer]),
    sameCode: (a, b) => yesOrNo(['diff', '--quiet', a, b, '--', ...DEPLOYED_PATHS]),
    /** The commits main went through after `known`, newest first, `head` included. */
    since(head, known) {
      const { status, stdout, stderr } = git('rev-list', '--first-parent', head, '--not', ...known);
      if (status !== 0) throw new Error(`git rev-list ended with ${status}: ${(stderr || '').trim()}`);
      return stdout.split('\n').filter(Boolean);
    }
  };
}

/**
 * @param {object} input head, deployed and live (a commit or null each), and git (see gitReader)
 * @returns {{sha: string|null, reason: string}} the newest safe commit, or null when none is known
 */
export function pick({ head, deployed, live, git }) {
  const known = [...new Set([deployed, live])].filter((sha) => sha && git.has(sha));
  // A run that is older than production, such as a run started again later, has nothing waiting.
  if (deployed && known.includes(deployed) && git.isAncestor(head, deployed)) {
    return { sha: head, reason: `Production already runs the Salesforce code of ${short(head)}, so this build uses it.` };
  }
  const safe = known.filter((sha) => git.isAncestor(sha, head));
  if (!safe.length) {
    return { sha: null, reason: 'I could not read which commit production runs, or which one the live site was built from, so nothing builds and the live site stays as it is.' };
  }
  const sha = git.since(head, safe).find((commit) => safe.some((base) => git.sameCode(base, commit)));
  if (sha === head || safe.includes(head)) {
    return { sha: head, reason: `No Salesforce change waits for a deploy, so this build uses ${short(head)}.` };
  }
  const newest = sha || safe.reduce((a, b) => (git.isAncestor(a, b) ? b : a));
  return {
    sha: newest,
    reason: `${short(head)} holds a Salesforce change that production does not have yet. The newest commit without it is ${short(newest)}.`
  };
}

async function main() {
  const head = process.env.GITHUB_SHA;
  const event = process.env.GITHUB_EVENT_NAME;
  const git = gitReader(process.env.PICK_REPO_DIR || REPO_DIR);
  const deployed = git.deployed();
  if (!deployed) console.log(`I could not read the tag ${DEPLOYED_TAG}.`);
  const { live, problem } = await readLive(process.env.SITE_URL || 'https://ryanbumstead.com', {
    waitMs: Number(process.env.NEWEST_WAIT_MS || 5000)
  });
  if (problem) console.log(`Reading the live site: ${problem}.`);

  const { sha, reason } = pick({ head, deployed, live, git });
  const held = sha !== head;
  const defer = !sha || (held && event === 'push');
  let next = '';
  if (held && sha) {
    next = defer
      ? ' This push does not build. It goes live with the first scheduled build, or a run by hand, after that deploy.'
      : ` This run builds ${short(sha)}, so the data still refreshes.`;
  }
  console.log(`${held ? '::warning title=Unapproved change held back::' : ''}${reason}${next}`);
  if (process.env.GITHUB_STEP_SUMMARY && held) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Unapproved change held back\n\n${reason}${next}\n`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `defer=${defer}\nsha=${defer ? '' : sha}\n`);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) await main();

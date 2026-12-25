/**
 * Switches a site.yml job to the commit the order job picked (pick-commit.mjs), after it checks
 * that the commit is in the history of the commit the run started on. A run on main can then only
 * ever use code that was merged to main, whatever the earlier job's answer says.
 *
 *   node build/use-commit.mjs       right after the checkout, which needs the full history
 *
 * Reads PICKED_SHA and GITHUB_SHA. Any other commit stops the job.
 */
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { REPO_DIR } from './site-plugin.mjs';

const COMMIT = /^[0-9a-f]{40}$/;

export function useCommit({ picked, head, cwd }) {
  // In a container job the folder belongs to another user, and git refuses it unless it is named.
  const git = (...args) => spawnSync('git', ['-c', `safe.directory=${cwd.replace(/\\/g, '/')}`, ...args], { cwd, encoding: 'utf8' });
  if (!COMMIT.test(picked || '') || !COMMIT.test(head || '')) throw new Error('The picked commit or the commit of this run is not a full commit name.');
  const { status, stderr } = git('merge-base', '--is-ancestor', picked, head);
  if (status !== 0) throw new Error(`${picked.slice(0, 8)} is not in the history of ${head.slice(0, 8)}, so this job does not use it. ${(stderr || '').trim()}`.trim());
  const checkout = git('checkout', '--quiet', '--detach', picked);
  if (checkout.status !== 0) throw new Error(`git checkout ended with ${checkout.status}: ${(checkout.stderr || '').trim()}`);
  return `Using ${picked.slice(0, 8)}, which is in the history of ${head.slice(0, 8)}.`;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(useCommit({ picked: process.env.PICKED_SHA, head: process.env.GITHUB_SHA, cwd: process.env.USE_REPO_DIR || REPO_DIR }));
  } catch (error) {
    console.log(`::error title=Picked commit refused::${error.message}`);
    process.exitCode = 1;
  }
}

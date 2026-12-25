/**
 * Decides whether this build may replace the live site. A production deploy builds the site from
 * its own commit, and one that waited in the queue can be older than what is already live. That
 * happened on 2026-12-23, when a deploy at e57fcdbb took the prerendered text off the site.
 *
 * It reads the commit the live home page was built from and asks git which one is newer. Only a
 * clear answer that the live commit is newer stops the publish. When the live commit cannot be
 * read, or git cannot compare the two, the build publishes as it always did and says why.
 *
 *   node build/check-newest.mjs      in the site.yml build job, right before the deploy step
 *
 * Reads BUILD_SHA (else GITHUB_SHA) and SITE_URL (default https://ryanbumstead.com). Writes publish=true or
 * publish=false, and live=<commit>, to GITHUB_OUTPUT.
 */
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { REPO_DIR } from './site-plugin.mjs';

const COMMIT = /^[0-9a-f]{40}$/;
const short = (sha) => sha.slice(0, 8);

/** The commit in a page's site-data block, or null when the page has none. */
export function liveCommit(html) {
  const block = /<script[^>]*\bid="site-data"[^>]*>([\s\S]*?)<\/script>/.exec(html || '');
  if (!block) return null;
  try {
    const { commit } = JSON.parse(block[1]).build || {};
    return COMMIT.test(commit || '') ? commit : null;
  } catch {
    return null;
  }
}

/**
 * @param {object} input head, live and isAncestor(older, newer), which throws when git cannot say
 * @returns {{publish: boolean, reason: string}}
 */
export function decide({ head, live, isAncestor }) {
  if (!COMMIT.test(head || '')) return { publish: true, reason: 'This build has no commit to compare, so it publishes.' };
  if (!live) return { publish: true, reason: 'I could not read the live commit, so this build publishes.' };
  if (head === live) return { publish: true, reason: `The live site runs the same commit, ${short(live)}, so this build refreshes it.` };
  try {
    if (isAncestor(head, live)) {
      return { publish: false, reason: `The live site already runs ${short(live)}, which is newer than this build at ${short(head)}, so this build does not publish.` };
    }
  } catch (error) {
    return { publish: true, reason: `I could not compare this build with the live commit ${short(live)} (${error.message}), so this build publishes.` };
  }
  return { publish: true, reason: `This build at ${short(head)} is not older than the live commit ${short(live)}, so it publishes.` };
}

/** Whether `older` is in the history of `newer`. Fetches main once when the checkout lacks a commit. */
export function gitIsAncestor(cwd) {
  const git = (...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });
  const has = (sha) => git('cat-file', '-e', `${sha}^{commit}`).status === 0;
  return (older, newer) => {
    if (!has(newer)) git('fetch', '--no-tags', '--quiet', 'origin', 'main');
    const missing = [older, newer].find((sha) => !has(sha));
    if (missing) throw new Error(`${short(missing)} is not in the history of main`);
    const { status } = git('merge-base', '--is-ancestor', older, newer);
    if (status !== 0 && status !== 1) throw new Error(`git merge-base ended with ${status}`);
    return status === 0;
  };
}

/** The commit the page at `url` was built from, or null and the problem after a few tries. */
export async function readLive(url, { tries = 3, waitMs = 5000 } = {}) {
  let problem = '';
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    try {
      const response = await fetch(url, { headers: { 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(15000) });
      const live = response.ok ? liveCommit(await response.text()) : null;
      if (live) return { live, problem: '' };
      problem = response.ok ? 'the page names no commit' : `the page answered ${response.status}`;
    } catch (error) {
      problem = error.message;
    }
    if (attempt < tries) await new Promise((resolve) => setTimeout(resolve, waitMs));
  }
  return { live: null, problem };
}

async function main() {
  const { live, problem } = await readLive(process.env.SITE_URL || 'https://ryanbumstead.com', {
    waitMs: Number(process.env.NEWEST_WAIT_MS || 5000)
  });
  if (problem) console.log(`Reading the live site: ${problem}.`);
  const isAncestor = gitIsAncestor(process.env.NEWEST_REPO_DIR || REPO_DIR);
  const { publish, reason } = decide({ head: process.env.BUILD_SHA || process.env.GITHUB_SHA, live, isAncestor });
  console.log(`${publish && live ? '' : '::warning title=Newest version check::'}${reason}`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `publish=${publish}\nlive=${live || ''}\n`);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) await main();

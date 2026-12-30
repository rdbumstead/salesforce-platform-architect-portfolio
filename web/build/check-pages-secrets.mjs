/**
 * Stops a production deploy when the Pages project lacks a secret the live site needs. On
 * 2026-12-29 the checked cover letter went live while SITE_DENYLIST was missing, so every letter
 * was refused and visitors got the saved sample.
 *
 * It reads the names only. Cloudflare never returns a value. A name that is missing fails the
 * run. When the list itself cannot be read the deploy goes on with a warning, because that says
 * nothing about the secrets.
 *
 *   node build/check-pages-secrets.mjs      in the site.yml build job, before the deploy step
 *
 * Reads PAGES_PROJECT, and the Cloudflare token and account the deploy step uses.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** What the forms, the API Lab and the cover letter cannot run without. */
export const NEEDED = ['SF_INSTANCE_URL', 'SF_CLIENT_ID', 'SF_CLIENT_SECRET', 'IP_HASH_SALT', 'TURNSTILE_SECRET', 'SITE_DENYLIST'];

/** The secret names in the list wrangler prints, or null when it printed no list. */
export function secretNames(output) {
  const names = [...String(output || '').matchAll(/^\s*-\s+([A-Z][A-Z0-9_]*):/gm)].map((match) => match[1]);
  return names.length || /following secrets/i.test(output || '') ? names : null;
}

/**
 * @param {string[]|null} names the names the project holds, or null when they could not be read
 * @returns {{ok: boolean, read: boolean, missing: string[]}}
 */
export function decide(names) {
  if (!names) return { ok: true, read: false, missing: [] };
  const missing = NEEDED.filter((name) => !names.includes(name));
  return { ok: !missing.length, read: true, missing };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const project = process.env.PAGES_PROJECT || '';
  if (!/^[a-z0-9-]+$/.test(project)) throw new Error('PAGES_PROJECT is not set to a project name.');
  const run = spawnSync(`npx wrangler pages secret list --project-name=${project}`, { shell: true, encoding: 'utf8' });
  const verdict = decide(run.status === 0 ? secretNames(run.stdout) : null);
  if (!verdict.read) console.log('::warning title=Pages secrets::I could not read the names of the Pages secrets, so this deploy was not checked for a missing one.');
  else if (verdict.ok) console.log(`All ${NEEDED.length} Pages secrets the live site needs are set.`);
  else {
    console.log(`::error title=Pages secrets::The Pages project lacks ${verdict.missing.join(', ')}. Add it as a Secret for Production, then run this again.`);
    process.exitCode = 1;
  }
}

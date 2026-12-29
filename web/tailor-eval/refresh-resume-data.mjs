/**
 * Saves the data tailor-resume.mjs builds from: my selectable items with their ids, tags and
 * priorities, read from the org, and the resume payloads my public resume page already carries.
 * It only reads. Both files go to tailor-eval/private/resume-data, which git ignores.
 *
 *   node tailor-eval/refresh-resume-data.mjs [--org <alias>] [--site <url>] [--out <folder>]
 *
 * The items follow the snapshot contract ResumeSnapshotService builds. This reads the same fields
 * with my own CLI sign in, so it needs no build key.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { assertSnapshot, serialize } from './build-snapshot.mjs';
import { assertPrivateFolder } from './lib/private.mjs';

const EVAL_DIR = path.dirname(fileURLToPath(import.meta.url));
const FOCUSES = ['Engineer', 'Architect', 'Consultant'];
const READ = (focus) => `ResumeController.getResume|{"persona":"${focus}"}`;
const SELECTION = 'Public_Key__c, Requirement_Tags__c, Selection_Priority__c, Is_Verified__c, Visibility__c';

export const QUERIES = {
  roles: 'SELECT Public_Key__c, Name, Employer__r.Name, Start_Date__c, End_Date__c, Is_Current_Role__c, Is_Primary_Role__c FROM Experience__c ORDER BY Is_Current_Role__c DESC, Start_Date__c DESC NULLS LAST, Name ASC',
  variants: `SELECT ${SELECTION}, Variant_Type__c, Text__c, Title_Family__c FROM Resume_Variant__c ORDER BY Variant_Type__c ASC, Name ASC`,
  bullets: `SELECT ${SELECTION}, Description__c, Experience__r.Public_Key__c FROM Experience_Highlight__c ORDER BY Experience__c ASC, Sort_Order__c ASC NULLS LAST, Name ASC`,
  skills: `SELECT ${SELECTION}, Name, Display_Name__c, Persona_Tag__c FROM Skill__c ORDER BY Name ASC`
};

const VARIANT_TYPES = { Headline: 'headline', Summary: 'summary' };

/** The snapshot from the rows of the four queries. The contract check runs before it is saved. */
export function snapshotFromRecords({ roles, variants, bullets, skills }, { ownerName, generatedAt }) {
  const primary = roles.filter((role) => role.Is_Primary_Role__c === true);
  if (primary.length !== 1) throw new Error(`Exactly one role must be ticked primary, and ${primary.length} are.`);
  const item = (row, type, text, extra = {}) => ({
    id: row.Public_Key__c,
    type,
    ...extra,
    text,
    ...(type === 'headline' || type === 'summary' ? { titleFamily: row.Title_Family__c || null } : {}),
    tags: row.Requirement_Tags__c ? row.Requirement_Tags__c.split(';') : [],
    priority: Number(row.Selection_Priority__c),
    verified: row.Is_Verified__c === true,
    visibility: String(row.Visibility__c || '').toLowerCase()
  });
  return {
    version: 1,
    generatedAt,
    owner: { name: ownerName, currentEmployer: primary[0].Employer__r?.Name ?? null },
    roles: roles.map((role) => ({
      id: role.Public_Key__c,
      employer: role.Employer__r?.Name ?? null,
      title: role.Name,
      start: role.Start_Date__c ?? null,
      end: role.End_Date__c ?? null,
      current: role.Is_Current_Role__c === true
    })),
    items: [
      ...variants.map((row) => item(row, VARIANT_TYPES[row.Variant_Type__c], row.Text__c)),
      ...bullets.map((row) => item(row, 'bullet', row.Description__c, { roleId: row.Experience__r?.Public_Key__c })),
      // Read from the record, not the page, because the page can be hours behind a change I made.
      ...skills.filter((row) => (row.Persona_Tag__c || '').split(';').some((tag) => FOCUSES.includes(tag))).map((row) => item(row, 'skill', row.Display_Name__c || row.Name))
    ]
  };
}

/** The resume payload of each focus, from the data block the static resume page carries. */
export function resumesFromPage(html) {
  const found = {};
  for (const [, body] of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script[^>]*>/gi)) {
    if (!body.includes('ResumeController.getResume|')) continue;
    let data;
    try {
      data = JSON.parse(body.slice(body.indexOf('{'), body.lastIndexOf('}') + 1));
    } catch {
      continue;
    }
    const walk = (value) => {
      if (!value || typeof value !== 'object') return;
      for (const focus of FOCUSES) if (value[READ(focus)]) found[focus] = value[READ(focus)].data ?? value[READ(focus)];
      Object.values(value).forEach(walk);
    };
    walk(data);
  }
  const missing = FOCUSES.filter((focus) => !Array.isArray(found[focus]?.roles));
  if (missing.length) throw new Error(`The resume page carries no resume for ${missing.join(', ')}.`);
  return found;
}

/** One read only query. The text goes through a file, so no shell ever reads it. */
async function query(soql, org, dir, name) {
  const file = path.join(dir, `${name}.soql`);
  fs.writeFileSync(file, soql);
  const args = ['data', 'query', '--file', `"${file}"`, '--target-org', org, '--json'];
  // The exit code is not trusted, because the CLI can fail it on a good answer. The body decides.
  const { stdout } = await promisify(execFile)('sf', args, { shell: true, maxBuffer: 32 * 1024 * 1024 }).catch((error) => error);
  let answer;
  try {
    answer = JSON.parse(stdout);
  } catch {
    throw new Error(`The ${name} query gave no readable answer.`);
  }
  if (answer.status !== 0 || !answer.result?.done) throw new Error(`The ${name} query failed: ${answer.message || 'not every row came back'}`);
  return answer.result.records;
}

async function main(argv) {
  const args = { org: 'spap-portfolio', site: 'https://ryanbumstead.com/resume', out: path.join(EVAL_DIR, 'private', 'resume-data') };
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i].replace(/^--/, '');
    if (!(name in args) || argv[i + 1] === undefined) throw new Error(`Unknown option or missing value: ${argv[i]}.`);
    args[name] = argv[i + 1];
  }
  if (!/^[\w.@-]+$/.test(args.org)) throw new Error('--org must be an alias or a username.');
  assertPrivateFolder(args.out);
  const response = await fetch(args.site);
  if (!response.ok) throw new Error(`The resume page answered ${response.status}.`);
  const siteResumes = resumesFromPage(await response.text());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'resume-data-'));
  const records = {};
  try {
    await Promise.all(Object.entries(QUERIES).map(async ([name, soql]) => (records[name] = await query(soql, args.org, dir, name))));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const categories = JSON.parse(fs.readFileSync(path.join(EVAL_DIR, 'categories.json'), 'utf8')).categories.map((category) => category.id);
  const snapshot = assertSnapshot(snapshotFromRecords(records, { ownerName: siteResumes.Engineer.header.name, generatedAt: new Date().toISOString() }), { categories });
  fs.mkdirSync(args.out, { recursive: true });
  fs.writeFileSync(path.join(args.out, 'resume-snapshot.json'), serialize(snapshot));
  fs.writeFileSync(path.join(args.out, 'site-resumes.json'), JSON.stringify(siteResumes));
  console.log(`${snapshot.roles.length} roles and ${snapshot.items.length} items, ${snapshot.items.filter((entry) => !entry.verified).length} unverified, saved to ${args.out}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}

/**
 * The custom resume: what is picked, how it is fitted to two pages, and what the report says.
 * No test calls a model, an org or the network. All data is invented.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { validateSelection } from '../functions/_lib/tailor/index.js';
import { fillCandidates, fillSkills, findKept, fitBullets, gapReport, joinRoles, printableSnapshot, resumeFor, selectForPosting, withKept } from '../tailor-eval/lib/tailored-resume.mjs';
import { assertSnapshot } from '../tailor-eval/build-snapshot.mjs';
import { agentforceProvider, requestBody, textOf } from '../tailor-eval/lib/agentforce.mjs';
import { resumesFromPage, snapshotFromRecords } from '../tailor-eval/refresh-resume-data.mjs';
import { parseArgs, PROVIDERS, tailorResume } from '../tailor-eval/tailor-resume.mjs';

const item = (id, type, text, extra = {}) => ({ id, type, text, tags: [], priority: 2, verified: true, visibility: 'public', ...extra });
const bullet = (id, roleId, extra = {}) => item(id, 'bullet', `Did the ${id.replaceAll('-', ' ')} work for a team.`, { roleId, ...extra });

const SNAPSHOT = {
  version: 1,
  generatedAt: '2026-12-28T00:00:00.000Z',
  owner: { name: 'Sample Person', currentEmployer: 'Example Works' },
  roles: [
    { id: 'now', employer: 'Example Works', title: 'Consultant', start: '2025-01-01', end: null, current: true },
    { id: 'before', employer: 'Sample College', title: 'Administrator', start: '2020-01-01', end: '2024-12-31', current: false },
    { id: 'old', employer: 'Old Shop', title: 'Clerk', start: '2012-01-01', end: '2014-01-01', current: false }
  ],
  items: [
    item('headline-engineer', 'headline', 'Platform Engineer', { titleFamily: 'engineer' }),
    item('summary-engineer', 'summary', 'Platform engineer who works with colleges.', { titleFamily: 'engineer' }),
    ...['one', 'two', 'three', 'four', 'five'].map((name) => bullet(`now-${name}`, 'now', { tags: ['integration'] })),
    bullet('before-one', 'before', { priority: 3 }),
    bullet('before-two', 'before', { tags: ['integration'], priority: 2 }),
    bullet('before-three', 'before', { priority: 1 }),
    bullet('before-secret', 'before', { verified: false, priority: 1, tags: ['integration'] }),
    bullet('old-one', 'old', { priority: 1, tags: ['integration'] }),
    item('skill-rest', 'skill', 'REST APIs', { tags: ['integration'] }),
    item('skill-flow', 'skill', 'Flow')
  ]
};

const SITE = {
  persona: 'Engineer',
  headline: 'Site headline',
  summary: 'Site summary',
  header: { name: 'Sample Person', title: 'Engineer', portfolioUrl: 'https://example.com' },
  roles: [
    { id: 'a1', title: 'Consultant', employer: 'Example Works', startDate: '2025-01-01', isCurrent: true, highlights: ['Site bullet'] },
    { id: 'a2', title: 'Administrator', employer: 'Sample College', startDate: '2020-01-01', endDate: '2024-12-31', highlights: [] },
    { id: 'a3', title: 'Clerk', employer: 'Old Shop', startDate: '2012-01-01', endDate: '2014-01-01', highlights: [] }
  ],
  projects: [],
  skillGroups: [
    { category: 'Integration', skills: ['REST APIs'] },
    { category: 'Automation', skills: ['Flow'] }
  ],
  certifications: [
    { name: 'Kept', issuer: 'Issuer', dateValue: '2024-01-01', isRetired: false },
    { name: 'Gone', issuer: 'Issuer', dateValue: '2020-01-01', isRetired: true }
  ],
  education: []
};

const POSTING = { title: 'Platform Engineer', company: 'Acme', location: 'Remote', text: 'We need integration work.' };

const answer = (changes = {}) => ({
  title_family: 'engineer',
  top_requirements: [
    { requirement: 'Integration', match: 'strong', evidence_ids: ['now-one'], note: '' },
    { requirement: 'REST', match: 'partial', evidence_ids: ['skill-rest'], note: '' },
    { requirement: 'Fundraising systems', match: 'gap', evidence_ids: [], note: '' }
  ],
  headline_id: 'headline-engineer',
  summary_id: 'summary-engineer',
  roles: [
    { role_id: 'now', include: true, bullet_ids: ['now-one', 'now-two', 'now-three', 'now-four'] },
    { role_id: 'before', include: false, bullet_ids: [] }
  ],
  skill_ids: ['skill-rest'],
  project_ids: [],
  hard_filter_flags: ['Posting asks for degree'],
  missing_evidence_suggestions: ['No evidence for fundraising systems'],
  ...changes
});

/** A provider that gives each answer in turn and keeps what it was sent. */
function scripted(...answers) {
  const sent = [];
  return {
    name: 'test',
    model: 'none',
    sent,
    async complete(request) {
      sent.push(request);
      return { text: JSON.stringify(answers[Math.min(sent.length, answers.length) - 1]), usage: { inputTokens: 10, outputTokens: 5 } };
    }
  };
}

const pick = (provider) => selectForPosting({ provider, posting: POSTING, snapshot: SNAPSHOT, validateSelection });
const total = (bullets) => [...bullets.values()].flat().length;

test('the provider sees verified items only, and the gaps come back', async () => {
  const provider = scripted(answer());
  const { selection, attempts } = await pick(provider);
  assert.equal(attempts, 1);
  assert.ok(!provider.sent[0].user.includes('before-secret'));
  assert.match(provider.sent[0].user, /General platform experience is never evidence for a business area/);
  assert.equal(selection.top_requirements[2].match, 'gap');
  assert.deepEqual(selection.missing_evidence_suggestions, ['No evidence for fundraising systems']);
});

test('a refused selection gets one more try with its errors, and the usage adds up', async () => {
  const provider = scripted(answer({ headline_id: 'made-up' }), answer());
  const { attempts, usage } = await pick(provider);
  assert.equal(attempts, 2);
  assert.match(provider.sent[1].user, /selection\.unknown_id/);
  assert.deepEqual(usage, { inputTokens: 20, outputTokens: 10 });
});

test('a skill listed twice is printed once, and a bullet listed twice still fails', async () => {
  const { selection, attempts } = await pick(scripted(answer({ skill_ids: ['skill-rest', 'skill-rest'] })));
  assert.equal(attempts, 1);
  assert.deepEqual(selection.skill_ids, ['skill-rest']);
  const twice = { ...answer().roles[0], bullet_ids: ['now-one', 'now-one', 'now-two', 'now-three'] };
  await assert.rejects(pick(scripted(answer({ roles: [twice] }))), /duplicate_id/);
});

test('an unknown, unverified or misplaced id stops the run after the second try', async () => {
  const withBullets = (roleId, ids) => answer({ roles: [answer().roles[0], { role_id: roleId, include: true, bullet_ids: ids }] });
  await assert.rejects(pick(scripted(answer({ skill_ids: ['made-up'] }))), /unknown_id/);
  await assert.rejects(pick(scripted(withBullets('before', ['before-secret']))), /unknown_id/);
  await assert.rejects(pick(scripted(withBullets('before', ['old-one']))), /wrong_role/);
});

test('the resume takes its text from the picked items and everything else from the site', async () => {
  const { selection, view } = await pick(scripted(answer()));
  const resume = resumeFor({ siteResume: SITE, siteResumes: [SITE], view, selection, bullets: new Map([['now', ['now-two', 'now-one']]]) });
  assert.equal(resume.headline, 'Platform Engineer');
  assert.equal(resume.summary, 'Platform engineer who works with colleges.');
  assert.deepEqual(resume.roles[0].highlights, ['Did the now two work for a team.', 'Did the now one work for a team.']);
  assert.deepEqual(resume.roles[1].highlights, []);
  assert.equal(resume.roles.length, 3, 'No job is ever left out');
  assert.deepEqual(resume.skillGroups, [{ category: 'Integration', skills: ['REST APIs'] }]);
  assert.deepEqual(resume.certifications.map((entry) => entry.name), ['Kept']);
  assert.equal(resume.header, SITE.header);
  assert.throws(() => joinRoles({ roles: [{ title: 'New job', employer: 'Nowhere' }] }, view), /not in the snapshot/);
});

test('the fill rules put matching evidence first, then priority', async () => {
  const { selection, view } = await pick(scripted(answer()));
  assert.deepEqual(fillCandidates(selection, view).map((entry) => entry.id), ['old-one', 'now-five', 'before-two', 'before-three', 'before-one']);
});

test('skills are topped up after the picks, and one my site never prints is never offered', async () => {
  const { selection, view } = await pick(scripted(answer()));
  assert.deepEqual(fillSkills(selection, view), ['skill-rest', 'skill-flow']);
  assert.deepEqual(fillSkills(selection, view, 1), ['skill-rest']);
  const hidden = { ...SNAPSHOT, items: [...SNAPSHOT.items, item('skill-hidden', 'skill', 'Data Migration')] };
  const offered = printableSnapshot(hidden, [SITE]);
  assert.deepEqual(offered.items.map((entry) => entry.id), SNAPSHOT.items.map((entry) => entry.id));
});

test('room on the page is filled, an empty role first, and never past the budget or the cap', async () => {
  const { selection, view } = await pick(scripted(answer()));
  const fit = (most, roleCap = 7) => fitBullets({ selection, view, printedRoleIds: ['now', 'before'], roleCap, pagesOf: async (bullets) => (total(bullets) > most ? 3 : 2) });
  const one = await fit(5);
  assert.deepEqual(one.added, ['before-two'], 'The role with no bullet comes before a fifth one for the current role');
  const all = await fit(99);
  assert.deepEqual(all.added, ['before-two', 'now-five', 'before-three', 'before-one'], 'A folded job gets no bullets');
  const capped = await fit(99, 4);
  assert.equal(capped.bullets.get('now').length, 4);
});

test('a resume that is too long loses the last bullet of its longest role, never its only one', async () => {
  const { selection, view } = await pick(scripted(answer({ roles: [answer().roles[0], { role_id: 'before', include: true, bullet_ids: ['before-one'] }] })));
  const fit = (most) => fitBullets({ selection, view, printedRoleIds: ['now', 'before'], pagesOf: async (bullets) => (total(bullets) > most ? 3 : 2) });
  const trimmed = await fit(3);
  assert.deepEqual(trimmed.removed, ['now-four', 'now-three']);
  assert.deepEqual(trimmed.added, [], 'Nothing is added back after a trim');
  assert.deepEqual(trimmed.bullets.get('before'), ['before-one']);
  await assert.rejects(fit(1), /does not fit 2 pages/);
});

test('a bullet to keep is found by a few words, and a loose, wrong or unverified one is refused', () => {
  assert.deepEqual(findKept(['BEFORE one', 'before-one', 'now two'], SNAPSHOT), ['before-one', 'now-two']);
  assert.throws(() => findKept(['work for a team'], SNAPSHOT), /matches 9 bullets/);
  assert.throws(() => findKept(['no such words'], SNAPSHOT), /matches no verified bullet/);
  assert.throws(() => findKept(['before secret'], SNAPSHOT), /matches no verified bullet/);
  assert.throws(() => findKept(['  '], SNAPSHOT), /matches no verified bullet/);
});

test('a kept bullet goes first in its role and is never trimmed', async () => {
  const { selection, view } = await pick(scripted(answer()));
  const kept = ['now-four', 'before-one'];
  const plan = withKept(selection, view, kept);
  assert.deepEqual(plan.roles[0].bullet_ids, ['now-four', 'now-one', 'now-two', 'now-three']);
  assert.deepEqual(plan.roles[1], { role_id: 'before', include: true, bullet_ids: ['before-one'] });
  assert.deepEqual(selection.roles[1].bullet_ids, [], 'The picks are left as they were');
  const fit = (most) => fitBullets({ kept, selection: plan, view, printedRoleIds: ['now', 'before'], pagesOf: async (bullets) => (total(bullets) > most ? 3 : 2) });
  const { bullets, removed } = await fit(2);
  assert.deepEqual(removed, ['now-three', 'now-two', 'now-one']);
  assert.deepEqual([...bullets.values()].flat(), ['now-four', 'before-one']);
  await assert.rejects(fit(1), /the ones you asked to keep/);
});

test('a wrong keep word stops the run before any model call, and an early job cannot keep a bullet', async () => {
  const run = (keep, provider) => tailorResume({ posting: POSTING, snapshot: SNAPSHOT, siteResumes: { Engineer: SITE, Architect: SITE, Consultant: SITE }, provider, categories: [], keep });
  const provider = scripted(answer());
  await assert.rejects(run(['no such words'], provider), /matches no verified bullet/);
  assert.equal(provider.sent.length, 0);
  await assert.rejects(run(['old one'], provider), /prints as one line/);
  const result = await run(['before one'], provider);
  assert.ok(result.selection.roles.find((role) => role.role_id === 'before').bullet_ids.includes('before-one'));
  assert.match(result.report, /Kept because I asked\n\n {2}- Did the before one/);
});

test('the report lists evidence and gaps, and a posting cannot add markup to it', async () => {
  const { selection, view } = await pick(scripted(answer()));
  const report = gapReport({ posting: { ...POSTING, title: 'Engineer\n# [Click](http://bad)' }, selection, view, added: ['now-five'], removed: [], provider: { name: 'test', model: 'none' } });
  assert.match(report, /\*\*Integration\*\*: strong\n {2}- Did the now one work for a team\./);
  assert.match(report, /Fundraising systems\*\*: gap/);
  assert.match(report, /No evidence for fundraising systems/);
  assert.match(report, /Posting asks for degree/);
  assert.match(report, /Added by rule to fill the page\n\n {2}- Did the now five/);
  assert.ok(!/^# \[Click/m.test(report));
  assert.ok(!report.includes('[Click]('));
});

test('a posting becomes a PDF of two pages at most that passes the layout and text checks', async () => {
  const result = await tailorResume({ posting: POSTING, snapshot: SNAPSHOT, siteResumes: { Engineer: SITE, Architect: SITE, Consultant: SITE }, provider: scripted(answer()), categories: [], phone: '(555) 010-0100' });
  assert.equal(result.pdf.subarray(0, 5).toString(), '%PDF-');
  assert.ok(result.pages <= 2);
  assert.ok(!result.added.includes('before-secret'));
  assert.ok(!result.report.includes('555'), 'The phone number is on the PDF only');
  assert.ok(!JSON.stringify(result.selection).includes('555'));
});

test('the org rows become a snapshot that meets the contract', () => {
  const shared = { Requirement_Tags__c: 'integration;backend', Selection_Priority__c: '1', Is_Verified__c: true, Visibility__c: 'Public' };
  const records = {
    roles: [{ Public_Key__c: 'exp_aaaaaaaaaa', Name: 'Consultant', Employer__r: { Name: 'Example Works' }, Start_Date__c: '2025-01-01', End_Date__c: null, Is_Current_Role__c: true, Is_Primary_Role__c: true }],
    variants: [{ ...shared, Public_Key__c: 'engineer-summary', Variant_Type__c: 'Summary', Text__c: 'A summary.', Title_Family__c: 'engineer' }],
    bullets: [{ ...shared, Public_Key__c: 'hlt_aaaaaaaaaa', Description__c: 'A bullet.', Is_Verified__c: false, Experience__r: { Public_Key__c: 'exp_aaaaaaaaaa' } }],
    skills: [{ ...shared, Public_Key__c: 'skl_aaaaaaaaaa', Name: 'Long name', Display_Name__c: 'Short', Persona_Tag__c: 'Admin;Engineer', Requirement_Tags__c: null }, { ...shared, Public_Key__c: 'skl_bbbbbbbbbb', Name: 'Off the site', Persona_Tag__c: 'Admin' }]
  };
  const options = { ownerName: 'Sample Person', generatedAt: '2026-12-28T00:00:00.000Z' };
  const snapshot = assertSnapshot(snapshotFromRecords(records, options));
  assert.equal(snapshot.owner.currentEmployer, 'Example Works');
  assert.deepEqual(snapshot.items.map((entry) => [entry.type, entry.text, entry.verified]), [['summary', 'A summary.', true], ['bullet', 'A bullet.', false], ['skill', 'Short', true]]);
  assert.deepEqual(snapshot.items[2].tags, []);
  const hidden = { ...records, skills: [{ ...records.skills[0], Visibility__c: 'Private' }] };
  assert.throws(() => assertSnapshot(snapshotFromRecords(hidden, options)), /visibility private/);
  assert.throws(() => snapshotFromRecords({ ...records, roles: [] }, options), /Exactly one role/);
});

test('the site payloads are read from the page, and a missing one is named', () => {
  const page = (focuses) => {
    const reads = Object.fromEntries(focuses.map((focus) => [`ResumeController.getResume|{"persona":"${focus}"}`, { ...SITE, persona: focus }]));
    return `<html><script>var x = 1;</script><script type="application/json">${JSON.stringify({ reads })}</script></html>`;
  };
  assert.equal(resumesFromPage(page(['Engineer', 'Architect', 'Consultant'])).Architect.persona, 'Architect');
  assert.throws(() => resumesFromPage(page(['Engineer'])), /Architect, Consultant/);
});

test('the org template is sent the whole prompt, and its text or its error comes back', async () => {
  const seen = [];
  const provider = agentforceProvider({ org: 'my-org', post: async (request) => (seen.push(request), JSON.stringify({ generations: [{ text: '{"a":1}' }] })) });
  assert.equal((await provider.complete({ system: 'Rules', user: 'Posting' })).text, '{"a":1}');
  assert.equal(seen[0].org, 'my-org');
  assert.deepEqual(seen[0].body, requestBody('Rules', 'Posting'));
  assert.equal(seen[0].body.inputParams.valueMap['Input:Prompt'].value, 'Rules\n\nPosting');
  assert.throws(() => textOf('[{"message":"Limit reached","errorCode":"X"}]'), /Limit reached/);
  assert.throws(() => textOf('not json'), /no readable answer/);
  assert.throws(() => textOf('{"generations":[]}'), /no text/);
});

test('the options are checked before anything runs', () => {
  assert.ok(PROVIDERS.includes(parseArgs(['--posting', 'a.txt']).provider));
  assert.deepEqual(parseArgs(['--posting', 'a.txt', '--keep', 'one', '--keep', 'two']).keep, ['one', 'two']);
  assert.throws(() => parseArgs([]), /needs a file/);
  assert.throws(() => parseArgs(['--posting', 'a.txt', '--provider', 'other']), /must be one of/);
  assert.throws(() => parseArgs(['--posting', 'a.txt', '--wat', 'x']), /Unknown option/);
  assert.throws(() => parseArgs(['--posting']), /needs a value/);
});

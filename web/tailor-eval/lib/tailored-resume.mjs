/**
 * Builds one resume for one job posting from my own verified items.
 *
 * A provider reads the posting and returns item ids only. The selection check refuses an id that
 * does not exist, sits in the wrong slot or is not in the data it was given, and that data holds
 * public, verified items only. The chosen ids are then laid over the resume payload my site
 * already serves, so the header, dates, certifications, education and projects are the site's own.
 * Fixed rules fill the room left with my other verified bullets, or trim what does not fit.
 * No step writes or rewords text.
 */
import { SELECTOR_PROMPT } from '../../functions/_lib/tailor/prompts/selector.js';
import { viewForMode } from '../../functions/_lib/tailor/select.js';
import { parseSelection, selectorMessage } from './pipeline.mjs';

export const PAGE_BUDGET = 2;
/** The most bullets the fill rules give one role, so an old job never outgrows a recent one. */
export const ROLE_CAP = 7;
// The fill rules bring the skills up to this many, so a short pick never leaves a bare section.
export const SKILL_TARGET = 14;
/** The wait allowed for one posting, both tries included. */
export const SELECT_TIMEOUT_MS = 115000;

/**
 * Asked for on top of the shared selector prompt, which other work is changing. Without it a
 * picker folds the business a platform serves into a match on the platform, and hides the gap.
 */
export const SUBJECT_RULES = `
MORE RULES FOR THIS ANSWER
- List to yourself every subject the posting names: the business area the work serves, each system or tool, and each kind of task. Treat the business area as its own requirement, apart from the platform work that serves it.
- A subject is strong only when the text of an item names it or plainly describes it. General platform experience is never evidence for a business area.
- When no item covers a subject, give it an entry with match "gap" and no evidence_ids, and describe it in missing_evidence_suggestions.
- When an item covers the nearest related area, use match "partial", say in note what is missing, and include that item in its role's bullets.`;

const roleKey = (employer, title) => JSON.stringify([employer, title]);

function retryNote(errors) {
  const lines = errors.map((error) => `- ${error.code}: ${error.message}${error.offending ? ` (${error.offending})` : ''}`);
  return `\n\nYOUR PREVIOUS ANSWER FAILED THESE CHECKS\n${lines.join('\n')}\nAnswer again and follow every rule.`;
}

/** Drops a skill listed twice, which changes nothing on the page. Every other fault still fails. */
function withoutRepeatedSkills(text) {
  const selection = parseSelection(text);
  return Array.isArray(selection?.skill_ids) ? { ...selection, skill_ids: [...new Set(selection.skill_ids)] } : text;
}

/**
 * Asks the provider for a selection, checks it, and gives it one more try with the errors.
 * Checked in owner mode so the gaps come back, against a view that holds verified items only, so
 * an unverified id is refused as unknown.
 * @returns {Promise<{selection: object, view: object, usage: object, attempts: number}>}
 */
export async function selectForPosting({ provider, posting, snapshot, validateSelection, categories = [], timeoutMs = SELECT_TIMEOUT_MS }) {
  const view = viewForMode(snapshot, 'visitor');
  const user = `${selectorMessage(posting, view)}\n${SUBJECT_RULES}`;
  const usage = { inputTokens: 0, outputTokens: 0 };
  const signal = AbortSignal.timeout(timeoutMs);
  let check;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const answer = await provider.complete({
      kind: 'selector',
      system: SELECTOR_PROMPT,
      user: attempt === 1 ? user : user + retryNote(check.errors),
      context: { posting, snapshot: view, categories },
      signal
    });
    usage.inputTokens += answer.usage?.inputTokens || 0;
    usage.outputTokens += answer.usage?.outputTokens || 0;
    check = validateSelection(withoutRepeatedSkills(answer.text ?? ''), view, { mode: 'owner' });
    if (check.ok) return { selection: check.selection, view, usage, attempts: attempt };
  }
  const reasons = check.errors.map((error) => `${error.code}: ${error.message} (${error.offending})`);
  throw Object.assign(new Error(`The selection failed its checks twice, so no resume was made:\n- ${reasons.join('\n- ')}`), {
    code: 'SELECTION_REFUSED'
  });
}

/** The site's roles joined to the snapshot's by employer and title, never by position. */
export function joinRoles(siteResume, view) {
  const byKey = new Map(view.roles.map((role) => [roleKey(role.employer, role.title), role]));
  return siteResume.roles.map((role) => {
    const match = byKey.get(roleKey(role.employer, role.title));
    if (!match) throw new Error(`The site's role ${role.title} at ${role.employer} is not in the snapshot. Refresh the data.`);
    return { site: role, id: match.id };
  });
}

/** Every skill the site prints, with its category, in the site's order. */
export function skillCategories(siteResumes) {
  const order = [];
  const categoryOf = new Map();
  for (const resume of siteResumes)
    for (const group of resume.skillGroups || []) {
      if (!order.includes(group.category)) order.push(group.category);
      for (const skill of group.skills) if (!categoryOf.has(skill)) categoryOf.set(skill, group.category);
    }
  return { order, categoryOf };
}

/** Lays a plan over the site's payload. bullets is a Map of role id to item ids. */
export function resumeFor({ siteResume, siteResumes, view, selection, bullets }) {
  const items = new Map(view.items.map((item) => [item.id, item]));
  const text = (id) => items.get(id).text;
  const { order, categoryOf } = skillCategories(siteResumes);
  const chosen = selection.skill_ids.map(text);
  return {
    ...siteResume,
    headline: text(selection.headline_id),
    summary: text(selection.summary_id),
    roles: joinRoles(siteResume, view).map(({ site, id }) => ({ ...site, highlights: (bullets.get(id) || []).map(text) })),
    skillGroups: order
      .map((category) => ({ category, skills: chosen.filter((skill) => categoryOf.get(skill) === category) }))
      .filter((group) => group.skills.length > 0),
    // A retired certification takes a line a posting never asks for.
    certifications: (siteResume.certifications || []).filter((entry) => entry.isRetired !== true)
  };
}

/** Every item, best first: shares a tag with the evidence, then my priority, then snapshot order. */
function rankByEvidence(selection, view) {
  const items = new Map(view.items.map((item) => [item.id, item]));
  const wanted = new Set(selection.top_requirements.flatMap((entry) => entry.evidence_ids).flatMap((id) => items.get(id)?.tags || []));
  return view.items
    .map((item, index) => ({ item, index, hits: item.tags.filter((tag) => wanted.has(tag)).length }))
    .sort((a, b) => Number(b.hits > 0) - Number(a.hits > 0) || a.item.priority - b.item.priority || b.hits - a.hits || a.index - b.index)
    .map(({ item }) => item);
}

/** The picked skill ids, topped up to the target. The picks stay first. */
export function fillSkills(selection, view, target = SKILL_TARGET) {
  const picked = new Set(selection.skill_ids);
  const rest = rankByEvidence(selection, view).filter((item) => item.type === 'skill' && !picked.has(item.id));
  return [...selection.skill_ids, ...rest.slice(0, Math.max(0, target - picked.size)).map((item) => item.id)];
}

/**
 * The snapshot without the skills my site prints in no version. Each has no category to print
 * under, and I keep some off the site on purpose, so a provider is never offered one.
 */
export function printableSnapshot(snapshot, siteResumes) {
  const { categoryOf } = skillCategories(siteResumes);
  return { ...snapshot, items: snapshot.items.filter((item) => item.type !== 'skill' || categoryOf.has(item.text)) };
}

/**
 * The verified bullets the selection left out, best first: those that share a tag with the
 * evidence for a top requirement, then by my priority, then in the snapshot's order.
 */
export function fillCandidates(selection, view) {
  const ranked = rankByEvidence(selection, view);
  const picked = new Set(selection.roles.flatMap((entry) => entry.bullet_ids));
  return ranked.filter((item) => item.type === 'bullet' && !picked.has(item.id));
}

/**
 * The ids of the bullets I asked to keep. Each entry is an id or a few words of one verified
 * bullet. No match, or more than one, is an error, so a typing slip never drops a bullet quietly.
 */
export function findKept(keep, snapshot) {
  const bullets = viewForMode(snapshot, 'visitor').items.filter((item) => item.type === 'bullet');
  const ids = keep.map((entry) => {
    const words = entry.trim().toLowerCase();
    const hits = words ? bullets.filter((item) => item.id === entry.trim() || item.text.toLowerCase().includes(words)) : [];
    if (hits.length === 1) return hits[0].id;
    const found = hits.map((item) => `\n- ${item.text}`).join('');
    throw new Error(hits.length ? `"${entry}" matches ${hits.length} bullets. Use more words.${found}` : `"${entry}" matches no verified bullet.`);
  });
  return [...new Set(ids)];
}

/** The selection with every kept bullet first in its role, and the role included. */
export function withKept(selection, view, kept) {
  const roleOf = new Map(view.items.map((item) => [item.id, item.roleId]));
  const roles = selection.roles.map((entry) => ({ ...entry, bullet_ids: [...entry.bullet_ids] }));
  for (const roleId of new Set(kept.map((id) => roleOf.get(id)))) {
    let role = roles.find((entry) => entry.role_id === roleId);
    if (!role) roles.push((role = { role_id: roleId, bullet_ids: [] }));
    const mine = kept.filter((id) => roleOf.get(id) === roleId);
    role.include = true;
    role.bullet_ids = [...mine, ...role.bullet_ids.filter((id) => !mine.includes(id))];
  }
  return { ...selection, roles };
}

/**
 * Fits the resume to the page budget. pagesOf takes a map of role id to bullet ids and says how
 * many pages it draws. Too long: the last bullet of the role with the most bullets goes, the
 * oldest role first on a tie, and never a role's only bullet or one I asked to keep. Room left: candidates are tried in
 * order, a printed role with no bullet first, and each stays only if the page count holds.
 * @returns {Promise<{bullets: Map, added: string[], removed: string[]}>}
 */
export async function fitBullets({ selection, view, printedRoleIds, pagesOf, budget = PAGE_BUDGET, roleCap = ROLE_CAP, kept = [] }) {
  const bullets = new Map(selection.roles.filter((entry) => entry.include).map((entry) => [entry.role_id, [...entry.bullet_ids]]));
  const added = [];
  const removed = [];
  const count = (id) => (bullets.get(id) || []).length;
  const canTrim = (id) => count(id) > 1 && bullets.get(id).some((bullet) => !kept.includes(bullet));
  while ((await pagesOf(bullets)) > budget) {
    const longest = printedRoleIds.reduce((best, id) => (canTrim(id) && (best === null || count(id) >= count(best)) ? id : best), null);
    if (longest === null) throw new Error(`The resume does not fit ${budget} pages, even with one bullet a role${kept.length ? ' and the ones you asked to keep' : ''}.`);
    const list = bullets.get(longest);
    removed.push(...list.splice(list.findLastIndex((id) => !kept.includes(id)), 1));
  }
  if (removed.length) return { bullets, added, removed };
  const candidates = fillCandidates(selection, view).filter((item) => printedRoleIds.includes(item.roleId));
  const tryAdd = async (item) => {
    const next = new Map(bullets).set(item.roleId, [...(bullets.get(item.roleId) || []), item.id]);
    if ((await pagesOf(next)) > budget) return;
    bullets.set(item.roleId, next.get(item.roleId));
    added.push(item.id);
  };
  for (const id of printedRoleIds) {
    const first = count(id) === 0 && candidates.find((item) => item.roleId === id);
    if (first) await tryAdd(first);
  }
  for (const item of candidates) if (!added.includes(item.id) && count(item.roleId) < roleCap) await tryAdd(item);
  return { bullets, added, removed };
}

/** Untrusted text on one plain line, so a posting cannot add markup to my report. */
const plain = (value) =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .replace(/[\\`*_[\]<>#|]/g, '\\$&')
    .trim();

/** What the posting asks for, what backs it, what does not, and what the rules changed. */
export function gapReport({ posting, selection, view, added, removed, provider, kept = [] }) {
  const items = new Map(view.items.map((item) => [item.id, item]));
  const quote = (id) => `  - ${items.get(id).text}`;
  const list = (title, lines, none) => [`## ${title}`, '', ...(lines.length ? lines : [none]), ''];
  const asked = selection.top_requirements.flatMap((entry) => [
    `- **${plain(entry.requirement)}**: ${entry.match}${entry.note.trim() ? `. ${plain(entry.note)}` : ''}`,
    ...entry.evidence_ids.map(quote)
  ]);
  return [
    `# ${plain(posting.title)}, ${plain(posting.company)}`,
    '',
    `Picked by ${provider.name} (${provider.model}). Every line on the resume is my own verified text.`,
    '',
    ...list('What the posting asks for', asked, 'Nothing was listed.'),
    ...list('Not covered by my records', selection.missing_evidence_suggestions.map((entry) => `- ${plain(entry)}`), 'Nothing was flagged.'),
    ...list('Check before applying', selection.hard_filter_flags.map((entry) => `- ${plain(entry)}`), 'Nothing was flagged.'),
    ...list('Kept because I asked', kept.map(quote), 'Nothing.'),
    ...list('Added by rule to fill the page', added.map(quote), 'Nothing.'),
    ...list('Removed by rule to fit the page', removed.map(quote), 'Nothing.')
  ].join('\n');
}

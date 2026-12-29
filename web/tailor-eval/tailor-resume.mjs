/**
 * Turns one job posting into a two page resume PDF and a short report. It runs on my computer
 * only, and everything it writes goes where git ignores it.
 *
 *   node tailor-eval/tailor-resume.mjs --posting <file> --title "<job title>" --company "<name>"
 *
 * Options:
 *   --posting   the posting. A text file, or a JSON file with title, company, location and text.
 *   --title     the job title. Needed for a text file.
 *   --company   the company. Needed for a text file.
 *   --location  optional.
 *   --keep      a few words of a bullet that must stay in. Repeat it for more than one.
 *   --provider  who picks: agentforce, claude, gemini, workers-ai, paid, or rules, which calls no
 *               model. Default agentforce, which uses my CLI sign in. The others read their keys
 *               from the environment, as the evaluation does.
 *   --data      the folder refresh-resume-data.mjs wrote. Default tailor-eval/private/resume-data.
 *   --phone     a phone number for this copy. It is printed on the PDF and saved nowhere else.
 *   --out       the folder for results. Default tailor-eval/private/resumes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkModel, loadShipped, PAGE_OPTIONS } from '../build/resume-pdf-check.mjs';
import { validateResume, validateSelection } from '../functions/_lib/tailor/index.js';
import { assertSnapshot } from './build-snapshot.mjs';
import { assertPrivateFolder } from './lib/private.mjs';
import { agentforceProvider } from './lib/agentforce.mjs';
import { createProvider } from './lib/providers.mjs';
import { fillSkills, findKept, fitBullets, gapReport, joinRoles, PAGE_BUDGET, printableSnapshot, resumeFor, selectForPosting, withKept } from './lib/tailored-resume.mjs';

const EVAL_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.join(EVAL_DIR, 'private', 'resume-data');
export const OUT_DIR = path.join(EVAL_DIR, 'private', 'resumes');
export const PROVIDERS = ['agentforce', 'claude', 'gemini', 'workers-ai', 'paid', 'rules'];
const FAMILY_FOCUS = { architect: 'Architect', consultant: 'Consultant' };
const FLAGS = ['posting', 'title', 'company', 'location', 'provider', 'data', 'phone', 'out', 'keep'];
/** A posting longer than this is a mistake, such as a whole saved page. */
export const MAX_POSTING_CHARS = 30000;

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));

export function parseArgs(argv) {
  const args = { provider: 'agentforce', data: DATA_DIR, out: OUT_DIR, phone: '', keep: [] };
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i].replace(/^--/, '');
    if (!argv[i].startsWith('--') || !FLAGS.includes(name)) throw new Error(`Unknown option ${argv[i]}.`);
    if (argv[i + 1] === undefined) throw new Error(`${argv[i]} needs a value.`);
    if (name === 'keep') args.keep.push(argv[i + 1]);
    else args[name] = argv[i + 1];
  }
  if (!args.posting) throw new Error('--posting needs a file.');
  if (!PROVIDERS.includes(args.provider)) throw new Error(`--provider must be one of ${PROVIDERS.join(', ')}.`);
  return args;
}

export function readPosting(args) {
  const raw = args.posting.endsWith('.json') ? readJson(args.posting) : { text: fs.readFileSync(args.posting, 'utf8') };
  const posting = { location: '', ...raw };
  for (const key of ['title', 'company', 'location']) if (args[key]) posting[key] = args[key];
  for (const key of ['title', 'company', 'text']) if (!String(posting[key] ?? '').trim()) throw new Error(`The posting has no ${key}.`);
  if (posting.text.length > MAX_POSTING_CHARS) throw new Error(`The posting is over ${MAX_POSTING_CHARS} characters. Paste the job description only.`);
  return posting;
}

/** Builds the resume for a posting. Returns the PDF bytes, the report and what was chosen. */
export async function tailorResume({ posting, snapshot, siteResumes, provider, categories, phone = '', keep = [] }) {
  // Checked first, so a wrong word costs no model call.
  const kept = findKept(keep, snapshot);
  const offered = printableSnapshot(snapshot, Object.values(siteResumes));
  const { selection: picked, view, usage, attempts } = await selectForPosting({ provider, posting, snapshot: offered, validateSelection, categories });
  const selection = { ...withKept(picked, view, kept), skill_ids: fillSkills(picked, view) };
  const addedSkills = selection.skill_ids.slice(picked.skill_ids.length);
  const siteResume = siteResumes[FAMILY_FOCUS[selection.title_family] || 'Engineer'];
  const { format, layout, documentPdf, jsPDF, fonts } = await loadShipped();
  const options = { ...PAGE_OPTIONS, phone };
  const modelOf = (bullets) => format.buildViewModel(resumeFor({ siteResume, siteResumes: Object.values(siteResumes), view, selection, bullets }), options);
  const draw = (model) => {
    const doc = new jsPDF({ unit: layout.page.unit, format: layout.page.format, compress: true });
    const family = documentPdf.createPdfLoader(null, layout).registerFonts(doc, fonts);
    format.writePdf(doc, model, { family, title: format.pdfTitle(model, posting.title), tagged: true });
    return doc;
  };
  // Older jobs fold into one line with no bullets, so only a role with its own heading counts.
  const printed = new Set(modelOf(new Map()).roles.map((role) => role.key));
  const printedRoleIds = joinRoles(siteResume, view)
    .filter(({ site }) => printed.has(site.id))
    .map(({ id }) => id);
  const folded = kept.find((id) => !printedRoleIds.includes(view.items.find((item) => item.id === id).roleId));
  if (folded) throw new Error(`The bullet ${folded} belongs to an early job that prints as one line, so it cannot be kept.`);
  const fitted = await fitBullets({ kept, selection, view, printedRoleIds, pagesOf: (plan) => draw(modelOf(plan)).getNumberOfPages() });

  const { bullets, removed } = fitted;
  const added = [...fitted.added, ...addedSkills];

  const model = modelOf(bullets);
  const layoutCheck = await checkModel(model, { budget: PAGE_BUDGET });
  const final = { ...selection, roles: [...bullets].map(([role_id, bullet_ids]) => ({ role_id, include: true, bullet_ids })) };
  const textCheck = validateResume(format.toAtsText(format.buildLines(model)), { selection: final, snapshot: view });
  const problems = [...layoutCheck.failures.map((name) => `layout: ${name}`), ...textCheck.errors.map((error) => `${error.code}: ${error.message} (${error.offending})`)];
  if (problems.length) throw new Error(`The resume failed its checks, so it was not saved:\n- ${problems.join('\n- ')}`);
  return {
    pdf: Buffer.from(draw(model).output('arraybuffer')),
    report: gapReport({ posting, selection, view, added, removed, provider, kept }),
    selection: final,
    added,
    removed,
    usage,
    attempts,
    pages: layoutCheck.pages
  };
}

export function loadData(dir) {
  const files = ['resume-snapshot.json', 'site-resumes.json'].map((name) => path.join(dir, name));
  if (!files.every((file) => fs.existsSync(file))) throw new Error(`No resume data in ${dir}. Run refresh-resume-data.mjs first.`);
  const categories = readJson(path.join(EVAL_DIR, 'categories.json')).categories;
  return {
    snapshot: assertSnapshot(readJson(files[0]), { categories: categories.map((category) => category.id) }),
    siteResumes: readJson(files[1]),
    categories
  };
}

async function main(argv) {
  const args = parseArgs(argv);
  assertPrivateFolder(args.out);
  const posting = readPosting(args);
  const data = loadData(args.data);
  const local = { agentforce: agentforceProvider, rules: () => ({ ...createProvider('fake'), name: 'fixed rules', model: 'no model' }) };
  const provider = (local[args.provider] || (() => createProvider(args.provider)))();
  const result = await tailorResume({ ...data, posting, provider, phone: args.phone, keep: args.keep });
  const slug = `${posting.company}-${posting.title}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
  const folder = path.join(args.out, `${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}-${slug}`);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'Ryan-Bumstead-Resume.pdf'), result.pdf);
  fs.writeFileSync(path.join(folder, 'report.md'), result.report);
  fs.writeFileSync(path.join(folder, 'selection.json'), JSON.stringify({ selection: result.selection, added: result.added, removed: result.removed, usage: result.usage }, null, 2));
  console.log(`${result.pages} pages. ${result.added.length} bullets and skills added and ${result.removed.length} removed by rule.`);
  console.log(`Data from ${data.snapshot.generatedAt}. Saved to ${folder}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}

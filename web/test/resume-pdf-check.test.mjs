import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  loadShipped,
  renderModel,
  readTextLayer,
  findCollisions,
  readingRows,
  checkOrder,
  checkRoundTrip,
  checkFields,
  parseFields,
  monthRange,
  checkModel,
  pageGaps,
  checkPageTops,
  MAX_GAP,
  failuresOf,
  classifyFailures,
  resumesFrom,
  withoutRetired,
  variantsOf,
  runChecks,
  summaryRows,
  PAGE_OPTIONS,
  PUBLIC_FOCUSES,
  TOLERANCE
} from '../build/resume-pdf-check.mjs';
import { PERSONAS } from '../build/plan.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const readJson = (...parts) => JSON.parse(readFileSync(path.join(here, ...parts), 'utf8'));
const reads = readJson('..', 'fixtures', 'reads.json');
const budgets = readJson('resume-pdf', 'page-budget.json');
const expected = readJson('resume-pdf', 'expected-failures.json');
// A synthetic resume with invented names: an employer with three roles breaks across two pages,
// so a role and its employer line meet the page break.
const pageTopGroup = readJson('resume-pdf', 'page-top-group.json');

// A text item as readTextLayer returns it, from a baseline, a width and a size.
function item(str, x, baseline, width, { page = 1, size = 10, index = 0 } = {}) {
  return {
    index,
    page,
    str,
    x,
    baseline,
    width,
    size,
    box: { left: x, right: x + width, bottom: baseline - 0.25 * size, top: baseline + 0.95 * size }
  };
}
const indexed = (items) => items.map((entry, index) => ({ ...entry, index }));

async function engineerModel() {
  const { format } = await loadShipped();
  const engineer = resumesFrom(reads).find((entry) => entry.persona === 'Engineer').resume;
  return format.buildViewModel(engineer, PAGE_OPTIONS);
}

test('two text boxes that overlap are reported with both strings, the page and both rectangles', () => {
  const found = findCollisions(indexed([item('Verify', 54, 100, 60), item('RETIRED', 80, 104, 40)]));
  assert.equal(found.length, 1);
  assert.equal(found[0].page, 1);
  assert.equal(found[0].first.text, 'Verify');
  assert.equal(found[0].second.text, 'RETIRED');
  assert.deepEqual(Object.keys(found[0].first.rect), ['left', 'bottom', 'right', 'top']);
  assert.ok(found[0].overlap.width > 0 && found[0].overlap.height > 0);
});

test('boxes that only touch, or sit on different pages, do not collide', () => {
  const touching = item('Second', 114, 100, 30);
  assert.equal(findCollisions(indexed([item('First', 54, 100, 60), touching])).length, 0);
  const nearlyTouching = item('Second', 114 - TOLERANCE / 2, 100, 30);
  assert.equal(findCollisions(indexed([item('First', 54, 100, 60), nearlyTouching])).length, 0);
  assert.equal(findCollisions(indexed([item('A', 54, 100, 60), item('B', 54, 100, 60, { page: 2 })])).length, 0);
});

test('a planted overlap in a real PDF is found through the pdf.js text layer', async () => {
  const { jsPDF, documentPdf, layout, fonts } = await loadShipped();
  const doc = new jsPDF({ unit: 'pt', format: 'letter', compress: true });
  const family = documentPdf.createPdfLoader(null, layout).registerFonts(doc, fonts);
  doc.setFont(family, 'normal');
  doc.setFontSize(10);
  doc.text('Verify on Trailhead', 54, 100);
  doc.setFontSize(8);
  doc.text('RETIRED', 70, 104);
  const layer = await readTextLayer(new Uint8Array(doc.output('arraybuffer')));
  const found = findCollisions(layer.items);
  assert.equal(found.length, 1);
  assert.deepEqual([found[0].first.text, found[0].second.text], ['Verify on Trailhead', 'RETIRED']);
});

test('rows read top to bottom, then left to right', () => {
  const rows = readingRows(indexed([item('right', 300, 700, 20), item('lower', 54, 680, 20), item('left', 54, 700, 20)]));
  assert.deepEqual(rows.map((row) => row.text), ['left right', 'lower']);
});

test('the order check passes lines in order and names a line out of order or missing', () => {
  const items = indexed([item('EXPERIENCE', 54, 700, 60), item('First role', 54, 680, 60), item('Second role', 54, 660, 60)]);
  const lines = [
    { kind: 'heading', text: 'Experience' },
    { kind: 'text', text: 'First role' },
    { kind: 'text', text: 'Second role' }
  ];
  const good = checkOrder(lines, items);
  assert.equal(good.equal, true);
  assert.equal(good.located, 3);
  const swapped = checkOrder([lines[0], lines[2], lines[1]], items);
  assert.equal(swapped.equal, false);
  assert.deepEqual(swapped.outOfOrder.map((line) => line.text), ['First role']);
  const missing = checkOrder([...lines, { kind: 'text', text: 'Third role' }], items);
  assert.deepEqual(missing.missing.map((line) => line.text), ['Third role']);
});

test('the order check fails when the content stream runs in a different order from the page', () => {
  const items = [item('Lower', 54, 660, 40, { index: 0 }), item('Upper', 54, 700, 40, { index: 1 })];
  const result = checkOrder([{ kind: 'text', text: 'Upper' }, { kind: 'text', text: 'Lower' }], items);
  assert.equal(result.streamMatchesReading, false);
  assert.equal(result.equal, false);
});

test('the order check finds an experience entry by its title and a link line by its label', () => {
  const items = indexed([item('Architect, Example Co', 54, 700, 100), item('Verify on Trailhead', 54, 680, 90)]);
  const lines = [
    { kind: 'entry', text: 'Architect | Example Co | Jan 2020 - Present' },
    { kind: 'text', text: 'Verify on Trailhead: https://example.test/verify' }
  ];
  assert.equal(checkOrder(lines, items).equal, true);
});

test('the round trip is 100 when every drawn character comes back and names each miss otherwise', () => {
  const trace = [
    { text: '•', page: 1, y: 92 },
    { text: 'Planted highlight', page: 1, y: 92 },
    { text: 'Second row', page: 1, y: 112 }
  ];
  const good = checkRoundTrip(trace, indexed([item('• Planted highlight', 54, 700, 90), item('Second row', 54, 680, 50)]));
  assert.equal(good.percent, 100);
  assert.deepEqual(good.misses, []);
  const bad = checkRoundTrip(trace, indexed([item('• Planted h?ghlight', 54, 700, 90), item('Second row', 54, 680, 50)]));
  assert.ok(bad.percent < 100);
  assert.deepEqual(bad.misses, [{ page: 1, y: 92, expected: '• Planted highlight', got: '• Planted h?ghlight' }]);
});

test('the round trip reports a text layer row nobody drew', () => {
  const result = checkRoundTrip([], indexed([item('Stray', 54, 700, 30)]));
  assert.equal(result.misses.length, 1);
  assert.equal(result.misses[0].got, 'Stray');
});

test('the fields check recovers every role and certification from the fixture PDF and names a planted miss', async () => {
  const { format, layout } = await loadShipped();
  const model = await engineerModel();
  const layer = await readTextLayer((await renderModel(model)).bytes);
  const good = checkFields(model, layer.items, layout, format.employerLabel, layer.pages[0].width);
  assert.equal(good.recovered, good.total);
  assert.ok(good.total > 10);
  const planted = structuredClone(model);
  planted.header.careerObjective = 'Planted summary.';
  planted.employers[0].roles[0].title = 'Planted Title';
  planted.retiredCertifications[0].line = 'Planted Certification (2000)';
  const bad = checkFields(planted, layer.items, layout, format.employerLabel, layer.pages[0].width);
  assert.deepEqual(
    bad.misses.map((miss) => [miss.field, miss.expected]),
    [
      ['summary', 'Planted summary.'],
      ['role 1 title', 'Planted Title'],
      ['retired certification', 'Planted Certification (2000)']
    ]
  );
});

test('two builds give the same text layer, with the creation date fixed', async () => {
  const model = await engineerModel();
  const result = await checkModel(model, {});
  assert.equal(result.reproducible, true);
  assert.equal(result.sameBytes, true);
  const lib = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = lib.getDocument({ data: (await renderModel(model)).bytes, verbosity: 0 });
  const pdf = await task.promise;
  const { info } = await pdf.getMetadata();
  assert.equal(info.CreationDate, "D:20260101000000+00'00'");
  await task.destroy();
});

test('the PDF carries its title and language in the document properties', async () => {
  const { format } = await loadShipped();
  const model = await engineerModel();
  const title = format.pdfTitle(model, 'Salesforce Engineer');
  const lib = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = lib.getDocument({ data: (await renderModel(model, { title })).bytes, verbosity: 0 });
  const pdf = await task.promise;
  const { info } = await pdf.getMetadata();
  assert.equal(info.Title, `${model.header.name} resume, Salesforce Engineer`);
  assert.equal(info.Language, 'en');
  await task.destroy();
});

test('a page count over the budget fails, and each failed check is named', () => {
  const base = {
    collisions: [],
    order: { equal: true, missing: [], outOfOrder: [], streamMatchesReading: true },
    roundTrip: { percent: 100, misses: [] },
    fields: { misses: [] },
    reproducible: true,
    pages: 3,
    budget: 3
  };
  assert.deepEqual(failuresOf(base), []);
  assert.deepEqual(failuresOf({ ...base, budget: 2 }), ['pages']);
  assert.deepEqual(failuresOf({ ...base, budget: null }), []);
  assert.deepEqual(failuresOf({ ...base, reproducible: false }), ['reproducible']);
});

test('a listed problem is an expected failure and any other problem in the same check is not', () => {
  const listed = [{ variant: '*', check: 'order', problem: 'missing: Summary', reason: 'planted for the test' }];
  const result = {
    failures: ['order'],
    order: { missing: [{ text: 'Summary' }], outOfOrder: [], streamMatchesReading: true }
  };
  assert.deepEqual(classifyFailures('Engineer with retired', result, listed), {
    expectedFailures: ['order'],
    unexpectedFailures: []
  });
  const more = { ...result, order: { ...result.order, missing: [{ text: 'Summary' }, { text: 'Skills' }] } };
  assert.deepEqual(classifyFailures('Engineer with retired', more, listed).unexpectedFailures, ['order']);
  assert.deepEqual(classifyFailures('Engineer with retired', result, []).unexpectedFailures, ['order']);
});

test('the variants are each persona with and without retired certifications', () => {
  const resumes = resumesFrom(reads);
  assert.deepEqual(resumes.map((entry) => entry.persona), ['Architect', 'Consultant', 'Engineer']);
  const names = variantsOf(resumes).map((variant) => variant.name);
  assert.deepEqual(names, Object.keys(budgets).sort());
  resumes.forEach(({ resume }) => {
    assert.ok(resume.certifications.some((cert) => cert.isRetired === true), 'the fixture holds a retired certification');
    assert.ok(/^https?:\/\//.test(resume.credentialVerificationUrl), 'the fixture holds a verification link');
    assert.ok(withoutRetired(resume).certifications.every((cert) => cert.isRetired !== true));
  });
  const single = resumesFrom({ persona: 'Engineer', roles: [] });
  assert.deepEqual(single.map((entry) => entry.persona), ['Engineer']);
});

test('the export plan, the check and the Apex allowlist name the same three focuses', () => {
  assert.deepEqual([...PERSONAS], ['Engineer', 'Architect', 'Consultant']);
  assert.deepEqual([...PUBLIC_FOCUSES], [...PERSONAS]);
  const apex = readFileSync(path.join(here, '..', '..', 'packages', 'portfolio-site', 'main', 'default', 'classes', 'SiteExportCalls.cls'), 'utf8');
  const block = /PERSONAS = new Set<String>\{([^}]*)\}/.exec(apex)[1];
  assert.deepEqual([...block.matchAll(/'(\w+)'/g)].map((match) => match[1]), PERSONAS);
});

test('older getResume reads kept for the tailoring snapshot are left out of the PDF check', () => {
  const older = { ...reads, 'ResumeController.getResume|{"persona":"Developer"}': reads['ResumeController.getResume|{"persona":"Engineer"}'] };
  assert.deepEqual(resumesFrom(older).map((entry) => entry.persona), ['Architect', 'Consultant', 'Engineer']);
});

test('all six variants over the fixture data pass, with no known failure listed', async () => {
  assert.deepEqual(expected, []);
  const report = await runChecks(reads, { budgets, expected });
  assert.equal(report.variants.length, 6);
  report.variants.forEach((variant) => {
    assert.equal(variant.family, 'Inter', variant.name);
    assert.deepEqual(variant.collisions, [], variant.name);
    assert.equal(variant.roundTrip.percent, 100, variant.name);
    assert.equal(variant.fields.recovered, variant.fields.total, variant.name);
    assert.equal(variant.reproducible, true, variant.name);
    assert.ok(variant.pages <= variant.budget, variant.name);
    assert.deepEqual(variant.order.outOfOrder, [], variant.name);
    assert.deepEqual(variant.order.missing, [], variant.name);
    assert.equal(variant.order.equal, true, variant.name);
    assert.deepEqual(variant.failures, [], variant.name);
    // R27-D10: no page but the last ends more than MAX_GAP points above the bottom margin.
    variant.gaps.filter((gap) => !gap.last).forEach((gap) => assert.ok(gap.gap <= MAX_GAP, `${variant.name} page ${gap.page} gap ${gap.gap}`));
    assert.deepEqual(variant.pageTops.misses, [], variant.name);
  });
  assert.equal(report.ok, true);
  assert.equal(summaryRows(report).length, 6);
});

test('the command line takes any getResume payload and checks no page budget unless one is given', () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'resume-pdf-check-'));
  try {
    const payload = path.join(folder, 'resume.json');
    writeFileSync(payload, JSON.stringify(resumesFrom(reads).find((entry) => entry.persona === 'Architect').resume));
    const script = path.join(here, '..', 'build', 'resume-pdf-check.mjs');
    const run = (...extra) => spawnSync(process.execPath, [script, payload, ...extra], { encoding: 'utf8' });
    const open = run();
    assert.equal(open.status, 0, open.stderr);
    const report = JSON.parse(open.stdout);
    assert.deepEqual(report.variants.map((variant) => [variant.name, variant.budget]), [
      ['Architect with retired', null],
      ['Architect without retired', null]
    ]);
    const tightFile = path.join(folder, 'budget.json');
    writeFileSync(tightFile, JSON.stringify({ 'Architect with retired': 0 }));
    const tight = run('--budget', tightFile);
    assert.equal(tight.status, 1);
    assert.deepEqual(JSON.parse(tight.stdout).variants[0].unexpectedFailures, ['pages']);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('a date range reads as months, with Present open ended and Remote left off', () => {
  assert.deepEqual(monthRange('Jan 2017 - Jul 2017'), { start: 2017 * 12, end: 2017 * 12 + 6 });
  assert.deepEqual(monthRange('Dec 2017 - Present | Remote'), { start: 2017 * 12 + 11, end: Infinity });
  assert.equal(monthRange('2017 to 2021'), null);
});

// A role row: the title at the margin and the dates flush with the right margin.
const roleRow = (title, dates, baseline, page) => [
  item(title, 54, baseline, 80, { page }),
  item(dates, 458, baseline, 100, { page })
];
const employerRow = (name, baseline, page) => [item(name, 54, baseline, 80, { page })];

test('every role reads as a title row with its dates and the employer alone under it', async () => {
  const { layout } = await loadShipped();
  const items = indexed([
    item('EXPERIENCE', 54, 720, 60, { size: 9 }),
    ...roleRow('Lead Role', 'Jan 2021 - Present', 700, 1),
    ...employerRow('Same Employer', 688, 1),
    ...roleRow('Earlier Role', 'Jan 2015 - Dec 2020', 664, 1),
    ...employerRow('Same Employer', 652, 1)
  ]);
  const roles = parseFields(items, layout, 612).experience;
  assert.deepEqual(
    roles.map((role) => [role.heading, role.employer, role.dates]),
    [
      ['Lead Role', 'Same Employer', 'Jan 2021 - Present'],
      ['Earlier Role', 'Same Employer', 'Jan 2015 - Dec 2020']
    ]
  );
});

test('a title that wraps keeps its second row and the last row under it is the employer', async () => {
  const { layout } = await loadShipped();
  const items = indexed([
    item('EXPERIENCE', 54, 720, 60, { size: 9 }),
    ...roleRow('A very long role title that', 'Jan 2021 - Present', 700, 1),
    ...employerRow('wraps onto a second row', 688, 1),
    ...employerRow('Some Employer', 676, 1)
  ]);
  const [role] = parseFields(items, layout, 612).experience;
  assert.deepEqual(role.titleRows, ['A very long role title that', 'wraps onto a second row']);
  assert.equal(role.employer, 'Some Employer');
});

test('a role at the top of a page reads the same as one in the middle', async () => {
  const { layout } = await loadShipped();
  const items = indexed([
    item('EXPERIENCE', 54, 720, 60, { size: 9 }),
    ...roleRow('Old Role', 'Jan 2010 - Dec 2020', 700, 1),
    ...employerRow('Old Employer', 688, 1),
    ...roleRow('Next Role', 'Dec 2015 - Jun 2018', 738, 2),
    ...employerRow('Old Employer', 726, 2)
  ]);
  const roles = parseFields(items, layout, 612).experience;
  assert.deepEqual(
    roles.map((role) => [role.heading, role.employer]),
    [
      ['Old Role', 'Old Employer'],
      ['Next Role', 'Old Employer']
    ]
  );
});

test('roles that run across a page break are read back field by field', async () => {
  const report = await runChecks(pageTopGroup, {});
  assert.deepEqual(report.variants.map((variant) => variant.name), ['Engineer with retired', 'Engineer without retired']);
  report.variants.forEach((variant) => {
    assert.equal(variant.pages, 2, variant.name);
    assert.deepEqual(variant.fields.misses, [], variant.name);
    assert.deepEqual(variant.failures, [], variant.name);
  });
  const { format, layout } = await loadShipped();
  const model = format.buildViewModel(pageTopGroup, PAGE_OPTIONS);
  const layer = await readTextLayer((await renderModel(model)).bytes);
  const rows = readingRows(layer.items);
  assert.ok(rows.some((row) => row.page === 2 && row.text.startsWith('Evening Tutor')) || rows.some((row) => row.page === 2), 'the roles reach page 2');
  const parsed = parseFields(layer.items, layout, layer.pages[0].width).experience;
  assert.deepEqual(
    parsed.slice(1).map((role) => [role.heading, role.employer]),
    [
      // The employer is named once over the group, so only the part time role, whose label
      // differs, keeps an employer line of its own.
      ['Support Analyst', null],
      ['Evening Tutor', 'Sample Training Institute (part time)'],
      ['Project Helper', null]
    ]
  );
  assert.ok(
    parseFields(layer.items, layout, layer.pages[0].width).headings.includes('Sample Training Institute')
  );
});

test('a page that ends more than 100 points above the bottom margin fails, and the last page never does', () => {
  // Boxes in PDF coordinates, bottom up: the margin line is 54, so a box bottom of 200 leaves 146.
  const box = (bottom) => ({ left: 54, right: 100, bottom, top: bottom + 10 });
  const items = [
    { page: 1, box: box(200) },
    { page: 2, box: box(60) },
    { page: 3, box: box(400) }
  ];
  const pages = [1, 2, 3].map((number) => ({ number, height: 792 }));
  const gaps = pageGaps(items, pages, 54);
  assert.deepEqual(gaps.map((gap) => [gap.gap, gap.over]), [[146, true], [6, false], [346, false]]);
  assert.equal(failuresOf({ ...okResult(), gaps }).includes('gaps'), true);
  assert.equal(failuresOf({ ...okResult(), gaps: gaps.slice(1) }).includes('gaps'), false);
});

function okResult() {
  return {
    collisions: [],
    order: { equal: true, missing: [], outOfOrder: [], streamMatchesReading: true },
    roundTrip: { percent: 100, misses: [] },
    fields: { misses: [] },
    reproducible: true,
    pages: 2,
    budget: 2
  };
}

test('every page after the first must open on a role heading, a section heading or a continued section heading', async () => {
  const { layout } = await loadShipped();
  const section = (text, page) => ({ ...item(text, 54, 740, 120, { page, size: 9 }) });
  const role = (page) => [item('Lead Role', 54, 740, 60, { page }), item('Jan 2021 - Present', 458, 740, 100, { page })];
  const good = indexed([item('x', 54, 700, 10), section('EXPERIENCE (continued)', 2), ...role(3), section('SKILLS', 4)]);
  const found = checkPageTops(good, layout, 612);
  assert.deepEqual(found.tops.map((top) => top.kind), ['continued section', 'role', 'section']);
  assert.deepEqual(found.misses, []);
  const bad = indexed([item('x', 54, 700, 10), item('A bullet that carries on', 69, 740, 200, { page: 2 })]);
  assert.deepEqual(checkPageTops(bad, layout, 612).misses.map((top) => top.page), [2]);
  assert.deepEqual(failuresOf({ ...okResult(), pageTops: checkPageTops(bad, layout, 612) }), ['pageTops']);
});

test('a long section carries over with its heading and "(continued)", and a role keeps its first bullet', async () => {
  const { format, layout } = await loadShipped();
  const model = format.buildViewModel(pageTopGroup, PAGE_OPTIONS);
  const layer = await readTextLayer((await renderModel(model)).bytes);
  const tops = checkPageTops(layer.items, layout, layer.pages[0].width).tops;
  assert.deepEqual(tops.map((top) => [top.page, top.kind, top.text]), [[2, 'continued section', 'EXPERIENCE (continued)']]);
  const rows = readingRows(layer.items);
  const lastOfPageOne = rows.filter((row) => row.page === 1).pop();
  assert.ok(/Planted highlight|first page|two pages/.test(lastOfPageOne.text), 'page one ends inside the long role');
});

test('the check names a current role with no highlight and leaves it printed', async () => {
  const { format } = await loadShipped();
  const resume = { ...pageTopGroup, roles: [{ ...pageTopGroup.roles[0], highlights: [] }, ...pageTopGroup.roles.slice(1)] };
  const model = format.buildViewModel(resume, PAGE_OPTIONS);
  const result = await checkModel(model, {});
  assert.deepEqual(result.bareCurrentRoles, ['Lead Developer, Example Labs']);
  assert.deepEqual(result.failures, []);
});

// R27-19: the PDFs the check builds are tagged, and tagging changes no text or position.
test('the check builds tagged PDFs, and the text layer is the same as an untagged build', async () => {
  const model = await engineerModel();
  const tagged = await renderModel(model);
  const plain = await renderModel(model, { tagged: false });
  const source = (bytes) => Buffer.from(bytes).toString('latin1');
  assert.match(source(tagged.bytes), /\/StructTreeRoot/);
  assert.match(source(tagged.bytes), /\/MarkInfo <<\/Marked true>>/);
  assert.match(source(tagged.bytes), /\/Type \/StructElem \/S \/H1/);
  assert.match(source(tagged.bytes), /<pdfuaid:part>1<\/pdfuaid:part>/);
  assert.doesNotMatch(source(plain.bytes), /\/StructTreeRoot/);
  // Tagging puts every drawn piece in its own marked content, so pdf.js no longer merges a label
  // and its text into one item. The rows a reader sees, their text and positions, are the same.
  const rowsOf = async (bytes) =>
    readingRows((await readTextLayer(bytes)).items).map((row) => [
      row.page,
      row.baseline,
      row.items[0].x,
      row.items.map((entry) => entry.str).join('').replace(/\s+/g, '')
    ]);
  assert.deepEqual(await rowsOf(tagged.bytes), await rowsOf(plain.bytes));
});

// The character limits stand in for a width, so they are checked with the real font: a full line
// of real skill names stays on one line, and so does a project bullet of the 95 characters the
// field's help text names.
test('a full skill line and a project bullet of 95 characters each stay on one line', async () => {
  const { format, layout } = await loadShipped();
  const [{ resume }] = resumesFrom(reads);
  const names = ['Process Improvement', 'Technical Documentation', 'Web Accessibility (WCAG)', 'Microsoft Project', 'Business Requirements', 'Salesforce Code Analyzer', 'Scratch Orgs'];
  const skillGroups = names.map((_, turn) => ({
    category: 'Process Automation',
    skills: [...names.slice(turn), ...names.slice(0, turn)]
  }));
  const highlights = [
    'Designed and built a release tool in Go that acts as the CI/CD layer for Salesforce delivery...',
    'Signs a permit for each change, deploys only under it and checks production against the plans..'
  ];
  highlights.forEach((text) => assert.equal(text.length, 95));
  const model = format.buildViewModel({ ...resume, skillGroups, projects: [{ name: 'Employer Hub', highlights, url: 'https://example.com/hub' }] }, PAGE_OPTIONS);
  assert.ok(model.skillGroups.some((group) => (group.labelText + group.skillsText).length > layout.skills.lineChars - 12));
  const { trace } = await renderModel(model);
  assert.equal(trace.filter((piece) => piece.kind === 'skill').length, names.length);
  assert.equal(trace.filter((piece) => piece.section === 'Selected projects' && piece.kind === 'bullet').length, 2);
});

// The header keeps its links on one line inside the margins, also with a phone number of the
// longest length on the copy, and a machine reads the address and the number back.
test('the email and a phone number of any allowed length stay on the one line of header links', async () => {
  const { format, layout } = await loadShipped();
  const [{ resume }] = resumesFrom(reads);
  for (const phone of ['', '(555) 014-2424', '+1 (555) 014-2424-00'.slice(0, format.PHONE_MAX)]) {
    const model = format.buildViewModel(
      { ...resume, header: { ...resume.header, trailheadUrl: 'https://example.com/t' } },
      { ...PAGE_OPTIONS, phone }
    );
    const result = await checkModel(model, {});
    assert.deepEqual(result.order.missing, []);
    const { items } = await readTextLayer((await renderModel(model)).bytes);
    const labels = model.header.links.map((link) => link.label);
    assert.equal(labels.includes('Contact'), phone === '');
    const row = readingRows(items).find((entry) => entry.text.includes('ryan@ryanbumstead.com'));
    labels.forEach((label) => assert.ok(row.text.includes(label), label));
    assert.ok(row.items[0].box.left >= layout.page.margin, 'left margin');
    assert.ok(row.items[row.items.length - 1].box.right <= 612 - layout.page.margin, 'right margin');
  }
});

// R27-24 and R27-D12: a resume as long as the live Architect read, with every skill category
// full, is two pages when each category keeps to one line and three when every skill prints.
test('an Architect with seven roles and ten full skill categories fits on two pages', async () => {
  const { format } = await loadShipped();
  const base = resumesFrom(reads).find((entry) => entry.persona === 'Architect').resume;
  const categories = ['Core Platform', 'Strategy', 'Process Automation', 'Frontend', 'Backend', 'Integration', 'Cloud', 'Data', 'AI', 'DevOps'];
  const skillGroups = categories.map((category, index) => ({
    category,
    skills: Array.from({ length: index % 3 === 0 ? 13 : 5 }, (_, count) => `${category.split(' ')[0]} skill number ${count + 1}`)
  }));
  // Seven full time roles that ended late enough to print, so the length is the roles' own.
  const roles = base.roles
    .filter((role) => (role.highlights || []).length > 0)
    .slice(0, 7)
    .map((role) => ({ ...role, isPartTime: false, endDate: role.endDate ? '2021-06-18' : role.endDate }));
  const resume = { ...base, roles, projects: [], skillGroups };
  const model = format.buildViewModel(resume, PAGE_OPTIONS);
  assert.equal(model.skillGroups.length, 10);
  const rendered = await renderModel(model);
  assert.equal(rendered.pages, 2);
  // No category runs onto a second line.
  assert.equal(rendered.trace.filter((piece) => piece.kind === 'skill').length, 10);
  // The same resume with every skill printed, as before the cap.
  const everything = {
    ...model,
    skillGroups: skillGroups.map((group, index) => ({
      key: `skills-${index}`,
      category: group.category,
      labelText: `${group.category}: `,
      skillsText: group.skills.join(', '),
      count: group.skills.length
    }))
  };
  assert.equal((await renderModel(everything)).pages, 3);
});

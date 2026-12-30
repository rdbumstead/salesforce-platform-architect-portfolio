import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { recordCall, resetBudget } from '../functions/_lib/budget.js';
import { resetTokenCache } from '../functions/_lib/salesforce.js';
import { MESSAGES } from '../functions/_lib/http.js';
import { createHandler, loadSnapshot } from '../functions/api/cover-letter.js';
import { carriedCategories, edgeTemplateLetter, FAILURES, LOCAL_PROVIDER, LOG_ROUTE, REASONS } from '../functions/_lib/tailor/edge-letter.js';
import { buildRuleSelection, viewForMode } from '../functions/_lib/tailor/select.js';
import { buildFakeSelection } from '../tailor-eval/lib/fake.mjs';
import { viewForMode as harnessView } from '../tailor-eval/lib/pipeline.mjs';

const PROD = 'https://ryanbumstead.com';
const ENV = {
  SF_INSTANCE_URL: 'https://example.my.salesforce.com',
  SF_CLIENT_ID: 'client-id-value',
  SF_CLIENT_SECRET: 'client-secret-value',
  IP_HASH_SALT: 'salt',
  TURNSTILE_SECRET: 'turnstile-secret',
  SITE_DENYLIST: 'zzinventedclient'
};
const REFUSED = [{ message: 'TotalRequests Limit exceeded.', errorCode: 'REQUEST_LIMIT_EXCEEDED' }];
const readJson = (relative) => JSON.parse(fs.readFileSync(new URL(relative, import.meta.url), 'utf8'));
const FIXTURE = readJson('../fixtures/resume-snapshot.json');
const SAMPLE = readJson('../fixtures/recorded/cover-letter.json');
const POSTING = readJson('../tailor-eval/postings/posting-1-engineer.json');
const FIELDS = { companyName: POSTING.company, jobTitle: POSTING.title, jobDescription: POSTING.text };

// Planted items a visitor may never read. Each is tagged with every category and has the top
// priority, so the selection would take it first if the view let it through.
const ALL_TAGS = [...new Set(FIXTURE.items.flatMap((item) => item.tags))];
const currentRoleId = FIXTURE.roles.find((role) => role.current && role.employer === FIXTURE.owner.currentEmployer).id;
const PLANTED = [
  { id: 'planted-unverified-bullet', type: 'bullet', roleId: currentRoleId, text: 'Zebrafinch unverified bullet text that must never reach a visitor.', tags: ALL_TAGS, priority: 0, verified: false, visibility: 'public' },
  { id: 'planted-unverified-project', type: 'project', text: 'Quokkaline unverified project', value: 'Quokkaline value text that must never reach a visitor.', solution: 'Quokkaline solution text.', tags: ALL_TAGS, priority: 0, verified: false, visibility: 'public' },
  { id: 'planted-private-skill', type: 'skill', text: 'Marmotcraft', tags: ALL_TAGS, priority: 0, verified: true, visibility: 'private' }
];
const SNAPSHOT = { ...FIXTURE, items: [...FIXTURE.items, ...PLANTED] };
const NEVER = ['Zebrafinch', 'Quokkaline', 'Marmotcraft', ...FIXTURE.items.filter((item) => item.verified !== true).map((item) => item.text)];

function fakeOrg(answer) {
  const original = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url) => {
    const address = String(url);
    if (address.endsWith('/services/oauth2/token')) return Response.json({ access_token: 'tok', instance_url: ENV.SF_INSTANCE_URL });
    if (address.includes('/turnstile/')) return Response.json({ success: true });
    seen.push(address);
    return answer(address);
  };
  return { seen, restore: () => (globalThis.fetch = original) };
}

function post(body) {
  return new Request(`${PROD}/api/cover-letter`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.9' },
    body: JSON.stringify({ ...body, turnstileToken: 'tok' })
  });
}

function fresh() {
  resetBudget();
  resetTokenCache();
}

async function refusedLetter({ load = async () => SNAPSHOT, env = ENV } = {}) {
  fresh();
  const org = fakeOrg(() => Response.json(REFUSED, { status: 403 }));
  try {
    const response = await createHandler({ load })({ request: post(FIELDS), env });
    return { response, body: await response.json(), seen: org.seen };
  } finally {
    org.restore();
  }
}

test('the harness and the edge use one selection and one view filter', () => {
  assert.equal(buildFakeSelection, buildRuleSelection);
  assert.equal(harnessView, viewForMode);
  const view = viewForMode(SNAPSHOT, 'visitor');
  assert.ok(view.items.every((item) => item.visibility === 'public' && item.verified === true));
  const once = buildRuleSelection({ posting: { title: POSTING.title, text: POSTING.text }, snapshot: view, categories: [{ id: ALL_TAGS[0], label: 'x', keywords: ['salesforce'] }] });
  const twice = buildRuleSelection({ posting: { title: POSTING.title, text: POSTING.text }, snapshot: view, categories: [{ id: ALL_TAGS[0], label: 'x', keywords: ['salesforce'] }] });
  assert.deepEqual(once, twice, 'the same posting and snapshot give the same selection');
});

test('the planted items would be picked first if the view let them through', () => {
  const categories = readJson('../tailor-eval/categories.json').categories;
  const owner = buildRuleSelection({ posting: { title: POSTING.title, text: POSTING.text }, snapshot: viewForMode(SNAPSHOT, 'owner'), categories });
  assert.ok(owner.project_ids.includes('planted-unverified-project'), 'the test plants an item the rules would choose');
});

test('a limit refusal answers with the template letter built from verified items only', async () => {
  const { response, body, seen } = await refusedLetter();
  assert.equal(response.status, 200);
  assert.equal(seen.length, 1, 'the org was asked once and refused');
  const letter = body.result;
  assert.equal(letter.provider, LOCAL_PROVIDER);
  assert.ok(letter.content.includes(POSTING.company));
  assert.equal(letter.content.split(/\n\s*\n/).length >= 5, true);
  for (const text of NEVER) assert.ok(!letter.content.includes(text), `"${text}" must never reach a visitor`);
  assert.equal(letter.attempts[0].provider, 'Salesforce');
  assert.equal(letter.attempts[0].outcome, 'failed');
  assert.match(letter.attempts[0].detail, new RegExp(`^${REASONS.refused}`));
  assert.equal(letter.attempts[1].provider, LOCAL_PROVIDER);
  assert.equal(letter.attempts[1].outcome, 'served');
  assert.match(letter.attempts[1].detail, /template letter/);
  assert.equal(response.headers.get('X-Request-Id'), letter.requestId);
});

test('the letter has the response shape the cover letter component reads', async () => {
  const { body } = await refusedLetter();
  const letter = body.result;
  assert.deepEqual(Object.keys(letter).sort(), Object.keys(SAMPLE).sort(), 'the same fields as the recorded sample');
  // coverLetterGenerator reads content, provider, model, fallbackOccurred, latencyMs, generationMs,
  // promptShown and each attempt's provider, outcome, ms and detail. "Local" is its LOCAL_PROVIDER.
  assert.equal(typeof letter.content, 'string');
  assert.equal(letter.model, null);
  assert.equal(letter.fallbackOccurred, true);
  assert.equal(typeof letter.latencyMs, 'number');
  assert.equal(typeof letter.generationMs, 'number');
  assert.equal(typeof letter.promptShown, 'string');
  for (const attempt of letter.attempts) assert.deepEqual(Object.keys(attempt).sort(), ['detail', 'ms', 'outcome', 'provider']);
});

test('a pause or the ceiling also answers with the template letter, and names its own reason', async () => {
  fresh();
  recordCall(ENV, { limited: true });
  const org = fakeOrg(() => assert.fail('the paused function must not call the org'));
  try {
    const response = await createHandler({ load: async () => SNAPSHOT })({ request: post(FIELDS), env: ENV });
    const { result } = await response.json();
    assert.equal(result.provider, LOCAL_PROVIDER);
    assert.equal(org.seen.length, 0);
  } finally {
    org.restore();
  }
  const ceiling = edgeTemplateLetter({ fields: FIELDS, snapshot: SNAPSHOT, env: ENV, reason: 'ceiling' });
  assert.match(ceiling.attempts[0].detail, new RegExp(`^${REASONS.ceiling}`));
});

test('the same posting gives the same letter', () => {
  const one = edgeTemplateLetter({ fields: FIELDS, snapshot: SNAPSHOT, env: ENV });
  const two = edgeTemplateLetter({ fields: FIELDS, snapshot: SNAPSHOT, env: ENV });
  assert.equal(one.content, two.content);
});

test('a category no record carries never takes a place from one with evidence', () => {
  const ask = (jobDescription) => edgeTemplateLetter({ fields: { companyName: 'Example Works', jobTitle: 'Salesforce Architect', jobDescription }, snapshot: SNAPSHOT, env: ENV, reason: 'refused', requestId: 'r1' });
  const plain = 'Design integration with REST APIs. Lightning Web Components on the front end. Governance.';
  const extra = 'Data 360, Data Cloud, identity resolution, calculated insight and data graph.';
  assert.ok(ask(plain), 'the plain posting gives a letter');
  assert.equal(ask(`${plain} ${extra}`).content, ask(plain).content);
});

test('a category joins once a public, verified record is tagged with it', () => {
  const ids = (snapshot) => carriedCategories(viewForMode(snapshot, 'visitor')).map((category) => category.id);
  assert.ok(!ids(SNAPSHOT).includes('data-360'));
  const tagged = (more) => ({ ...SNAPSHOT, items: [...SNAPSHOT.items, { id: 'tagged-skill', type: 'skill', text: 'Example skill', tags: ['data-360'], priority: 1, verified: true, visibility: 'public', ...more }] });
  assert.ok(ids(tagged({})).includes('data-360'));
  assert.ok(!ids(tagged({ verified: false })).includes('data-360'), 'an unverified record does not count');
});

test('a project that fits the posting comes before one with a higher priority', () => {
  const project = (id, text, tags, priority) => ({ id, type: 'project', text, tags, priority, verified: true, visibility: 'public', value: 'Example value.' });
  const items = [
    project('generic', 'Sample letter writer', ['integration'], 1),
    project('release-tool', 'Release tool', ['ci-cd', 'governance'], 2),
    project('literacy', 'Literacy program for a nonprofit', ['admin'], 3)
  ];
  const categories = readJson('../tailor-eval/categories.json').categories;
  const pick = (title, text) => buildRuleSelection({ posting: { title, text }, snapshot: { ...FIXTURE, items: [...FIXTURE.items.filter((item) => item.type !== 'project'), ...items] }, categories }).project_ids;
  assert.deepEqual(pick('DevOps Lead', 'Own the CI/CD pipeline, every deployment and the release governance. Some integration work.'), ['release-tool', 'generic']);
  assert.deepEqual(pick('Systems Lead', 'A nonprofit that runs an adult literacy program.'), ['literacy'], 'a project with no fit is left out');
});

test('a project about what the job needs comes before one that touches many things', () => {
  const project = (id, text, tags, priority) => ({ id, type: 'project', text, tags, priority, verified: true, visibility: 'public', value: 'Example value.' });
  const items = [
    project('broad', 'Work Experience API', ['integration', 'governance', 'security', 'backend'], 1),
    project('focused', 'Release tool', ['ci-cd', 'governance'], 2)
  ];
  const categories = readJson('../tailor-eval/categories.json').categories;
  const posting = { title: 'DevOps Engineer', text: 'Own DevOps, the release pipeline and governance standards. Experience with API integration and security.' };
  const pick = buildRuleSelection({ posting, snapshot: { ...FIXTURE, items: [...FIXTURE.items.filter((item) => item.type !== 'project'), ...items] }, categories });
  assert.deepEqual(pick.project_ids, ['focused', 'broad']);
});

test('a letter gets only the bullets of my current job that fit the posting', () => {
  const role = FIXTURE.roles.find((entry) => entry.current && entry.employer === FIXTURE.owner.currentEmployer);
  const bullet = (id, tags) => ({ id, type: 'bullet', roleId: role.id, text: `Example ${id}`, tags, priority: 1, verified: true, visibility: 'public' });
  const snapshot = { ...FIXTURE, items: [...FIXTURE.items.filter((item) => item.type !== 'bullet'), bullet('release', ['ci-cd', 'higher-ed']), bullet('forms', ['integration', 'omnistudio']), bullet('campus', ['higher-ed']), bullet('other', ['backend'])] };
  const categories = readJson('../tailor-eval/categories.json').categories;
  const pick = (text, closeOnly) => {
    const selection = buildRuleSelection({ posting: { title: 'Lead', text }, snapshot, categories, closeOnly });
    return selection.roles.find((entry) => entry.role_id === role.id).bullet_ids;
  };
  const devops = 'Own the CI/CD pipeline and every release. Some integration work.';
  assert.deepEqual(pick(devops, true), ['release'], 'a product the posting never names is not for that job');
  assert.deepEqual(pick(`${devops} OmniStudio is a plus.`, true), ['release', 'forms']);
  assert.equal(pick('Data load and ETL.', true).length, 1, 'my current job is never left with nothing');
  assert.equal(pick(devops, false).length, 4, 'a resume still gets its four bullets');
});

test('a missing snapshot falls back to the recorded sample', async () => {
  const { response, body } = await refusedLetter({ load: async () => null });
  assert.equal(response.status, 503);
  assert.deepEqual(body, { error: 'UNAVAILABLE', message: MESSAGES.NO_LETTER, fallback: 'recorded' });
});

test('a letter that fails a check falls back to the recorded sample', async () => {
  // With no SITE_DENYLIST the blocklist check fails, so the letter is never served.
  const { body } = await refusedLetter({ env: { ...ENV, SITE_DENYLIST: '' } });
  assert.equal(body.fallback, 'recorded');
  assert.equal(body.message, MESSAGES.BUSY, 'the org refused for its daily cap, so that is the reason given');
  // A snapshot with no verified evidence writes a letter too short to pass.
  const thin = { ...FIXTURE, items: FIXTURE.items.filter((item) => item.verified !== true) };
  assert.equal(edgeTemplateLetter({ fields: FIELDS, snapshot: thin, env: ENV }), null);
  assert.equal(edgeTemplateLetter({ fields: FIELDS, snapshot: { items: 'no' }, env: ENV }), null);
});

test('a posting naming a blocklisted term in the company never gets a letter', () => {
  const blocked = edgeTemplateLetter({ fields: { ...FIELDS, companyName: 'Zzinventedclient Corp' }, snapshot: SNAPSHOT, env: ENV });
  assert.equal(blocked, null);
});

test('the real snapshot loader answers null or a snapshot, never throws', async () => {
  const snapshot = await loadSnapshot();
  assert.ok(snapshot === null || Array.isArray(snapshot.items));
});

const EN_DASH = String.fromCharCode(0x2013);
const EM_DASH = String.fromCharCode(0x2014);

for (const [name, dash] of [['en dash', EN_DASH], ['em dash', EM_DASH]]) {
  test(`a ${name} in the job title still gives a letter with no dash in it`, () => {
    for (const title of [`Salesforce Architect ${dash} Platform`, `Salesforce Architect${dash}Platform`]) {
      const letter = edgeTemplateLetter({ fields: { ...FIELDS, companyName: 'Example Co', jobTitle: title }, snapshot: SNAPSHOT, env: ENV });
      assert.ok(letter, `a letter for "${title}"`);
      assert.ok(!/[–—]/.test(letter.content), 'no en dash or em dash in the letter');
      assert.ok(letter.content.includes('Salesforce Architect, Platform'), 'the title reads with a comma');
    }
  });

  test(`a ${name} in the company name still gives a letter with no dash in it`, () => {
    const letter = edgeTemplateLetter({ fields: { ...FIELDS, companyName: `Example ${dash} Co`, jobTitle: 'Salesforce Architect' }, snapshot: SNAPSHOT, env: ENV });
    assert.ok(letter, 'a letter for a company with a dash');
    assert.ok(!/[–—]/.test(letter.content), 'no en dash or em dash in the letter');
    assert.ok(letter.content.includes('Example, Co'), 'the company reads with a comma');
  });
}

/** Runs fn with console.error captured, and gives back what fn returned and each line parsed. */
async function captured(fn) {
  const original = console.error;
  const lines = [];
  console.error = (text) => lines.push(JSON.parse(text));
  try {
    return { value: await fn(), lines };
  } finally {
    console.error = original;
  }
}

const REQUEST_ID = 'req-0123456789abcdef';
const SECRETS_OF_THE_POST = [POSTING.company, POSTING.title, FIXTURE.owner.name, FIXTURE.owner.currentEmployer];

/** Every key a failure line may carry, and no text from the posting or the snapshot. */
function assertPlainLine(line) {
  for (const key of Object.keys(line)) assert.ok(['route', 'error', 'status', 'requestId'].includes(key), `unexpected key ${key}`);
  const text = JSON.stringify(line);
  for (const secret of SECRETS_OF_THE_POST) assert.ok(!text.includes(secret), `the line must not carry "${secret}"`);
}

const NULL_PATHS = [
  ['no snapshot', { snapshot: null }, FAILURES.noSnapshot],
  ['a snapshot with no item list', { snapshot: { items: 'no' } }, FAILURES.noSnapshot],
  ['a snapshot the visitor view cannot read', { snapshot: { ...FIXTURE, items: [null] } }, FAILURES.view],
  ['a letter that fails the letter check', { env: { ...ENV, SITE_DENYLIST: '' } }, FAILURES.check],
  ['a posting naming a blocklisted term', { fields: { ...FIELDS, companyName: 'Zzinventedclient Corp' } }, FAILURES.check],
  [
    'a letter that fails grounding',
    { checks: { validateLetter: () => ({ ok: true }), checkGrounding: () => ({ ok: false }) } },
    FAILURES.grounding
  ]
];

for (const [name, input, code] of NULL_PATHS) {
  test(`${name} still returns null and logs one ${code} line`, async () => {
    const { value, lines } = await captured(() =>
      edgeTemplateLetter({ fields: FIELDS, snapshot: SNAPSHOT, env: ENV, requestId: REQUEST_ID, ...input })
    );
    assert.equal(value, null);
    assert.deepEqual(lines, [{ route: LOG_ROUTE, error: code, status: 503, requestId: REQUEST_ID }]);
    assertPlainLine(lines[0]);
  });
}

test('a letter that is served logs nothing', async () => {
  const { value, lines } = await captured(() => edgeTemplateLetter({ fields: FIELDS, snapshot: SNAPSHOT, env: ENV, requestId: REQUEST_ID }));
  assert.equal(value.provider, LOCAL_PROVIDER);
  assert.deepEqual(lines, []);
});

test('a request id that does not look like an id is left out of the line', async () => {
  const { lines } = await captured(() => edgeTemplateLetter({ fields: FIELDS, snapshot: null, requestId: 'not an id <script>' }));
  assert.deepEqual(lines, [{ route: LOG_ROUTE, error: FAILURES.noSnapshot, status: 503 }]);
});

test('with no snapshot the org is not asked, one line says why, and the answer is as before', async () => {
  fresh();
  const org = fakeOrg(() => Response.json(REFUSED, { status: 403 }));
  try {
    const request = post(FIELDS);
    request.headers.set('X-Request-Id', REQUEST_ID);
    const { value: response, lines } = await captured(() => createHandler({ load: async () => null })({ request, env: ENV }));
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: 'UNAVAILABLE', message: MESSAGES.NO_LETTER, fallback: 'recorded' });
    assert.equal(org.seen.length, 0, 'no model call is spent on a letter that cannot be checked');
    assert.deepEqual(lines, [
      { route: 'cover-letter', error: FAILURES.noSnapshot, status: 503, requestId: REQUEST_ID }
    ]);
    for (const line of lines) assertPlainLine(line);
  } finally {
    org.restore();
  }
});

test('the stopped path that serves a letter adds no failure line of its own', async () => {
  fresh();
  const org = fakeOrg(() => Response.json(REFUSED, { status: 403 }));
  try {
    const { value: response, lines } = await captured(() => createHandler({ load: async () => SNAPSHOT })({ request: post(FIELDS), env: ENV }));
    assert.equal(response.status, 200);
    assert.ok(!lines.some((line) => String(line.error).startsWith('EDGE_LETTER_')));
  } finally {
    org.restore();
  }
});

const THROWING_CHECKS = {
  validateLetter: () => {
    throw new Error(`a step broke on ${POSTING.company} for ${FIXTURE.owner.name}`);
  },
  checkGrounding: () => ({ ok: true })
};

test('a letter step that throws returns null and logs exactly one EDGE_LETTER_FAILED line, with nothing from the error', async () => {
  const { value, lines } = await captured(() =>
    edgeTemplateLetter({ fields: FIELDS, snapshot: SNAPSHOT, env: ENV, requestId: REQUEST_ID, checks: THROWING_CHECKS })
  );
  assert.equal(value, null);
  assert.deepEqual(lines, [{ route: LOG_ROUTE, error: FAILURES.failed, status: 503, requestId: REQUEST_ID }]);
  assertPlainLine(lines[0]);
  assert.ok(!JSON.stringify(lines[0]).includes('a step broke'), 'the error message stays out of the line');
});

test('a snapshot whose roles are not a list makes the template throw, and that is caught and logged the same way', async () => {
  const { value, lines } = await captured(() =>
    edgeTemplateLetter({ fields: FIELDS, snapshot: { ...SNAPSHOT, roles: 'not a list' }, env: ENV, requestId: REQUEST_ID })
  );
  assert.equal(value, null);
  assert.deepEqual(lines, [{ route: LOG_ROUTE, error: FAILURES.failed, status: 503, requestId: REQUEST_ID }]);
});

test('a letter step that throws still answers 503 with the recorded fallback', async () => {
  fresh();
  const org = fakeOrg(() => Response.json(REFUSED, { status: 403 }));
  try {
    const request = post(FIELDS);
    request.headers.set('X-Request-Id', REQUEST_ID);
    const { value: response, lines } = await captured(() =>
      createHandler({ load: async () => ({ ...SNAPSHOT, roles: 'not a list' }) })({ request, env: ENV })
    );
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: 'UNAVAILABLE', message: MESSAGES.NO_LETTER, fallback: 'recorded' });
    assert.deepEqual(lines.slice(-2), [
      { route: 'cover-letter', error: 'CHECKED_LETTER_FAILED', status: 503, requestId: REQUEST_ID },
      { route: 'cover-letter', error: FAILURES.failed, status: 503, requestId: REQUEST_ID }
    ]);
    for (const line of lines) assertPlainLine(line);
  } finally {
    org.restore();
  }
});

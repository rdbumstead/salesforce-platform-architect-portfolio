import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CHECKED_FAILURES, STEP_CHECK, STEP_DRAFT, writeCheckedLetter } from '../functions/_lib/tailor/checked-letter.js';
import { letterFailure, letterInputs, postingFrom } from '../functions/_lib/tailor/edge-letter.js';
import { viewForMode } from '../functions/_lib/tailor/select.js';
import { letterRecords } from '../functions/_lib/tailor/sourced-letter.js';

const readJson = (relative) => JSON.parse(fs.readFileSync(new URL(relative, import.meta.url), 'utf8'));
const FIXTURE = readJson('../fixtures/resume-snapshot.json');
const POSTING = readJson('../tailor-eval/postings/posting-1-engineer.json');
const ENV = { SITE_DENYLIST: 'zzinventedclient' };

const posting = postingFrom({ companyName: POSTING.company, jobTitle: POSTING.title, jobDescription: POSTING.text });
const view = viewForMode(FIXTURE, 'visitor');
const { selection, evidenceTexts } = letterInputs(posting, view);
const records = letterRecords(selection, view, evidenceTexts);
const bullet = records.find((record) => record.kind === 'bullet');

/** A sentence made only of the bullet's own words, so the code has nothing to refuse. */
const HELD = `As ${bullet.role.title} at ${bullet.role.employer}: ${bullet.quotes[0].replace(/[.]?$/, '.')}`;
const INVENTED = 'I increased revenue by 45 percent with Zebrafinch Cloud.';

const draftOf = (...body) =>
  JSON.stringify({
    paragraphs: [[{ text: `I am applying for the ${posting.title} role.`, from: 'none' }], body, [], [], [{ text: 'Thank you for reading.', from: 'none' }]]
  });

/** Answers each step from a map and keeps what was asked. */
function fakeModel(answers) {
  const asked = [];
  const ask = async (step, data) => {
    asked.push({ step, data });
    const answer = answers[step];
    const text = typeof answer === 'function' ? answer(data) : answer;
    return text === undefined || text === null ? null : { text, provider: 'Test' };
  };
  return { ask, asked };
}

const acceptAll = (data) => JSON.stringify({ results: JSON.parse(data).map(({ n }) => ({ n, supported: true })) });
const refuseAll = (data) => JSON.stringify({ results: JSON.parse(data).map(({ n }) => ({ n, supported: false })) });

function write(ask, passes = (content) => !letterFailure(content, { posting, view, selection, evidenceTexts, env: ENV })) {
  return writeCheckedLetter({ posting, view, selection, evidenceTexts, blocklist: ENV.SITE_DENYLIST, ask, passes });
}

test('a claim no record holds never reaches the letter', async () => {
  const { ask, asked } = fakeModel({ [STEP_DRAFT]: draftOf({ text: INVENTED, from: bullet.id }, { text: HELD, from: bullet.id }), [STEP_CHECK]: acceptAll });
  const letter = await write(ask);
  assert.equal(letter.code, undefined);
  assert.ok(!/45|Zebrafinch|revenue/i.test(letter.content));
  assert.ok(letter.trail.rejected.some((entry) => entry.text === INVENTED));
  assert.ok(asked.every(({ step, data }) => step !== STEP_CHECK || !data.includes('Zebrafinch')), 'a refused sentence is not sent to the second call');
});

test('a sentence the second call doubts is not in the letter as the model wrote it', async () => {
  const draft = draftOf({ text: HELD, from: bullet.id });
  const kept = await write(fakeModel({ [STEP_DRAFT]: draft, [STEP_CHECK]: acceptAll }).ask);
  const wrote = kept.trail.sentences.filter((entry) => entry.by === 'model' && entry.from === bullet.id);
  assert.equal(wrote.length, 1, 'the code accepts the sentence, so the second call decides');
  const doubted = await write(fakeModel({ [STEP_DRAFT]: draft, [STEP_CHECK]: refuseAll }).ask);
  assert.deepEqual(doubted.trail.doubted, [HELD]);
  assert.ok(doubted.trail.sentences.every((entry) => entry.by !== 'model' || entry.from !== bullet.id));
});

test('when the second call gives no answer, every sentence about me is a record in its own words', async () => {
  const { ask, asked } = fakeModel({ [STEP_DRAFT]: draftOf({ text: HELD, from: bullet.id }) });
  const letter = await write(ask);
  assert.deepEqual(asked.map(({ step }) => step), [STEP_DRAFT, STEP_CHECK]);
  const ids = new Set(records.map((record) => record.id));
  assert.ok(letter.content);
  assert.ok(letter.trail.sentences.filter((entry) => ids.has(entry.from)).every((entry) => entry.by === 'record'));
});

test('no model, an unreadable answer and a letter that fails the rules each give a code and no letter', async () => {
  const none = fakeModel({});
  assert.deepEqual([(await write(none.ask)).code, none.asked.length], [CHECKED_FAILURES.noModel, 1]);
  const prose = fakeModel({ [STEP_DRAFT]: 'Dear hiring team, I am great.' });
  assert.deepEqual([(await write(prose.ask)).code, prose.asked.length], [CHECKED_FAILURES.unreadable, 1], 'it is not asked again');
  const failed = await write(fakeModel({ [STEP_DRAFT]: draftOf({ text: HELD, from: bullet.id }), [STEP_CHECK]: acceptAll }).ask, () => false);
  assert.equal(failed.code, CHECKED_FAILURES.rules);
  assert.equal(failed.content, undefined);
});

test('the model is sent public, verified records only', async () => {
  const { ask, asked } = fakeModel({ [STEP_DRAFT]: draftOf({ text: HELD, from: bullet.id }), [STEP_CHECK]: acceptAll });
  await write(ask);
  const hidden = FIXTURE.items.filter((item) => item.verified !== true || item.visibility !== 'public').map((item) => item.text);
  for (const text of hidden) assert.ok(asked.every(({ data }) => !data.includes(text)), `"${text}" must not be sent`);
});

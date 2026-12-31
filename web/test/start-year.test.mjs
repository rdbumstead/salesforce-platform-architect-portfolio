import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startYearFrom, writeStartYear } from "../build/start-year.mjs";
import { writeCheckedLetter } from "../functions/_lib/tailor/checked-letter.js";
import {
  asksForYears,
  edgeTemplateLetter,
  letterFailure,
  letterInputs,
  postingFrom
} from "../functions/_lib/tailor/edge-letter.js";
import { viewForMode } from "../functions/_lib/tailor/select.js";

const readJson = (relative) =>
  JSON.parse(fs.readFileSync(new URL(relative, import.meta.url), "utf8"));
const SNAPSHOT = readJson("../fixtures/resume-snapshot.json");
const POSTING = readJson("../tailor-eval/postings/posting-1-engineer.json");
const ENV = { SITE_DENYLIST: "zzinventedclient" };
const SAID = "I have worked on the Salesforce platform since 2017.";
const view = viewForMode(SNAPSHOT, "visitor");
const NO_YEARS = POSTING.text
  .split("\n")
  .filter((line) => !/years?\b/i.test(line))
  .join("\n");
const fieldsFor = (jobDescription) => ({
  companyName: POSTING.company,
  jobTitle: POSTING.title,
  jobDescription
});
const ASKS = `${NO_YEARS}\n5+ years of experience with Salesforce.`;

test("a posting that asks for years of experience is told from one that does not", () => {
  for (const line of [
    "5+ years of Salesforce experience",
    "Minimum of 3 to 5 years working in a CRM",
    "3-5 years' experience as an administrator",
    "Five (5) years of hands-on development",
    "Seven or more years of experience",
    "Several years of experience with Salesforce"
  ])
    assert.equal(asksForYears(line), true, line);
  for (const line of [
    "We have 25 years of experience in health care",
    "Our company has been in business for 40 years and values experience",
    "Applicants must be at least 18 years old, with experience",
    "Experience with Salesforce is a plus",
    "A 2 year contract",
    "",
    undefined
  ])
    assert.equal(asksForYears(line), false, String(line));
});

test("the template letter says the year only when it is asked for and known", () => {
  const letter = (text, startYear) =>
    edgeTemplateLetter({
      fields: fieldsFor(text),
      snapshot: SNAPSHOT,
      env: ENV,
      startYear
    }).content;
  assert.ok(letter(ASKS, 2017).includes(SAID));
  assert.ok(!letter(NO_YEARS, 2017).includes("since 2017"));
  assert.ok(!letter(ASKS, null).includes("since"));
});

test("the checked letter says the year once, in the opener, and it passes the letter checks", async () => {
  const write = (text, startYear) => {
    const posting = postingFrom(fieldsFor(text));
    const inputs = letterInputs(posting, view, startYear);
    const draft = JSON.stringify({ paragraphs: [[], [], [], [], []] });
    return writeCheckedLetter({
      posting,
      view,
      ...inputs,
      blocklist: ENV.SITE_DENYLIST,
      ask: async () => ({ text: draft }),
      passes: (content) =>
        !letterFailure(content, { posting, view, ...inputs, env: ENV })
    });
  };
  const asked = await write(ASKS, 2017);
  assert.equal(asked.code, undefined);
  assert.equal(asked.content.split(SAID).length, 2);
  assert.ok(asked.content.split("\n\n")[0].endsWith(SAID));
  for (const [text, year] of [
    [NO_YEARS, 2017],
    [ASKS, null]
  ])
    assert.ok(
      !(await write(text, year)).content.includes("Salesforce platform since")
    );
});

test("a year the setting does not hold is not evidence", () => {
  const posting = postingFrom(fieldsFor(ASKS));
  const inputs = letterInputs(posting, view, 2017);
  assert.ok(inputs.evidenceTexts.includes(SAID));
  assert.equal(letterInputs(posting, view).since, null);
  assert.equal(letterInputs(posting, view, "2017").since, null);
});

test("the build writes the year the timeline read holds, or null", () => {
  const read = (salesforceStartYear) => ({
    "ResumeController.getTimeline": { salesforceStartYear }
  });
  assert.equal(startYearFrom(read(2017), 2026), 2017);
  for (const reads of [read("2017"), read(1900), read(2030), read(null), {}])
    assert.equal(startYearFrom(reads, 2026), null);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "start-year-"));
  try {
    const file = path.join(dir, "made/start-year.json");
    writeStartYear(read(2017), file);
    assert.equal(
      fs.readFileSync(file, "utf8"),
      '{"salesforceStartYear":2017}\n'
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

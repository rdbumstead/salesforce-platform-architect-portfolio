/**
 * The cover letter a visitor gets when a model can be asked. The model writes sentences that each
 * name a record, sourced-letter.js checks every sentence against that one record, and a second
 * short call doubts what the code let through. A sentence that fails is left out, and the record's
 * own words stand in only where a paragraph would hold no fact.
 *
 * The caller picks the records with letterInputs (edge-letter.js), so this letter and the template
 * letter draw on the same evidence for a posting.
 *
 * ask(step, data) runs one model call and answers an object with the model's text, or null when no
 * model answered. This file knows nothing about how a model is reached. It returns
 * { content, trail, calls }, or { code, calls } when there is no letter to serve and the caller
 * should use the template letter. trail says where each sentence came from.
 */

import { sourcedLetterMessage } from "./prompts/sourced-letter.js";
import {
  buildSourcedLetter,
  checkMessage,
  doubtedSentences,
  letterRecords,
  parseSourcedLetter,
  sentencesToCheck
} from "./sourced-letter.js";
import { leastWords } from "./validate-letter.js";

export const STEP_DRAFT = "draft";
export const STEP_CHECK = "check";

/** Why there is no checked letter. The caller logs the code and serves the template letter. */
export const CHECKED_FAILURES = {
  noModel: "CHECKED_LETTER_NO_MODEL",
  unreadable: "CHECKED_LETTER_UNREADABLE",
  rules: "CHECKED_LETTER_RULES_FAILED"
};

/**
 * @param {object} input posting ({ company, title, text }), view (the visitor's items only),
 *   selection, evidenceTexts and since from letterInputs, blocklist, ask, and passes(content), the
 *   letter checks every edge letter has to meet
 */
export async function writeCheckedLetter({
  posting,
  view,
  selection,
  evidenceTexts,
  since,
  blocklist,
  ask,
  passes
}) {
  const calls = [];
  const run = async (step, data) => {
    const answer = await ask(step, data);
    calls.push({ step, answer });
    return typeof answer?.text === "string" ? answer.text : null;
  };
  const records = letterRecords(selection, view, evidenceTexts);
  const text = await run(
    STEP_DRAFT,
    sourcedLetterMessage(posting, selection, records)
  );
  if (text === null) return { code: CHECKED_FAILURES.noModel, calls };
  const draft = parseSourcedLetter(text);
  // No second try. The visitor is waiting, and the template letter is ready at once.
  if (!draft) return { code: CHECKED_FAILURES.unreadable, calls };

  const shared = {
    draft,
    records,
    posting,
    blocklist,
    since,
    least: leastWords(evidenceTexts.join(" "), "visitor")
  };
  let built = buildSourcedLetter(shared);
  const list = sentencesToCheck(built, records);
  let doubted = new Set();
  if (list.length) {
    // With no answer every sentence is doubted, so the letter is plainer and never less true.
    doubted = doubtedSentences(await run(STEP_CHECK, checkMessage(list)), list);
    if (doubted.size) built = buildSourcedLetter({ ...shared, doubted });
  }
  if (!passes(built.text)) return { code: CHECKED_FAILURES.rules, calls };
  return {
    content: built.text,
    trail: {
      records,
      sentences: built.sentences,
      rejected: built.rejected,
      doubted: [...doubted]
    },
    calls
  };
}

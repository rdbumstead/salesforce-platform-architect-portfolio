/**
 * The cover letter the site writes at the edge when no model letter can be used. That
 * happens when the org refused a call for its daily API cap, when the visitor ceiling in
 * budget.js stopped it, when no model answered, or when the model's letter did not pass the
 * checks. It is the template letter from template.js, built from a rule built selection
 * (select.js) over the visitor view of the resume snapshot, and checked by the same validators
 * a model letter meets (validateLetter with the blocklist, and checkGrounding). No model, no network and no org call.
 *
 * Visitor mode is applied first: viewForMode keeps public and verified items only, and every
 * later step reads that view and nothing else, so an unverified item cannot reach the letter.
 *
 * It returns the response the cover letter component reads (content, provider, model,
 * fallbackOccurred, latencyMs, generationMs, attempts, promptShown, requestId), or null when
 * there is no snapshot, the selection or the letter fails a check, or SITE_DENYLIST holds no
 * terms. The caller then falls back to the recorded sample letter. Each null writes one failure
 * line through logFailure first, with the route, a fixed code and the 503 the visitor then gets,
 * and never any posting text, snapshot text or letter text.
 */

import CATEGORY_FILE from "../../../tailor-eval/categories.json" with { type: "json" };
import {
  checkGrounding,
  groundingAllowList,
  selectedEvidenceTexts
} from "./grounding.js";
import { buildRuleSelection, viewForMode } from "./select.js";
import {
  buildTemplateLetter,
  MAX_JOB_TEXT_CHARS,
  startYearSentence,
  templateSelection
} from "./template.js";
import { validateLetter } from "./validate-letter.js";
import { logFailure } from "../log.js";

/** The provider name the component treats as the template letter (LOCAL_PROVIDER there). */
export const LOCAL_PROVIDER = "Local";
export const ORG_PROVIDER = "Salesforce";
export const MODE = "visitor";
export const CATEGORIES = CATEGORY_FILE.categories;

/** The route the failure lines name, the function this letter answers for. */
export const LOG_ROUTE = "cover-letter";
/** The status the visitor gets when no letter is written: the busy answer with the sample. */
export const FALLBACK_STATUS = 503;
/** The code each failure line carries, one per way the letter can come back null. */
export const FAILURES = {
  noSnapshot: "EDGE_LETTER_NO_SNAPSHOT",
  view: "EDGE_LETTER_VIEW_FAILED",
  check: "EDGE_LETTER_CHECK_FAILED",
  grounding: "EDGE_LETTER_UNGROUNDED",
  failed: "EDGE_LETTER_FAILED"
};

/** Logs why no letter was written and returns null, so each failing path reads as one line. */
function noLetter(code, requestId) {
  logFailure({
    route: LOG_ROUTE,
    error: code,
    status: FALLBACK_STATUS,
    requestId
  });
  return null;
}

/** Why the org was not asked, in the words the attempts list shows. */
export const REASONS = {
  refused:
    "Salesforce refused the call because the site's daily API allowance is spent",
  ceiling: "The site has used most of its Salesforce API allowance for today",
  visitors: "Visitors have used today's share of the Salesforce API allowance"
};

function text(value, most) {
  return typeof value === "string" ? value.slice(0, most) : "";
}

/**
 * A title or company name with each em dash or en dash, and the spaces around it, turned into a
 * comma and a space. The letter check refuses both dashes, and the template copies the posting's
 * title and company into the opening line, so a title such as "Architect <dash> Platform" would
 * otherwise sink the whole letter. A dash between two digits is a range and is left alone.
 */
const EM_DASHES = String.fromCharCode(0x2014, 0x2015);
const EN_DASH = String.fromCharCode(0x2013);
const DASH_IN_NAME = new RegExp(
  `\\s*(?:[${EM_DASHES}]|(?<!\\d)${EN_DASH}|${EN_DASH}(?!\\d))\\s*`,
  "gu"
);
export function plainName(value) {
  return value.replace(DASH_IN_NAME, ", ").trim();
}

/**
 * The categories at least one item in the view carries. The selection keeps only the top three
 * a posting matches, so a category with no evidence behind it would take a place and leave the
 * letter with less to say. A new category joins on its own once a record is tagged with it.
 */
export function carriedCategories(view, categories = CATEGORIES) {
  const carried = new Set(view.items.flatMap((item) => item.tags));
  return categories.filter((category) => carried.has(category.id));
}

/** The posting as both edge letters read it, from the fields the function's build gave. */
export function postingFrom(fields = {}) {
  return {
    company: plainName(text(fields.companyName, 200)),
    title: plainName(text(fields.jobTitle, 200)),
    text: text(fields.jobDescription, MAX_JOB_TEXT_CHARS)
  };
}

/** A count of years, such as "5+ years", "3 to 5 years", "five (5) years" or "several years". */
const COUNT = String.raw`(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|several|multiple)`;
const YEARS = new RegExp(
  String.raw`\b${COUNT}\s*(?:\(\d{1,2}\))?\s*\+?\s*(?:(?:-|${EN_DASH}|to|or)\s*(?:${COUNT}|more)\s*\+?\s*)?(?:plus\s+)?(?:full\s+)?years?\b`,
  "iu"
);
const OF_WORK =
  /\b(?:experience|expertise|background|working|hands[- ]on|salesforce|crm|administ\p{L}*|develop\p{L}*|architect\p{L}*)\b/iu;
/** The company's own age asks for nothing, as in "we have 25 years of experience". */
const COMPANY_AGE =
  /\b(?:we|company|firm|organization|team) (?:have|has|bring|brings|been)\b|\bour \d|\bin business\b|\byears old\b/iu;

/** Whether the posting asks for years of experience. */
export function asksForYears(posting) {
  return String(posting ?? "")
    .split(/\n|(?<=[.!?])\s+/u)
    .some(
      (line) =>
        YEARS.test(line) && OF_WORK.test(line) && !COMPANY_AGE.test(line)
    );
}

/**
 * What a letter for this posting may draw on: the rule built selection and its texts. since is
 * the sentence that says when I started on Salesforce. It is there only when the posting asks for
 * years of experience and the site knows the year, and then it counts as evidence too.
 */
export function letterInputs(posting, view, startYear = null) {
  // validateSelection is not run here. It checks a selection for the resume, and refuses the
  // empty headline and summary ids a view with no verified headline gives. The letter checks
  // below are the ones that guard what a visitor reads, and the view already holds only public,
  // verified items.
  const selection = templateSelection(
    buildRuleSelection({
      posting,
      snapshot: view,
      categories: carriedCategories(view),
      closeOnly: true
    }),
    view
  );
  const since =
    Number.isInteger(startYear) && asksForYears(posting.text)
      ? startYearSentence(startYear)
      : null;
  const evidenceTexts = selectedEvidenceTexts(selection, view);
  return {
    selection,
    evidenceTexts: since ? [...evidenceTexts, since] : evidenceTexts,
    since
  };
}

/** The code of the check a finished letter fails, or null when it passes both. */
export function letterFailure(
  content,
  {
    posting,
    view,
    selection,
    evidenceTexts,
    env = {},
    checks = { validateLetter, checkGrounding }
  }
) {
  const letterCheck = checks.validateLetter(content, {
    selection,
    snapshot: view,
    blocklist: env.SITE_DENYLIST,
    employer: view.owner.currentEmployer,
    mode: MODE
  });
  const grounding = checks.checkGrounding(content, evidenceTexts, {
    allow: groundingAllowList(view, {
      company: posting.company,
      title: posting.title
    })
  });
  if (!letterCheck.ok) return FAILURES.check;
  return grounding.ok ? null : FAILURES.grounding;
}

/**
 * The letter itself: the selection, the template and the two checks. Returns { content } when
 * the letter passes, or { code } naming the check it failed.
 */
function writeLetter({ posting, view, startYear, env, checks }) {
  const { selection, evidenceTexts, since } = letterInputs(
    posting,
    view,
    startYear
  );
  const content = buildTemplateLetter({
    posting: { company: posting.company, title: posting.title },
    view,
    selection,
    mode: MODE,
    evidenceTexts,
    startYear: since ? startYear : null
  });
  const code = letterFailure(content, {
    posting,
    view,
    selection,
    evidenceTexts,
    env,
    checks
  });
  return code ? { code } : { content };
}

/**
 * @param {object} input fields (companyName, jobTitle, jobDescription as the function's build
 *   gave them), snapshot (the full resume snapshot, or null), env, reason (refused, ceiling or
 *   visitors), asked (the attempts already made, when a model was asked and gave no letter to use,
 *   shown in place of the reason), requestId, startYear (the year I started on Salesforce, or
 *   null), now, and checks, the two letter checks, which a test may replace to reach a path the
 *   real checks rarely take
 */
export function edgeTemplateLetter({
  fields = {},
  snapshot,
  env = {},
  reason = "refused",
  asked,
  requestId,
  startYear = null,
  now = () => Date.now(),
  checks = { validateLetter, checkGrounding }
}) {
  const started = now();
  if (!snapshot || !Array.isArray(snapshot.items) || !snapshot.owner)
    return noLetter(FAILURES.noSnapshot, requestId);
  const posting = postingFrom(fields);
  let view;
  try {
    view = viewForMode(snapshot, MODE);
  } catch {
    return noLetter(FAILURES.view, requestId);
  }
  // A throw from any step after the view logs one line with a fixed code and nothing from the
  // error, so the visitor gets the same recorded fallback as every other failed letter.
  let written;
  try {
    written = writeLetter({ posting, view, startYear, env, checks });
  } catch {
    return noLetter(FAILURES.failed, requestId);
  }
  if (written.code) return noLetter(written.code, requestId);
  const { content } = written;
  const ms = Math.max(0, now() - started);
  return {
    content,
    provider: LOCAL_PROVIDER,
    model: null,
    fallbackOccurred: true,
    latencyMs: ms,
    generationMs: ms,
    attempts: [
      ...(asked || [
        {
          provider: ORG_PROVIDER,
          outcome: "failed",
          ms: 0,
          detail: `${REASONS[reason] || REASONS.refused}, so it was not asked`
        }
      ]),
      {
        provider: LOCAL_PROVIDER,
        outcome: "served",
        ms,
        detail:
          "The template letter, written by fixed rules from public, verified portfolio records"
      }
    ],
    promptShown:
      "Not shown. The template letter is written by fixed rules, so no prompt was sent.",
    requestId: requestId || crypto.randomUUID()
  };
}

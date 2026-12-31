import { busy, handlePost, sendResult } from "../_lib/actions.js";
import { json, MESSAGES } from "../_lib/http.js";
import { logFailure } from "../_lib/log.js";
import {
  CHECKED_FAILURES,
  STEP_CHECK,
  STEP_DRAFT,
  writeCheckedLetter
} from "../_lib/tailor/checked-letter.js";
import {
  edgeTemplateLetter,
  letterFailure,
  letterInputs,
  MODE,
  ORG_PROVIDER,
  postingFrom
} from "../_lib/tailor/edge-letter.js";
import { sourcedLetterPrompt } from "../_lib/tailor/prompts/sourced-letter.js";
import { viewForMode } from "../_lib/tailor/select.js";
import { CHECK_PROMPT } from "../_lib/tailor/sourced-letter.js";
import { removeContactDetails } from "../_lib/tailor/template.js";

/** The whole wait for a letter, both model calls included. */
export const COVER_LETTER_TIMEOUT_MS = 115000;
/** The least time worth starting a call with. With less left, the letter goes on without it. */
export const LEAST_CALL_MS = 5000;
/** The Salesforce action that runs one model call for the edge user and nobody else. */
export const LETTER_STEP_ACTION = "letter-step";

const ROUTE = "cover-letter";
const MAX_NAME_CHARS = 120;
const MAX_DESCRIPTION_CHARS = 12000;

export function build(fields) {
  const out = {};
  for (const name of ["companyName", "jobTitle", "jobDescription"]) {
    const value = fields[name];
    if (value !== undefined && value !== null && typeof value !== "string")
      return `${name} must be text.`;
    if (typeof value === "string" && value.length > 13000)
      return `${name} is too long.`;
    if (value !== undefined) out[name] = value;
  }
  for (const [name, label] of [
    ["companyName", "Company name"],
    ["jobTitle", "Job title"]
  ]) {
    const value = (out[name] || "").trim();
    if (!value) return `${label} is required.`;
    if (value.length > MAX_NAME_CHARS)
      return `${label} can be at most ${MAX_NAME_CHARS} characters.`;
  }
  if ((out.jobDescription || "").trim().length > MAX_DESCRIPTION_CHARS)
    return `Job description can be at most ${MAX_DESCRIPTION_CHARS} characters.`;
  return out;
}

/**
 * The resume snapshot every export and fixture build writes to functions/_generated. Only this
 * function imports it, so it is bundled into the worker and never served as a static file. It
 * is null when the file is missing, as in a unit test run before any build.
 */
export async function loadSnapshot() {
  try {
    const module = await import("../_generated/resume-snapshot.json", {
      with: { type: "json" }
    });
    return module.default || null;
  } catch (error) {
    return null;
  }
}

/** The year I started on Salesforce, which every build writes, or null when there is none. */
export async function loadStartYear() {
  try {
    const module = await import("../_generated/start-year.json", {
      with: { type: "json" }
    });
    return module.default?.salesforceStartYear ?? null;
  } catch (error) {
    return null;
  }
}

/** The posting with email and phone shapes out, since a model reads it. */
function modelPosting(fields) {
  const posting = postingFrom(fields);
  return Object.fromEntries(
    Object.entries(posting).map(([key, value]) => [
      key,
      removeContactDetails(value) || ""
    ])
  );
}

/** One attempt as the page lists it. */
function attemptRow({ provider, outcome, ms, detail }, note) {
  return {
    provider: String(provider || ORG_PROVIDER),
    outcome: String(outcome || "failed"),
    ms: Number.isFinite(ms) ? ms : 0,
    detail: [note, detail].filter(Boolean).join(". ") || null
  };
}

const STEP_NOTES = {
  [STEP_DRAFT]: "Wrote the sentences",
  [STEP_CHECK]: "Checked the sentences against my records"
};
const NO_ANSWER = {
  [STEP_DRAFT]: "No model answered",
  [STEP_CHECK]:
    "The second check gave no answer, so my records' own words were used"
};

/**
 * Writes the checked letter with two model calls. It returns the page's result, or { attempts,
 * code } when there is none, or { stopped } or { refused } when the first call was not allowed.
 */
async function checkedLetter({
  env,
  fields,
  snapshot,
  startYear,
  requestId,
  send,
  now
}) {
  const started = now();
  const attempts = [];
  const seen = { stopped: null, refused: null, prompt: null, draft: null };
  let modelMs = 0;
  const ask = async (step, data) => {
    const left = COVER_LETTER_TIMEOUT_MS - (now() - started);
    const callStarted = now();
    const failed = () => {
      attempts.push(
        attemptRow({ ms: now() - callStarted, detail: NO_ANSWER[step] })
      );
      return null;
    };
    if (left < LEAST_CALL_MS) return failed();
    const rules =
      step === STEP_DRAFT ? sourcedLetterPrompt(view.owner) : CHECK_PROMPT;
    const prompt = `${rules}\n\n${data}`;
    const { outcome, stopped } = await send(
      LETTER_STEP_ACTION,
      { step, prompt },
      left
    );
    const result = outcome?.ok ? outcome.result : null;
    if (step === STEP_DRAFT) {
      seen.prompt = prompt;
      seen.stopped = stopped || null;
      seen.refused = outcome?.status === 429 ? outcome : null;
    }
    if (typeof result?.content !== "string") return failed();
    modelMs += now() - callStarted;
    for (const attempt of result.attempts || [])
      attempts.push(
        attemptRow(
          attempt,
          attempt.outcome === "served" ? STEP_NOTES[step] : ""
        )
      );
    if (step === STEP_DRAFT) seen.draft = result;
    return { text: result.content };
  };

  const view = viewForMode(snapshot, MODE);
  const posting = modelPosting(fields);
  const inputs = letterInputs(posting, view, startYear);
  const letter = await writeCheckedLetter({
    posting,
    view,
    ...inputs,
    blocklist: env.SITE_DENYLIST,
    ask,
    passes: (content) =>
      !letterFailure(content, { posting, view, ...inputs, env })
  });
  if (letter.code)
    return {
      code: letter.code,
      attempts,
      stopped: seen.stopped,
      refused: seen.refused
    };
  return {
    result: {
      content: letter.content,
      provider: seen.draft.provider,
      model: seen.draft.model ?? null,
      fallbackOccurred: attempts.some(({ outcome }) => outcome === "failed"),
      latencyMs: Math.max(0, now() - started),
      generationMs: Math.max(0, modelMs),
      attempts,
      promptShown: seen.prompt,
      requestId: requestId || crypto.randomUUID()
    }
  };
}

/** What the attempts list says when a model answered and its letter was not used. */
const NOT_USED = {
  [CHECKED_FAILURES.unreadable]:
    "Its answer could not be read, so it was not used",
  [CHECKED_FAILURES.rules]:
    "The letter did not pass my checks, so it was not used"
};

/**
 * The cover letter function. A model writes sentences from my records and every sentence is
 * checked before a visitor sees it. When no model can answer, or its letter does not pass, the
 * template letter is written at the edge. With no snapshot, or a template letter that fails a
 * check, the browser shows the recorded sample letter instead.
 */
export function createHandler({
  load = loadSnapshot,
  loadYear = loadStartYear,
  now = () => Date.now()
} = {}) {
  const run = async ({ env, fields, requestId, send }) => {
    const [snapshot, startYear] = await Promise.all([load(), loadYear()]);
    let written = {};
    if (snapshot) {
      try {
        written = await checkedLetter({
          env,
          fields,
          snapshot,
          startYear,
          requestId,
          send,
          now
        });
      } catch {
        // The code says where, and nothing from the error or the posting is written.
        written = { code: "CHECKED_LETTER_FAILED" };
      }
    }
    const reply = (result) =>
      json({ result }, 200, { "X-Request-Id": result.requestId });
    if (written.result) return reply(written.result);
    if (written.refused) return sendResult(written.refused);
    if (written.code)
      logFailure({
        route: ROUTE,
        error: written.stopped
          ? `STOPPED_${written.stopped.toUpperCase()}`
          : written.code,
        status: 503,
        requestId
      });
    const note = NOT_USED[written.code];
    const asked = written.stopped
      ? undefined
      : (written.attempts || []).map((attempt) =>
          note && attempt.outcome === "served"
            ? { ...attempt, outcome: "failed", detail: note }
            : attempt
        );
    const template = edgeTemplateLetter({
      fields,
      snapshot,
      startYear,
      env,
      reason: written.stopped || undefined,
      asked: asked?.length ? asked : undefined,
      requestId
    });
    if (template) return reply(template);
    return busy(true, written.stopped ? MESSAGES.BUSY : MESSAGES.NO_LETTER);
  };
  return (context) =>
    handlePost(context, {
      feature: "coverLetter",
      turnstile: true,
      action: ROUTE,
      build,
      run
    });
}

export const onRequest = createHandler();

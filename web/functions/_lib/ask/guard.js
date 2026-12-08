/**
 * The edge's own checks on what goes to the agent and what comes back.
 *
 * The first guard is the agent itself. Its instructions and its three read only actions never
 * give an email address or a phone number, and its contact topic points to my contact page.
 * This file is the second guard. Anything in a reply that looks like an address or a number is
 * replaced before the reply leaves the edge, so a slip by the agent still reaches nobody.
 *
 * A second guard like this cannot be complete. Text can spell an address or a number in more
 * ways than any pattern lists, so it catches the common forms and their usual disguises and
 * leans towards removing too much. It does not replace the first guard.
 *
 * Before matching, the text is cleaned: zero width and direction control characters are
 * dropped, full width and other compatibility forms are folded to plain ones, every dash
 * becomes a hyphen and %40 becomes @. Then:
 *   an address is a name and a domain joined by @, by (at), [at], {at} or <at>, or by a plain
 *     word "at" only when a spelled "dot" follows, so "I worked at Salesforce.com" stays.
 *   a number is seven or more digits, or digit words such as "five", among spaces, dots,
 *     hyphens, slashes and brackets.
 * Left alone: years and ranges of years, dates, counts with commas such as 1,722 and 15,000,
 * record Ids, version numbers such as 4.156.2 and short numbers in a sentence.
 */

export const MAX_QUESTION_CHARS = 500;
export const MAX_REPLY_CHARS = 4000;
export const REMOVED = "[see my contact page]";

/**
 * The text with its disguises taken off, so the patterns see plain characters.
 * @param {string} value any text
 * @returns {string}
 */
export function cleanText(value) {
  return String(value || "")
    .replace(/%40/gi, "@")
    .replace(
      /[\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g,
      ""
    )
    .normalize("NFKC")
    .replace(/[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g, "-")
    .replace(/[\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/g, " ");
}

const LINK_SCHEME = /\b(?:mailto|tel|sms):[^\s)\]>"']*/gi;

const LOCAL = "[A-Za-z0-9._%+*~`-]+";
const LABEL = "[A-Za-z0-9-]+";
const TLD = "[A-Za-z]{2,}";
const AT_MARK = "\\s*(?:@|[(\\[{<]\\s*at\\s*[)\\]}>])\\s*";
const AT_WORD = "\\s+at\\s+";
const DOT_SPELLED = "(?:\\s*[(\\[{<]\\s*dot\\s*[)\\]}>]\\s*|\\s+dot\\s+)";
const DOT_ANY = `(?:\\.|${DOT_SPELLED})`;
const EMAIL_MARKED = new RegExp(
  `${LOCAL}${AT_MARK}${LABEL}(?:${DOT_ANY}${LABEL})*${DOT_ANY}${TLD}\\b`,
  "gi"
);
const EMAIL_SPELLED = new RegExp(
  `${LOCAL}${AT_WORD}${LABEL}(?:${DOT_ANY}${LABEL})*?${DOT_SPELLED}${LABEL}(?:${DOT_ANY}${LABEL})*\\b`,
  "gi"
);

const WORD = "(?:zero|one|two|three|four|five|six|seven|eight|nine)";
const TOKEN = `(?:\\d|${WORD})`;
// Between two digits: spaces, dots, hyphens, slashes and brackets. Between two digit words a
// comma also joins, as in "five five five, one two three". A comma between digits does not, so
// 1,722 and 15,000 stay counts.
const SEP = `(?:[ \\t./()-]*|(?<=${WORD})[ \\t]*,[ \\t]*(?=${WORD}))`;
const NUMBER_RUN = new RegExp(
  `(?<![A-Za-z0-9])(?:\\+[ \\t]*)?\\(?[ \\t]*${TOKEN}(?:${SEP}${TOKEN})*\\)?(?![A-Za-z0-9])`,
  "gi"
);
const WORDS = new RegExp(WORD, "gi");
const YEAR = /^(?:19|20)\d\d$/;

/** Whether a run of digits and digit words is a number to remove. */
export function isPhoneLike(run) {
  const words = (run.match(WORDS) || []).length;
  const digits = run.replace(/[^0-9]/g, "").length;
  if (digits + words < 7) return false;
  if (words) return true;
  const groups = run.match(/\d+/g) || [];
  // Years and ranges of years: 2019-2024, 2019 2020 2021.
  if (groups.every((group) => YEAR.test(group))) return false;
  // Dates: 2026-12-07, 12/07/2026.
  if (
    groups.length === 3 &&
    groups.filter((group) => YEAR.test(group)).length === 1 &&
    groups.filter((group) => group.length <= 2).length === 2
  )
    return false;
  // Version numbers: dots only, and a single digit part after the first, as in 4.156.2.
  if (
    /^[\d.]+$/.test(run) &&
    groups.length >= 3 &&
    groups.slice(1).some((group) => group.length === 1)
  )
    return false;
  return true;
}

/**
 * Replaces every email and phone shaped run in an answer.
 * @param {string} text the agent's answer
 * @returns {{text: string, removed: number}}
 */
export function scrubReply(text) {
  let out = cleanText(text);
  let removed = 0;
  const swap = () => {
    removed += 1;
    return REMOVED;
  };
  out = out.replace(LINK_SCHEME, swap);
  out = out.replace(EMAIL_MARKED, swap);
  out = out.replace(EMAIL_SPELLED, swap);
  out = out.replace(NUMBER_RUN, (run) => (isPhoneLike(run) ? swap() : run));
  // Two removals side by side read as one.
  const doubled = new RegExp(
    `${escape(REMOVED)}(?:[\\s,;/]*${escape(REMOVED)})+`,
    "g"
  );
  out = out.replace(doubled, REMOVED);
  if (out.length > MAX_REPLY_CHARS)
    out = `${out.slice(0, MAX_REPLY_CHARS - 1).trimEnd()}…`;
  return { text: out, removed };
}

function escape(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The visitor's question, cleaned the same way as a reply, then with control characters out,
 * spaces collapsed and trimmed.
 * @returns {string|null} the question, or null when it is empty, not text or too long
 */
export function cleanQuestion(value) {
  if (typeof value !== "string") return null;
  const text = cleanText(value)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!text || text.length > MAX_QUESTION_CHARS) return null;
  return text;
}

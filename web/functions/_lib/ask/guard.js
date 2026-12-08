/**
 * The edge's own checks on what goes to the agent and what comes back.
 *
 * The agent is told never to give an email address or a phone number. This is the second
 * guard: anything in a reply that looks like one is replaced before the reply leaves the edge,
 * so a slip by the agent still reaches nobody. The patterns lean towards removing too much,
 * because a lost phone shaped number costs less than a leaked one. Years, ranges of years,
 * counts with commas and record Ids are left alone.
 */

export const MAX_QUESTION_CHARS = 500;
export const MAX_REPLY_CHARS = 4000;
export const REMOVED = "[see my contact page]";

// An address with @, or with (at) or [at] standing in for it. A plain " at " is left alone,
// because "I worked at Salesforce.com" is a sentence, not an address.
const EMAIL =
  /[A-Za-z0-9._%+-]+\s*(?:@|\(at\)|\[at\])\s*[A-Za-z0-9-]+(?:\s*(?:\.|\(dot\)|\[dot\])\s*[A-Za-z0-9-]+)*\s*(?:\.|\(dot\)|\[dot\])\s*[A-Za-z]{2,}\b/gi;
const LINK_SCHEME = /\b(?:mailto|tel|sms):[^\s)\]>"']*/gi;
// An international number: a plus, then at least eight digits among spaces, dots, dashes and
// brackets.
const INTERNATIONAL = /\+\s*\d(?:[\s().-]*\d){7,14}/g;
// A North American number in any common layout: (555) 123-4567, 555.123.4567, 1-555-123-4567.
const NORTH_AMERICAN =
  /(?:\b1[\s.-]?)?(?:\(\d{3}\)\s*|\b\d{3}[\s.-])\d{3}[\s.-]\d{4}\b/g;
// Ten to fifteen digits in a row, such as 5551234567.
const DIGIT_RUN = /\b\d{10,15}\b/g;
// A local number written 555-1234 or 555.1234. A year range such as 2019-2024 has four digits
// before the dash and is not matched.
const LOCAL = /\b\d{3}[.-]\d{4}\b/g;

const PATTERNS = [
  LINK_SCHEME,
  EMAIL,
  INTERNATIONAL,
  NORTH_AMERICAN,
  DIGIT_RUN,
  LOCAL
];

/**
 * Replaces every email and phone shaped run in an answer.
 * @param {string} text the agent's answer
 * @returns {{text: string, removed: number}}
 */
export function scrubReply(text) {
  let out = String(text || "");
  let removed = 0;
  PATTERNS.forEach((pattern) => {
    out = out.replace(pattern, () => {
      removed += 1;
      return REMOVED;
    });
  });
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
 * The visitor's question, cleaned: control characters out, spaces collapsed, trimmed.
 * @returns {string|null} the question, or null when it is empty, not text or too long
 */
export function cleanQuestion(value) {
  if (typeof value !== "string") return null;
  const text = value
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!text || text.length > MAX_QUESTION_CHARS) return null;
  return text;
}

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
 * leans towards removing too much. It does not replace the first guard. One gap I leave on
 * purpose: digits split up by ordinary words, as in "555 then 867 then 5309", come through.
 * Catching that would mean joining numbers across any words, which would also remove every
 * pair of figures in a normal sentence, such as "36 deploys in 2026".
 *
 * The cost is linear in the length of the reply. The raw reply is cut to MAX_RAW_REPLY_CHARS
 * before anything else, every pattern has bounded repeats, and numbers are found by one pass
 * over the words rather than by a pattern that can backtrack over the whole text.
 *
 * An answer longer than MAX_REPLY_CHARS is shortened last. It ends at a whole line where one
 * fits, never mid sentence, and CUT_NOTE tells the visitor there was more.
 *
 * Before matching, the text is cleaned: HTML character references are decoded, zero width and
 * direction control characters are dropped, full width and other compatibility forms are
 * folded to plain ones, every decimal digit of any script becomes its ASCII digit, every dash
 * becomes a hyphen and %40 becomes @. Then:
 *   an address is a name and a domain in letters and digits of any script, joined by @, by
 *     (at), [at], {at} or <at>, or by a plain word "at" only when a spelled "dot" follows, so
 *     "I worked at Salesforce.com" stays. A dot may also be bracketed, spelled or spaced.
 *   a number is seven or more digits or digit words such as "five", joined by short runs of
 *     spaces, line breaks and the marks . / ( ) - , _ | ~ : + and the middle dot and bullet.
 * Left alone: thousands counts such as 1,722 and 1,722,341, a year or a range of two years,
 * dates, record Ids, version numbers such as 4.156.2 and 10.0.26300, and short numbers.
 */

export const MAX_QUESTION_CHARS = 500;
export const MAX_REPLY_CHARS = 4000;
/**
 * The raw reply is cut here before any cleaning. Twice the reply limit leaves room for
 * cleaning to shorten the text and still fill the limit, and it caps the work on a reply of
 * any size. A real answer is a few hundred characters.
 */
export const MAX_RAW_REPLY_CHARS = 2 * MAX_REPLY_CHARS;
/**
 * When the raw reply is cut, this much of the cleaned end goes too, so a number or an address
 * broken by the cut cannot slip through as a part too short to match.
 */
export const CUT_TAIL_CHARS = 300;
export const REMOVED = "[see Ryan's contact page]";
/** Closes an answer that was too long to send whole, in the agent's voice. */
export const CUT_NOTE =
  "That's all that fits in one answer. Ask about any one part for more.";
/** A whole line, sentence or word ends the answer only when it keeps this share of the room. */
const CUT_KEEP_SHARE = 0.5;

const NAMED_ENTITIES = {
  commat: "@",
  period: ".",
  amp: "&",
  num: "#",
  plus: "+",
  lpar: "(",
  rpar: ")",
  lsqb: "[",
  rsqb: "]",
  lcub: "{",
  rcub: "}",
  hyphen: "-",
  dash: "-",
  colon: ":",
  comma: ",",
  lowbar: "_",
  verbar: "|",
  vert: "|",
  tilde: "~",
  middot: "\u00B7",
  bull: "\u2022",
  nbsp: " ",
  lt: "<",
  gt: ">"
};

function decodeEntities(text) {
  return text.replace(
    /&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z]{2,8}));/g,
    (whole, decimal, hex, name) => {
      if (name) return NAMED_ENTITIES[name.toLowerCase()] ?? whole;
      const code = decimal ? Number(decimal) : parseInt(hex, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
  );
}

const DECIMAL_DIGIT = /\p{Nd}/u;
const digitCache = new Map();

/** The ASCII digit for a decimal digit of any script. Unicode keeps each script's 0 to 9 in order. */
function asciiDigit(char) {
  if (char >= "0" && char <= "9") return char;
  let cached = digitCache.get(char);
  if (cached) return cached;
  const code = char.codePointAt(0);
  let start = code;
  while (
    code - start < 60 &&
    DECIMAL_DIGIT.test(String.fromCodePoint(start - 1))
  )
    start -= 1;
  cached = String((code - start) % 10);
  digitCache.set(char, cached);
  return cached;
}

/**
 * The text with its disguises taken off, so the patterns see plain characters.
 * @param {string} value any text
 * @returns {string}
 */
export function cleanText(value) {
  return decodeEntities(String(value || ""))
    .replace(/%40/gi, "@")
    .replace(
      /[\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g,
      ""
    )
    .normalize("NFKC")
    .replace(/\p{Nd}/gu, asciiDigit)
    .replace(/[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g, "-")
    .replace(/[\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/g, " ");
}

const LINK_SCHEME = /\b(?:mailto|tel|sms):[^\s)\]>"']{0,300}/gi;

// Every repeat below is bounded, so each start position costs a fixed amount of work.
const ALNUM = "\\p{L}\\p{N}\\p{M}";
const END = `(?![${ALNUM}])`;
const LOCAL = `[${ALNUM}._%+*~\`-]{1,64}`;
const LABEL = `[${ALNUM}-]{1,63}`;
const TLD = `\\p{L}{2,24}`;
const OPEN = "[(\\[{<]";
const CLOSE = "[)\\]}>]";
const AT_MARK = `[ \\t]{0,3}(?:@|${OPEN}[ \\t]{0,2}at[ \\t]{0,2}${CLOSE})[ \\t]{0,3}`;
const AT_WORD = "[ \\t]{1,3}at[ \\t]{1,3}";
const DOT_SPELLED = `(?:[ \\t]{0,2}${OPEN}[ \\t]{0,2}dot[ \\t]{0,2}${CLOSE}[ \\t]{0,2}|[ \\t]{1,3}dot[ \\t]{1,3})`;
// A real dot, a dot in brackets, or a dot with a space on both sides. "office. Then" is not one.
const DOT_MARK = `(?:\\.|[ \\t]{1,2}\\.[ \\t]{1,2}|[ \\t]{0,2}${OPEN}[ \\t]{0,2}\\.[ \\t]{0,2}${CLOSE}[ \\t]{0,2})`;
const DOT_ANY = `(?:${DOT_MARK}|${DOT_SPELLED})`;
const EMAIL_MARKED = new RegExp(
  `${LOCAL}${AT_MARK}${LABEL}(?:${DOT_ANY}${LABEL}){0,5}${DOT_ANY}${TLD}${END}`,
  "giu"
);
const EMAIL_SPELLED = new RegExp(
  `${LOCAL}${AT_WORD}${LABEL}(?:${DOT_ANY}${LABEL}){0,4}${DOT_SPELLED}${LABEL}(?:${DOT_ANY}${LABEL}){0,4}${END}`,
  "giu"
);

const DIGIT_WORDS = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine"
];
const NUMBER_WORD = new RegExp(`^(?:\\d|${DIGIT_WORDS.join("|")})+$`, "i");
const DIGIT_WORD_IN = new RegExp(DIGIT_WORDS.join("|"), "gi");
// One pass over the text: a thousands count, a word of letters and digits, a run of the marks
// that may sit between the groups of a number, or any other single character.
const SEPARATORS = "[ \\t\\r\\n./()\\-,_|~:+\\[\\]\\u00B7\\u2022]";
const PIECE = new RegExp(
  `(\\d{1,3}(?:,\\d{3}){1,6})(?![0-9]|,[0-9])|([${ALNUM}]+)|(${SEPARATORS}+)|([\\s\\S])`,
  "gu"
);
const MAX_GAP = 4;
const YEAR = /^(?:19|20)\d\d$/;

/** Whether a run of number words is a number to remove. */
export function isPhoneLike(words, gaps) {
  const digits = words.join("").replace(/[^0-9]/g, "").length;
  const spelled = words.reduce(
    (sum, word) => sum + (word.match(DIGIT_WORD_IN) || []).length,
    0
  );
  if (digits + spelled < 7) return false;
  if (spelled) return true;
  // A year, or a range of two years: 2019-2024, 2019 2024.
  if (words.length <= 2 && words.every((word) => YEAR.test(word))) return false;
  // Dates: 2026-12-07, 12/07/2026, 07.12.2026, with one kind of mark, and a date with the
  // hours and minutes after it, as in 2026-10-24 12:06.
  const date = words.slice(0, 3);
  if (
    words.length >= 3 &&
    words.length <= 5 &&
    date.filter((word) => YEAR.test(word)).length === 1 &&
    date.filter((word) => word.length <= 2).length === 2 &&
    gaps[0] === gaps[1] &&
    /^[-/.]$/.test(gaps[0]) &&
    words.slice(3).every((word) => word.length <= 2)
  )
    return false;
  // Version numbers, the shapes this site shows: 65.0, 1.5.0, 12.6.1, 4.156.2, 10.0.26300.
  // Plain dots, two to four parts, a first part of one or two digits, middle parts of one to
  // three, a last part of at most five and eight digits in all. 555.867.530.9 is not one.
  if (
    gaps.every((gap) => gap === ".") &&
    words.length >= 2 &&
    words.length <= 4 &&
    words[0].length <= 2 &&
    words.slice(1, -1).every((word) => word.length <= 3) &&
    words[words.length - 1].length <= 5 &&
    digits <= 8
  )
    return false;
  return true;
}

function tokens(words) {
  const digits = words.join("").replace(/[^0-9]/g, "").length;
  const spelled = words.reduce(
    (sum, word) => sum + (word.match(DIGIT_WORD_IN) || []).length,
    0
  );
  return { digits, spelled, count: digits + spelled };
}

/**
 * Whether a run whose groups are split by a comma, a colon, a spaced hyphen or a spaced
 * bracket is one phone number, as in "555, 867, 5309" or "(555) 867-5309". Lists, times and
 * dates in prose use the same marks, as in "Nov 18, 2026, 7:27" or "32, 24, 22 and 18", so the
 * whole run counts only in a phone's shape: two to four parts of two to eight digits each,
 * seven to fifteen in all, ending in a group of four, and not just a list of years. The one
 * exception is a one digit country code leading three or more parts.
 */
function phoneAcrossMarks(segments) {
  if (segments.length < 2 || segments.length > 4) return false;
  const counts = segments.map((segment) => tokens(segment.words));
  const total = counts.reduce((sum, item) => sum + item.count, 0);
  if (total < 7 || total > 15) return false;
  // A country code of one digit may lead a run of three or more parts, as in +1 (555) 867-5309.
  if (
    counts.some(
      (item, index) =>
        item.count > 8 ||
        (item.count < 2 && !(index === 0 && segments.length >= 3))
    )
  )
    return false;
  if (
    segments.every(
      (segment) => segment.words.length === 1 && YEAR.test(segment.words[0])
    )
  )
    return false;
  const last = segments[segments.length - 1];
  const lastWord = last.words[last.words.length - 1];
  return /^\d{4}$/.test(lastWord) || counts[counts.length - 1].spelled > 0;
}

/**
 * How the marks between two number words join them: "strong" for spaces, line breaks and a
 * single mark such as a hyphen or a dot, "weak" for a comma, a colon or a spaced hyphen or
 * bracket, and "break" for the end of a sentence or a long gap.
 */
function gapKind(marks) {
  const lines = (marks.match(/\n/g) || []).length;
  if (marks.length > MAX_GAP || lines > 2) return "break";
  if (/(?:^|[^ \t])\.(?:[ \t\r\n]|$)/.test(marks) && marks !== ".")
    return "break";
  if (/[,:]/.test(marks) || /[ \t][-()]|[-()][ \t]/.test(marks)) return "weak";
  return "strong";
}

/** Replaces each phone shaped run of number words, found in one pass. */
function scrubNumbers(text, swap) {
  const spans = [];
  let run = null;
  let gap = null;
  const judge = (words, gaps, start, end) => {
    if (isPhoneLike(words, gaps)) spans.push({ start, end });
  };
  const close = () => {
    if (run) {
      const { segments } = run;
      if (segments.length === 1) {
        const [only] = segments;
        judge(only.words, only.gaps, only.start, only.end);
      } else if (phoneAcrossMarks(segments)) {
        spans.push({ start: segments[0].start, end: run.end });
      } else {
        for (const part of segments)
          judge(part.words, part.gaps, part.start, part.end);
      }
    }
    run = null;
    gap = null;
  };
  PIECE.lastIndex = 0;
  for (let match = PIECE.exec(text); match; match = PIECE.exec(text)) {
    const [piece, count, word, marks] = match;
    const start = match.index;
    const end = start + piece.length;
    if (word && NUMBER_WORD.test(word)) {
      if (run && gap) {
        const segment = run.segments[run.segments.length - 1];
        if (gap.kind === "weak")
          run.segments.push({ start, end, words: [word], gaps: [] });
        else {
          segment.words.push(word);
          segment.gaps.push(gap.mark);
          segment.end = end;
        }
        run.end = end;
      } else {
        close();
        run = { end, segments: [{ start, end, words: [word], gaps: [] }] };
      }
      gap = null;
    } else if (marks && run && !gap) {
      const kind = gapKind(marks);
      if (kind === "break") close();
      else gap = { kind, mark: marks.trim() || " " };
    } else if (count || word || marks || piece) {
      close();
    }
  }
  close();
  const runs = spans;
  if (!runs.length) return text;
  let out = "";
  let at = 0;
  for (const found of runs) {
    let { start, end } = found;
    // Take an opening bracket or a plus right before the number, and a closing bracket after.
    while (start > at && /[(+]/.test(text[start - 1])) start -= 1;
    if (text[end] === ")") end += 1;
    out += text.slice(at, start) + swap();
    at = end;
  }
  return out + text.slice(at);
}

/**
 * Replaces every email and phone shaped run in an answer.
 * @param {string} text the agent's answer
 * @returns {{text: string, removed: number}}
 */
export function scrubReply(text) {
  const raw = String(text || "");
  const cut = raw.length > MAX_RAW_REPLY_CHARS;
  let out = cleanText(cut ? raw.slice(0, MAX_RAW_REPLY_CHARS) : raw);
  if (cut) out = out.slice(0, Math.max(0, out.length - CUT_TAIL_CHARS));
  let removed = 0;
  const swap = () => {
    removed += 1;
    return REMOVED;
  };
  out = out.replace(LINK_SCHEME, swap);
  out = out.replace(EMAIL_MARKED, swap);
  out = out.replace(EMAIL_SPELLED, swap);
  out = scrubNumbers(out, swap);
  // Two removals side by side read as one.
  const doubled = new RegExp(
    `${escape(REMOVED)}(?:[\\s,;/]{0,6}${escape(REMOVED)})+`,
    "g"
  );
  out = out.replace(doubled, REMOVED);
  if (cut || out.length > MAX_REPLY_CHARS) out = endCleanly(out);
  return { text: out, removed };
}

/**
 * Shortens an answer that is too long to send whole, so it never stops mid sentence. It ends
 * at the last whole line that fits, or the last whole sentence when the lines run long, or the
 * last whole word, and CUT_NOTE follows. One pass from the end, so the cost stays linear.
 * @param {string} text the cleaned answer
 * @returns {string} at most MAX_REPLY_CHARS characters
 */
function endCleanly(text) {
  const room = MAX_REPLY_CHARS - CUT_NOTE.length - 2;
  // One character past the room, so a break that sits right at the limit still counts.
  const head = text.slice(0, room + 1);
  const least = Math.floor(Math.min(room, text.length) * CUT_KEEP_SHARE);
  let end = head.lastIndexOf("\n");
  if (end < least) end = lastSentenceEnd(head, least);
  if (end < least) end = head.lastIndexOf(" ");
  if (end < least) end = room;
  const kept = head.slice(0, end).trimEnd();
  return kept ? `${kept}\n\n${CUT_NOTE}` : CUT_NOTE;
}

function lastSentenceEnd(text, least) {
  for (let at = text.length - 2; at >= least; at -= 1)
    if (".!?".includes(text[at]) && /\s/.test(text[at + 1])) return at + 1;
  return -1;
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
  const text = cleanText(value.slice(0, MAX_RAW_REPLY_CHARS))
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!text || text.length > MAX_QUESTION_CHARS) return null;
  return text;
}

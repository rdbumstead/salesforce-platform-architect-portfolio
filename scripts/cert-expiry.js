#!/usr/bin/env node
/* eslint-disable no-console */

// Warns before the certificate my CI signs in with expires. The pipelines log in to Salesforce
// with a JWT signed by a key whose certificate has an end date. Past that date every login
// fails at once: deploys, the heartbeat, the smoke report and the site build. Nothing in
// Salesforce or GitHub says so ahead of time, so this check does.
//
//   node scripts/cert-expiry.js
//
// Environment:
//   CI_CERT_EXPIRES    the certificate's last valid day, as YYYY-MM-DD (required)
//   CI_CERT_WARN_DAYS  how many days ahead the check starts to fail, default 60
//   CI_CERT_TODAY      today as YYYY-MM-DD, for a rehearsal. Default is the real date in UTC
//
// Exit 0 while more than the warning window is left. Exit 1 inside the window or past the
// date, so a scheduled run fails and GitHub emails me. Exit 2 when the date is missing or is
// not a real day, because a check that cannot read its date must not pass.

const DEFAULT_WARN_DAYS = 60;
const DAY_MS = 24 * 60 * 60 * 1000;

/** A YYYY-MM-DD day as UTC midnight, or null when the text is not a real calendar day. */
function parseDay(text) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text || "").trim());
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  const real =
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day;
  return real ? date : null;
}

/** Whole days from today to the last valid day. 0 on the last day, negative after it. */
function daysLeft(expires, today) {
  return Math.round((expires.getTime() - today.getTime()) / DAY_MS);
}

/**
 * The verdict for one run: the exit code and the line to print.
 * @param {{expires: string, warnDays?: string, today?: string}} input
 */
function check(input) {
  const expires = parseDay(input.expires);
  if (!expires) {
    return {
      code: 2,
      level: "error",
      message: `CI_CERT_EXPIRES must be a real day as YYYY-MM-DD. It reads "${input.expires || ""}".`
    };
  }
  const warnDays =
    input.warnDays === undefined || input.warnDays === ""
      ? DEFAULT_WARN_DAYS
      : Number(input.warnDays);
  if (!Number.isInteger(warnDays) || warnDays < 1) {
    return {
      code: 2,
      level: "error",
      message: `CI_CERT_WARN_DAYS must be a whole number of days above 0. It reads "${input.warnDays}".`
    };
  }
  const todayText = input.today || new Date().toISOString().slice(0, 10);
  const today = parseDay(todayText);
  if (!today) {
    return {
      code: 2,
      level: "error",
      message: `CI_CERT_TODAY must be a real day as YYYY-MM-DD. It reads "${todayText}".`
    };
  }
  const left = daysLeft(expires, today);
  if (left < 0) {
    return {
      code: 1,
      level: "error",
      message: `The CI certificate expired on ${input.expires}, ${-left} days ago. Every pipeline login fails until I replace it.`
    };
  }
  if (left <= warnDays) {
    return {
      code: 1,
      level: "error",
      message: `The CI certificate expires on ${input.expires}, in ${left} days. Replace it and update CI_CERT_EXPIRES.`
    };
  }
  return {
    code: 0,
    level: "notice",
    message: `The CI certificate is valid until ${input.expires}, ${left} days from now. This check starts to fail ${warnDays} days ahead.`
  };
}

function main() {
  const verdict = check({
    expires: process.env.CI_CERT_EXPIRES,
    warnDays: process.env.CI_CERT_WARN_DAYS,
    today: process.env.CI_CERT_TODAY
  });
  const inActions = process.env.GITHUB_ACTIONS === "true";
  console.log(
    inActions ? `::${verdict.level}::${verdict.message}` : verdict.message
  );
  process.exit(verdict.code);
}

if (require.main === module) main();

module.exports = { DEFAULT_WARN_DAYS, parseDay, daysLeft, check };

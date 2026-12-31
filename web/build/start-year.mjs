/**
 * The year I started on Salesforce, from the Salesforce_Start_Year setting the timeline read
 * carries, written to functions/_generated/start-year.json so the cover letter can say it when a
 * posting asks for years of experience. build.mjs writes it on every build. A read with no usable
 * year writes null, and the letter then leaves the sentence out.
 */
import fs from "node:fs";
import path from "node:path";
import { WEB_DIR } from "./site-plugin.mjs";

export const START_YEAR_FILE = path.join(
  WEB_DIR,
  "functions/_generated/start-year.json"
);

export function startYearFrom(reads = {}, thisYear = new Date().getFullYear()) {
  const year = reads["ResumeController.getTimeline"]?.salesforceStartYear;
  return Number.isInteger(year) && year >= 1999 && year <= thisYear
    ? year
    : null;
}

export function writeStartYear(reads, file = START_YEAR_FILE) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const text = JSON.stringify({ salesforceStartYear: startYearFrom(reads) });
  fs.writeFileSync(file, `${text}\n`);
}

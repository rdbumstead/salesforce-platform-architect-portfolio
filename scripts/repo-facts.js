#!/usr/bin/env node
/* eslint-disable no-console */

// Builds the curated copy of my two public repositories that the Ask agent answers from.
// It reads only what I chose to expose: each repository's default branch head, the opening
// of its README (and for GlassOps the first paragraph of its Status section, because the
// opening is only a tagline), its latest final release, and for the portfolio the title and decision of
// each ADR. Nothing comes from issues, pull requests or comments. ADR 043 is left out because
// it is the one file allowed to name a provider.
//
//   node scripts/repo-facts.js --write
//
// Environment:
//   GITHUB_TOKEN  optional. Raises the API rate limit.
//
// The result is a static resource I review in a pull request. Without --write the script
// prints the JSON and changes nothing.

const fs = require("fs");
const path = require("path");

const REPOS = [
  { name: "rdbumstead/salesforce-platform-architect-portfolio", adrs: true },
  { name: "glassops-platform/glassops", adrs: false, section: "Status" }
];
// ADR files left out of the copy. Only the tailoring files and ADR 043 may name a model provider.
const SKIPPED_ADRS = [/^016-/, /^043-/];
const SUMMARY_MAX = 1200;
const NOTES_MAX = 1500;
const OUTPUT = path.join(
  __dirname,
  "..",
  "packages",
  "portfolio-site",
  "main",
  "default",
  "staticresources",
  "Portfolio_Repo_Facts.json"
);

/**
 * HTML tags removed until none are left, then any stray angle bracket, so nested
 * input such as "<<b>script>" cannot leave a tag behind.
 */
function stripTags(text) {
  let current = text;
  let previous;
  do {
    previous = current;
    current = current.replace(/<[^<>]*>/g, "");
  } while (current !== previous);
  return current.replace(/[<>]/g, "");
}

/** Markdown links and images reduced to their text. An image with no alt text vanishes. */
function stripMarkdown(text) {
  return stripTags(
    String(text || "")
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\[([^\]]*)\]\[[^\]]*\]/g, "$1")
  )
    .replace(/(\*\*|__|`)/g, "")
    .replace(/[ \t]+/g, " ")
    .trim();
}

/** True for a line that holds only images or links to images, such as a row of badges. */
function isBadgeLine(line) {
  return /^\s*(\[?!\[[^\]]*\]\([^)]*\)(\]\([^)]*\))?\s*)+$/.test(line);
}

/**
 * True for a line that is only links, or a short label followed by a link, such as
 * "Live App: [site](https://...)". These are navigation, not prose.
 */
function isLinkLine(line) {
  const text = String(line || "").trim();
  if (!/\]\(|https?:\/\//.test(text)) return false;
  if (/^(\*\*)?[^:\n]{1,30}:(\*\*)?\s*(\[|https?:\/\/)/.test(text)) return true;
  const rest = text
    .replace(/\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[\s,;:|*_\-]+/g, "");
  return rest === "";
}

/** Cuts text at the last sentence end inside the limit, or at a word when none fits. */
function cutAtSentence(text, max) {
  const value = String(text || "").trim();
  if (value.length <= max) return value;
  const head = value.slice(0, max);
  const ends = [...head.matchAll(/[.!?](?=\s|$)/g)];
  if (ends.length) {
    return head.slice(0, ends[ends.length - 1].index + 1).trim();
  }
  const space = head.lastIndexOf(" ");
  return (space > 0 ? head.slice(0, space) : head).trim();
}

/**
 * The README's opening: the paragraphs after the title up to the next heading, as plain
 * text, at most max characters.
 */
function readmeSummary(markdown, max = SUMMARY_MAX) {
  const lines = String(markdown || "")
    .replace(/\r/g, "")
    .split("\n");
  let headings = 0;
  const paragraphs = [];
  let current = [];
  let inFence = false;
  let inCallout = false;
  const flush = () => {
    if (current.length) paragraphs.push(current.join(" "));
    current = [];
  };
  for (const raw of lines) {
    if (/^\s*(```|~~~)/.test(raw)) {
      inFence = !inFence;
      flush();
      continue;
    }
    if (inFence) continue;
    if (/^#{1,6}\s/.test(raw)) {
      headings += 1;
      flush();
      if (headings >= 2) break;
      continue;
    }
    if (/^\s*(---|\*\*\*|___)\s*$/.test(raw)) {
      flush();
      continue;
    }
    // Before the first prose paragraph, skip callout quotes, badges and link lines.
    if (/^\s*>\s*\[!\w+\]\s*$/.test(raw)) {
      inCallout = true;
      flush();
      continue;
    }
    if (inCallout && /^\s*>/.test(raw)) {
      if (paragraphs.length === 0) continue;
    } else {
      inCallout = false;
    }
    if (
      paragraphs.length === 0 &&
      current.length === 0 &&
      (isBadgeLine(raw) || isLinkLine(raw))
    ) {
      continue;
    }
    if (
      isBadgeLine(raw) ||
      isLinkLine(raw) ||
      /^\s*>\s*\[!\w+\]\s*$/.test(raw)
    ) {
      flush();
      continue;
    }
    const line = stripMarkdown(raw.replace(/^\s*>\s?/, ""));
    if (!line) {
      flush();
      continue;
    }
    current.push(line);
  }
  flush();
  return cutAtSentence(paragraphs.join("\n\n"), max);
}

/** The first prose paragraph under one heading of the README, as plain text, or "". */
function sectionLead(markdown, heading) {
  const lines = String(markdown || "")
    .replace(/\r/g, "")
    .split("\n");
  const start = lines.findIndex(
    (line) =>
      /^#{1,6}\s/.test(line) &&
      stripMarkdown(line.replace(/^#+\s+/, "")) === heading
  );
  if (start < 0) return "";
  const lead = [];
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,6}\s/.test(line)) break;
    if (line.trim()) lead.push(line.trim());
    else if (lead.length) break;
  }
  return stripMarkdown(lead.join(" "));
}

/** The newest release that is neither a draft nor a prerelease, or null. */
function pickRelease(releases, notesMax = NOTES_MAX) {
  const final = (Array.isArray(releases) ? releases : [])
    .filter((r) => r && !r.draft && !r.prerelease)
    .sort(
      (a, b) =>
        Date.parse(b.published_at || b.created_at || 0) -
        Date.parse(a.published_at || a.created_at || 0)
    )[0];
  if (!final) return null;
  return {
    tag: final.tag_name,
    date: String(final.published_at || final.created_at || "").slice(0, 10),
    url: final.html_url,
    notes: cutAtSentence(stripMarkdown(final.body || ""), notesMax)
  };
}

/** The first sentence of a text, or the whole text when it has none. */
function firstSentence(text) {
  const value = String(text || "")
    .replace(/\s+/g, " ")
    .trim();
  const match = /^(.+?[.!?])(?=\s|$)/.exec(value);
  return match ? match[1] : value;
}

/** An ADR's title and the first sentence of its Decision section, or null without both. */
function adrFact(markdown, fileName, baseUrl) {
  const text = String(markdown || "").replace(/\r/g, "");
  const heading = /^#\s+(.+)$/m.exec(text);
  const section = /^##\s+Decision\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/m.exec(
    text
  );
  if (!heading || !section) return null;
  const body = section[1]
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !/^[-*]\s/.test(l) && !/^#/.test(l))
    .join(" ");
  const decision = firstSentence(stripMarkdown(body));
  if (!decision) return null;
  return {
    title: stripMarkdown(heading[1]),
    decision,
    url: `${baseUrl}/${fileName}`
  };
}

/** True when an ADR file name is one this copy must not hold. */
function isExcludedAdr(fileName) {
  return SKIPPED_ADRS.some((pattern) => pattern.test(fileName));
}

/** One repository's record from what the API returned. */
function buildRepo({
  name,
  url,
  commit,
  readAt,
  readme,
  releases,
  adrs,
  section
}) {
  const lead = section ? sectionLead(readme, section) : "";
  return {
    name,
    url,
    commit,
    readAt,
    summary: cutAtSentence(
      [readmeSummary(readme), lead].filter(Boolean).join("\n\n"),
      SUMMARY_MAX
    ),
    latestRelease: pickRelease(releases),
    decisions: adrs || []
  };
}

function headers(token, raw) {
  const result = {
    Accept: raw
      ? "application/vnd.github.raw+json"
      : "application/vnd.github+json",
    "User-Agent": "repo-facts-script",
    "X-GitHub-Api-Version": "2022-11-28"
  };
  if (token) result.Authorization = `Bearer ${token}`;
  return result;
}

async function get(url, token, raw) {
  const response = await fetch(url, { headers: headers(token, raw) });
  if (!response.ok) {
    throw new Error(`GET ${url} answered ${response.status}`);
  }
  return raw ? response.text() : response.json();
}

async function readRepo(repo, token, readAt) {
  const api = `https://api.github.com/repos/${repo.name}`;
  const info = await get(api, token);
  const branch = info.default_branch;
  const head = await get(`${api}/commits/${encodeURIComponent(branch)}`, token);
  const readme = await get(`${api}/readme`, token, true);
  const releases = await get(`${api}/releases?per_page=30`, token);
  let adrs = [];
  if (repo.adrs) {
    const files = await get(
      `${api}/contents/docs/adr?ref=${encodeURIComponent(branch)}`,
      token
    );
    const names = files
      .filter((f) => f.type === "file" && /\.md$/.test(f.name))
      .map((f) => f.name)
      .filter((n) => !isExcludedAdr(n))
      .sort();
    const baseUrl = `${info.html_url}/blob/${branch}/docs/adr`;
    for (const fileName of names) {
      const body = await get(
        `${api}/contents/docs/adr/${fileName}?ref=${encodeURIComponent(branch)}`,
        token,
        true
      );
      const fact = adrFact(body, fileName, baseUrl);
      if (fact) adrs.push(fact);
    }
  }
  return buildRepo({
    name: repo.name,
    url: info.html_url,
    commit: head.sha,
    readAt,
    readme,
    releases,
    adrs,
    section: repo.section
  });
}

async function main(argv, env) {
  const write = argv.includes("--write");
  const token = env.GITHUB_TOKEN || "";
  const readAt = new Date().toISOString().slice(0, 10);
  const repos = [];
  for (const repo of REPOS) {
    repos.push(await readRepo(repo, token, readAt));
  }
  const json = `${JSON.stringify({ readAt, repos }, null, 2)}\n`;
  if (write) {
    fs.writeFileSync(OUTPUT, json);
    console.log(`Wrote ${path.relative(process.cwd(), OUTPUT)}`);
  } else {
    process.stdout.write(json);
  }
}

if (require.main === module) {
  main(process.argv.slice(2), process.env).catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}

module.exports = {
  stripMarkdown,
  isBadgeLine,
  isLinkLine,
  SKIPPED_ADRS,
  cutAtSentence,
  readmeSummary,
  sectionLead,
  pickRelease,
  firstSentence,
  adrFact,
  isExcludedAdr,
  buildRepo,
  SUMMARY_MAX,
  NOTES_MAX
};

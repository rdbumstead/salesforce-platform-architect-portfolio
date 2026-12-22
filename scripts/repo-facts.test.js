// Tests for scripts/repo-facts.js. Run: node --test scripts/repo-facts.test.js
// No network. The inputs are recorded samples under scripts/fixtures/repo-facts.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const facts = require("./repo-facts.js");

const dir = path.join(__dirname, "fixtures", "repo-facts");
const readme = fs.readFileSync(path.join(dir, "readme.md"), "utf8");
const releases = JSON.parse(
  fs.readFileSync(path.join(dir, "releases.json"), "utf8")
);
const adr = fs.readFileSync(path.join(dir, "adr.md"), "utf8");

test("stripMarkdown reduces links and images to text", () => {
  assert.strictEqual(
    facts.stripMarkdown("a [link](https://x.y) and ![alt](a.png) **bold**"),
    "a link and alt bold"
  );
});

test("stripMarkdown leaves no tag behind from nested input", () => {
  const out = facts.stripMarkdown("x <<b>script>alert(1)<</b>/script> y");
  assert.doesNotMatch(out, /[<>]/);
  assert.doesNotMatch(out, /<script/i);
});

test("readmeSummary keeps the opening up to the second heading as plain text", () => {
  const summary = facts.readmeSummary(readme);
  assert.match(
    summary,
    /^The outcome: I built a logosample that shows the pipeline end to end/
  );
  assert.doesNotMatch(
    summary,
    /Live App|Project Status|Documentation|badge|IMPORTANT|TIP|\]\(|code that must not/
  );
  assert.doesNotMatch(summary, /second heading|after the second/);
});

test("readmeSummary keeps a plain quoted tagline", () => {
  const md =
    "# T\n\n[![b](https://e.com/b.svg)](https://e.com)\n\n> **Governance first.**\n\n## Next\n\nNo.";
  assert.strictEqual(facts.readmeSummary(md), "Governance first.");
});

test("sectionLead gives the first paragraph under the heading and nothing after it", () => {
  const md =
    "# T\n\n> **Tagline.**\n\n## Status\n\nA tool written in [Go](https://e.com).\nIt ships as a container.\n\nThe current release is v1.\n\n## Next\n\nNo.";
  assert.strictEqual(
    facts.sectionLead(md, "Status"),
    "A tool written in Go. It ships as a container."
  );
  assert.strictEqual(facts.sectionLead(md, "Missing"), "");
  assert.strictEqual(
    facts.sectionLead("## Status\n## Next\n\nNo.", "Status"),
    ""
  );
});

test("buildRepo adds the section's first paragraph to the tagline when asked", () => {
  const input = {
    name: "a/b",
    url: "https://e.com",
    commit: "c",
    readAt: "2026-12-22",
    readme: "# T\n\nTagline.\n\n## Status\n\nWhat it is.\n\nMore.",
    releases: []
  };
  assert.strictEqual(
    facts.buildRepo({ ...input, section: "Status" }).summary,
    "Tagline.\n\nWhat it is."
  );
  assert.strictEqual(facts.buildRepo(input).summary, "Tagline.");
});

test("readmeSummary stops at the limit on a sentence end", () => {
  const long = `# T\n\n${"One sentence here. ".repeat(200)}`;
  const summary = facts.readmeSummary(long, 100);
  assert.ok(summary.length <= 100);
  assert.ok(summary.endsWith("."));
});

test("cutAtSentence falls back to a word when no sentence ends", () => {
  const cut = facts.cutAtSentence("word ".repeat(50), 12);
  assert.ok(cut.length <= 12);
  assert.ok(!cut.endsWith(" "));
});

test("pickRelease takes the newest final release and cuts the notes", () => {
  const release = facts.pickRelease(releases, 80);
  assert.strictEqual(release.tag, "v1.4.0");
  assert.strictEqual(release.date, "2026-11-20");
  assert.strictEqual(release.url, "https://example.com/releases/v1.4.0");
  assert.ok(release.notes.length <= 80);
  assert.ok(release.notes.endsWith("."));
  assert.doesNotMatch(release.notes, /\]\(/);
});

test("pickRelease gives null when only drafts and prereleases exist", () => {
  assert.strictEqual(facts.pickRelease([releases[0], releases[3]]), null);
  assert.strictEqual(facts.pickRelease([]), null);
  assert.strictEqual(facts.pickRelease(undefined), null);
});

test("adrFact gives the title, the first decision sentence and the url", () => {
  const fact = facts.adrFact(adr, "099-sample.md", "https://example.com/adr");
  assert.deepStrictEqual(fact, {
    title: "ADR-099: Sample Decision",
    decision: "I chose the small option.",
    url: "https://example.com/adr/099-sample.md"
  });
});

test("adrFact gives null when there is no Decision section", () => {
  assert.strictEqual(
    facts.adrFact("# T\n\n## Context\n\nText.", "x.md", "https://e.com"),
    null
  );
});

test("isLinkLine spots link only lines and label then link lines", () => {
  assert.strictEqual(
    facts.isLinkLine("**Live App:** [x](https://e.com), a site"),
    true
  );
  assert.strictEqual(
    facts.isLinkLine("[a](https://a.com) | [b](https://b.com)"),
    true
  );
  assert.strictEqual(
    facts.isLinkLine("I wrote about [this](https://e.com) at length."),
    false
  );
});

test("ADR 016 and 043 are both on the skip list", () => {
  assert.strictEqual(facts.SKIPPED_ADRS.length, 2);
  assert.strictEqual(
    facts.isExcludedAdr("016-cloudflare-worker-as-edge-ai-proxy.md"),
    true
  );
  assert.strictEqual(
    facts.isExcludedAdr("043-provider-router-for-tailored-letters.md"),
    true
  );
});

test("other ADRs are not excluded", () => {
  assert.strictEqual(facts.isExcludedAdr("044-glassops.md"), false);
  assert.strictEqual(facts.isExcludedAdr("004-static.md"), false);
});

test("buildRepo assembles one record", () => {
  const repo = facts.buildRepo({
    name: "o/r",
    url: "https://github.com/o/r",
    commit: "abc",
    readAt: "2026-12-19",
    readme,
    releases,
    adrs: []
  });
  assert.deepStrictEqual(Object.keys(repo), [
    "name",
    "url",
    "commit",
    "readAt",
    "summary",
    "latestRelease",
    "decisions"
  ]);
  assert.strictEqual(repo.latestRelease.tag, "v1.4.0");
  assert.deepStrictEqual(repo.decisions, []);
});

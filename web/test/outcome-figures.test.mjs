import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const lwc = join(root, "packages", "portfolio-site", "main", "default", "lwc");
const guides = join(root, "docs", "guides");
const read = (...parts) => readFileSync(join(...parts), "utf8");

const GUARDRAILS = "06-Guardrails-and-Executable-Governance.md";
const TOKENS = ["governedTotal", "testsPassed", "coverage", "testsDate"];

// Every business outcome line on the site. A new line fails the count until it is classified here.
// BACKED means a figure from a read the site already makes supports the claim as worded.
// SOURCE ONLY means the line stays as approved, and the reason says why.
const REGISTRY = [
  {
    id: "L1",
    cls: "SOURCE ONLY",
    why: "a design claim, and the page claims no result"
  },
  {
    id: "L2",
    cls: "SOURCE ONLY",
    why: "a statement about the client's past, with no data"
  },
  {
    id: "L3",
    cls: "SOURCE ONLY",
    why: "needs an object count of a client org the site does not read"
  },
  { id: "L4", cls: "SOURCE ONLY", why: "a statement about staff familiarity" },
  { id: "L5", cls: "SOURCE ONLY", why: "says where records sit, not how many" },
  {
    id: "L6",
    cls: "SOURCE ONLY",
    why: "a licence fact, and no figure is computed"
  },
  { id: "L7", cls: "SOURCE ONLY", why: "a working practice" },
  {
    id: "L8",
    cls: "SOURCE ONLY",
    why: "a count of cells does not measure server calls or storage"
  },
  {
    id: "L9",
    cls: "SOURCE ONLY",
    why: "feed age does not show behaviour in an outage"
  },
  {
    id: "L10",
    cls: "SOURCE ONLY",
    why: "state counts do not measure the claim"
  },
  {
    id: "L11",
    cls: "SOURCE ONLY",
    why: "dated Lighthouse medians are typed, not a site read"
  },
  {
    id: "L12",
    cls: "BACKED",
    why: "governedTotal from the governance evidence read"
  },
  { id: "L13", cls: "SOURCE ONLY", why: "no figure counts wrong login stops" },
  { id: "L14", cls: "SOURCE ONLY", why: "nothing countable" },
  {
    id: "L15",
    cls: "BACKED",
    why: "latest test count and coverage from the stats read"
  },
  {
    id: "L16",
    cls: "SOURCE ONLY",
    why: "dated Lighthouse medians are typed, not a site read"
  },
  { id: "L17", cls: "SOURCE ONLY", why: "scratch org results are not stored" }
];

function outcomeLabelCount(component) {
  const html = read(lwc, component, `${component}.html`);
  return (html.match(/class="business-outcome-label"/g) || []).length;
}

function stepOutcomeCount() {
  const source = read(
    lwc,
    "businessArchitectureSections",
    "businessArchitectureSections.js"
  );
  const body = source.match(/export const STEP_OUTCOMES = \[([\s\S]*?)\];/)[1];
  return (body.match(/^\s*"/gm) || []).length;
}

function storyDataOutcomeCount() {
  const source = read(lwc, "storyDecisions", "storyData.js");
  let total = 0;
  for (const block of source.matchAll(
    /^\s{4}outcomes: \{([\s\S]*?)^\s{4}\},/gm
  )) {
    total += (block[1].match(/^\s{6}"\d+":/gm) || []).length;
  }
  return total;
}

function whyLines(file) {
  return read(guides, file)
    .split(/\r?\n/)
    .filter((line) => line.startsWith("**Why it matters:**"));
}

function guideWhyLineCount() {
  return readdirSync(guides)
    .filter((name) => name.endsWith(".md"))
    .reduce((sum, name) => sum + whyLines(name).length, 0);
}

const withoutTokens = (text) => text.replace(/\{\w+\}/g, "");

test("every outcome line on the site is classified in the registry", () => {
  const counted =
    outcomeLabelCount("glassopsStory") +
    outcomeLabelCount("pillarBStory") +
    // The Business Architecture sections draw one loop, and pillarAWalkthrough is an old copy kept
    // only until a later deploy deletes it, so it is not counted.
    stepOutcomeCount() +
    storyDataOutcomeCount() +
    guideWhyLineCount();
  assert.equal(
    counted,
    REGISTRY.length,
    "a new outcome line must be classified in REGISTRY before it merges"
  );
  assert.equal(REGISTRY.filter((line) => line.cls === "BACKED").length, 2);
  for (const line of REGISTRY) {
    assert.ok(line.why.length > 0, `${line.id} needs a reason`);
  }
});

test("the registry counts the places the lines live", () => {
  assert.equal(outcomeLabelCount("glassopsStory"), 3);
  assert.equal(outcomeLabelCount("pillarBStory"), 5);
  assert.equal(stepOutcomeCount(), 2);
  assert.equal(storyDataOutcomeCount(), 4);
  assert.equal(guideWhyLineCount(), 3);
});

test("no number is typed in a backed line, its base or its template", () => {
  const html = read(lwc, "glassopsStory", "glassopsStory.html");
  const paragraph = html.match(
    /<p class="business-outcome" data-id="call-outcome">([\s\S]*?)<\/p>/
  )[1];
  assert.ok(paragraph.includes("{governedOutcome}"));
  assert.doesNotMatch(paragraph.replace(/&#\d+;|\{\w+\}/g, ""), /\d/);

  const story = read(lwc, "glassopsStory", "glassopsStory.js");
  const base = story.match(/GOVERNED_OUTCOME_BASE =\s*"([^"]*)"/)[1];
  assert.doesNotMatch(base, /\d/);

  const figures = read(lwc, "outcomeFigures", "outcomeFigures.js");
  const template = figures.match(/GOVERNED_OUTCOME_TEMPLATE =\s*"([^"]*)"/)[1];
  assert.doesNotMatch(withoutTokens(template), /\d/);

  for (const line of whyLines(GUARDRAILS)) {
    assert.doesNotMatch(
      withoutTokens(line).replace(/\[[^\]]*\]\([^)]*\)/g, ""),
      /\d/
    );
  }
});

test("every figure marker in the guides closes, names known tokens and sits on a why line", () => {
  let found = 0;
  for (const name of readdirSync(guides).filter((file) =>
    file.endsWith(".md")
  )) {
    const lines = read(guides, name).split(/\r?\n/);
    lines.forEach((line, index) => {
      const opens = line.split("<!-- figure:").length - 1;
      if (opens === 0) {
        return;
      }
      found += opens;
      const closed = [...line.matchAll(/<!-- figure: ([\s\S]*?) -->/g)];
      assert.equal(
        closed.length,
        opens,
        `${name} line ${index + 1} has an unclosed marker`
      );
      assert.ok(
        line.startsWith("**Why it matters:**"),
        `${name} line ${index + 1} must start with the why it matters label`
      );
      for (const marker of closed) {
        assert.doesNotMatch(
          withoutTokens(marker[1]),
          /\d/,
          "a marker types no number"
        );
        for (const token of marker[1].matchAll(/\{(\w+)\}/g)) {
          assert.ok(
            TOKENS.includes(token[1]),
            `${token[1]} is not a supported token`
          );
        }
      }
    });
  }
  assert.equal(found, 1, "the guardrails doc carries the one marker");
});

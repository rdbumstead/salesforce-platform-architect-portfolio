/**
 * @description       : Guards which case page parts use the open panel look and which keep the
 *                      full box. A story section is open (a label, a heading and text on the
 *                      page). The data model drawing and the next case box keep the box. The
 *                      alternative cards keep their own frame, a fold with its own border.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 12/09/2026
 **/
import { readFileSync } from "fs";
import { join } from "path";

const html = (name) =>
  readFileSync(join(__dirname, "..", "..", name, `${name}.html`), "utf8");

const OPEN = [
  [
    "businessArchitectureSections",
    'class="walkthrough pf-panel pf-panel_open"',
    1
  ],
  ["pillarBStory", 'class="story-section pf-panel pf-panel_open"', 7],
  ["storyDecisions", 'class="extra pf-panel pf-panel_open"', 3],
  ["byTheNumbers", 'class="numbers pf-panel pf-panel_open"', 1],
  ["smartChecklist", 'class="checklist pf-panel pf-panel_open"', 1],
  ["roadmapViewer", 'class="roadmap pf-panel pf-panel_open"', 1],
  ["changelog", 'class="changelog pf-panel pf-panel_open"', 1],
  ["decisionMatrix", 'class="matrix pf-panel pf-panel_open"', 1],
  ["glassopsStory", 'class="story-section pf-panel pf-panel_open"', 3]
];

describe("case page sections use the open panel look", () => {
  it.each(OPEN)("%s opens its section wrappers", (name, wrapper, count) => {
    const text = html(name);
    expect(text.split(wrapper).length - 1).toBe(count);
    // No section wrapper is left as a plain box.
    expect(text).not.toMatch(
      /class="(walkthrough|story-section|extra|numbers|checklist|roadmap|changelog|matrix) pf-panel"/
    );
  });

  it("keeps the box on the data model drawing and the next case box", () => {
    expect(html("schemaVisualizer")).toMatch(/class="erd pf-panel"/);
    expect(html("caseNext")).toMatch(/class="next pf-panel"/);
    expect(html("schemaVisualizer")).not.toMatch(/pf-panel_open/);
    expect(html("caseNext")).not.toMatch(/pf-panel_open/);
  });

  it("keeps the frame of each alternative card", () => {
    const css = readFileSync(
      join(__dirname, "..", "..", "storyDecisions", "storyDecisions.css"),
      "utf8"
    );
    expect(css).toMatch(/\.fold\s*\{[^}]*border: 1px solid var\(--pf-border\)/);
  });
});

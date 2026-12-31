/**
 * @description       : Unit tests for releasePanel: the two runs and their words, the tabs by
 *                      click and by keyboard, the link and its event, that the drill never claims
 *                      a passed step, and that motion runs only when it is allowed.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 12/30/2026
 **/
import { createElement } from "@lwc/engine-dom";
import ReleasePanel, { RUNS } from "c/releasePanel";
import { trackEvent } from "c/analyticsService";

jest.mock(
  "@salesforce/community/basePath",
  () => ({ __esModule: true, default: "/portfolio" }),
  { virtual: true }
);

jest.mock(
  "c/analyticsService",
  () => ({
    __esModule: true,
    trackEvent: jest.fn(),
    EVENTS: { PRODUCT_LINK_FOLLOWED: "product_link_followed" }
  }),
  { virtual: true }
);

const flush = () => Promise.resolve();
const text = (node) => node.textContent.replace(/\s+/g, " ").trim();

function render() {
  const element = createElement("c-release-panel", { is: ReleasePanel });
  document.body.appendChild(element);
  const all = (selector) =>
    Array.from(element.shadowRoot.querySelectorAll(selector));
  return { element, all, tabs: all('[role="tab"]') };
}

describe("c-release-panel", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("opens on the allowed run, with both runs in the page", () => {
    const { all, tabs } = render();
    expect(tabs.map(text)).toEqual(["One it allowed", "One it refused"]);
    expect(tabs.map((tab) => tab.getAttribute("aria-selected"))).toEqual([
      "true",
      "false"
    ]);
    const panels = all('[role="tabpanel"]');
    expect(panels).toHaveLength(2);
    expect(panels.map((panel) => panel.classList.contains("run-on"))).toEqual([
      true,
      false
    ]);
    expect(all('[data-id="verdict"]').map(text)).toEqual([
      "Allowed. The signed permit names this exact change, so nothing else could ship under it.",
      "Refused. A change that deletes something has to say so first. This one didn't, so it stopped here."
    ]);
  });

  it("never shows a passed step on the drill", () => {
    const refused = RUNS.find((run) => run.key === "refused");
    expect(refused.steps.map((step) => step.state)).toEqual([
      "start",
      "refused",
      "stopped"
    ]);
  });

  it("changes run by click", async () => {
    const { all, tabs } = render();
    tabs[1].click();
    await flush();
    expect(tabs[1].getAttribute("aria-selected")).toBe("true");
    expect(tabs.map((tab) => tab.getAttribute("tabindex"))).toEqual([
      "-1",
      "0"
    ]);
    expect(all(".run-on").map((panel) => panel.dataset.key)).toEqual([
      "refused"
    ]);
  });

  it("moves with the arrow keys, Home and End, and leaves other keys alone", async () => {
    const { element, tabs } = render();
    const list = element.shadowRoot.querySelector('[role="tablist"]');
    const press = async (key) => {
      const event = new KeyboardEvent("keydown", { key, cancelable: true });
      list.dispatchEvent(event);
      await flush();
      return event.defaultPrevented;
    };
    const open = () =>
      tabs.findIndex((tab) => tab.getAttribute("aria-selected") === "true");
    for (const [key, index] of [
      ["ArrowRight", 1],
      ["ArrowRight", 0],
      ["ArrowLeft", 1],
      ["ArrowLeft", 0],
      ["End", 1],
      ["Home", 0]
    ]) {
      expect(await press(key)).toBe(true);
      expect(open()).toBe(index);
      expect(element.shadowRoot.activeElement).toBe(tabs[index]);
    }
    expect(await press("a")).toBe(false);
    expect(open()).toBe(0);
  });

  it("links to the GlassOps page and sends one event", () => {
    const [link] = render().all('[data-id="release-link"]');
    expect(link.getAttribute("href")).toBe("/portfolio/glassops");
    link.addEventListener("click", (event) => event.preventDefault());
    link.click();
    expect(trackEvent.mock.calls).toEqual([
      [
        "product_link_followed",
        { product: "glassops", featured: true, place: "hero" }
      ]
    ]);
  });

  it("animates only when motion is allowed", () => {
    const css = require("fs").readFileSync(
      require("path").join(__dirname, "..", "releasePanel.css"),
      "utf8"
    );
    const at = css.indexOf("@media (prefers-reduced-motion: no-preference)");
    expect(css.slice(0, at)).not.toMatch(/animation|transition/);
  });
});

/**
 * @description       : Unit tests for c-footer on the static site, where c/siteHost says
 *                      IS_STATIC. The build leaves the GraphQL probe out on purpose, so the footer
 *                      must not start it. With a live (not recorded) snapshot there is no probe
 *                      element and no GraphQL line once the page is idle, and the other readings
 *                      still show. The copyright line says live readings only for a live snapshot.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 11/09/2026
 **/
import { createElement } from "@lwc/engine-dom";
import Footer from "c/footer";
import getSystemSnapshot from "@salesforce/apex/FooterController.getSystemSnapshot";

jest.mock(
  "@salesforce/apex/FooterController.getLinks",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/FooterController.getSystemSnapshot",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/community/basePath",
  () => ({ __esModule: true, default: "" }),
  { virtual: true }
);
jest.mock("c/siteHost", () => {
  const actual = jest.requireActual("c/siteHost");
  return { ...actual, IS_STATIC: true };
});

const flushPromises = () => new Promise((resolve) => process.nextTick(resolve));

describe("c-footer on the static site", () => {
  let idleCallbacks;

  beforeEach(() => {
    idleCallbacks = [];
    window.requestIdleCallback = jest.fn((callback) => {
      idleCallbacks.push(callback);
      return idleCallbacks.length;
    });
    window.cancelIdleCallback = jest.fn();
    getSystemSnapshot.mockResolvedValue({
      cpuTimeMs: 12,
      cpuTimeLimitMs: 10000,
      soqlQueries: 3,
      soqlQueryLimit: 100,
      providers: [],
      aiRequestsToday: 7
    });
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    delete window.requestIdleCallback;
    delete window.cancelIdleCallback;
    jest.clearAllMocks();
  });

  it("starts no GraphQL probe and shows no GraphQL line on a live snapshot", async () => {
    const element = createElement("c-footer", { is: Footer });
    document.body.appendChild(element);
    idleCallbacks.splice(0).forEach((callback) => callback());
    for (let i = 0; i < 6; i++) {
      await flushPromises();
    }

    const root = element.shadowRoot;
    expect(getSystemSnapshot).toHaveBeenCalledTimes(1);
    root.querySelector('button[data-key="limits"]').click();
    await flushPromises();
    expect(root.querySelector('[data-id="limit"]')).not.toBeNull();
    expect(root.querySelector('[data-id="graphql-probe"]')).toBeNull();
    expect(root.querySelector('[data-id="graphql"]')).toBeNull();
    expect(root.querySelector('button[data-key="platform"]')).toBeNull();
    expect(root.querySelector(".chips.chips--six")).toBeNull();
    expect(root.querySelector('[data-id="metrics"]').textContent).not.toMatch(
      /GraphQL/
    );
  });

  describe("the copyright line", () => {
    const year = new Date().getFullYear();
    const SHORT = `© ${year} Ryan Bumstead. Built from my Salesforce org.`;
    const LIVE = `© ${year} Ryan Bumstead. Built from my Salesforce org, with live readings below.`;

    async function rendered() {
      const element = createElement("c-footer", { is: Footer });
      document.body.appendChild(element);
      const before = element.shadowRoot.querySelector(
        '[data-id="copyright"]'
      ).textContent;
      idleCallbacks.splice(0).forEach((callback) => callback());
      for (let i = 0; i < 6; i++) {
        await flushPromises();
      }
      return {
        before,
        line: element.shadowRoot.querySelector('[data-id="copyright"]'),
        head: element.shadowRoot.querySelector('[data-id="metrics-head"]')
      };
    }

    it("keeps the short form until a live snapshot arrives, then says live readings in one text node", async () => {
      const { before, line, head } = await rendered();
      expect(before).toBe(SHORT);
      expect(line.textContent).toBe(LIVE);
      expect(line.childNodes).toHaveLength(1);
      expect(head).toBeNull();
    });

    it("keeps the short form and the capture label for a recorded snapshot", async () => {
      getSystemSnapshot.mockResolvedValue({
        recorded: true,
        recordedAt: "2026-11-01T12:00:00.000Z",
        orgQuotas: []
      });
      const { line, head } = await rendered();
      expect(line.textContent).toBe(SHORT);
      expect(head.textContent).toMatch(/^\s*From Salesforce · captured /);
    });

    it("keeps the short form for the sample snapshot of a preview build", async () => {
      getSystemSnapshot.mockResolvedValue({
        recorded: true,
        recordedAt: "2026-11-01T12:00:00.000Z",
        sample: true,
        orgQuotas: []
      });
      const { line, head } = await rendered();
      expect(line.textContent).toBe(SHORT);
      expect(head.textContent.trim()).toBe(
        "Sample readings for this preview build, not from Salesforce"
      );
    });

    it("keeps the short form when the read fails or is unavailable", async () => {
      getSystemSnapshot.mockRejectedValue({
        status: 503,
        body: { message: "unavailable" }
      });
      const { line, head } = await rendered();
      expect(line.textContent).toBe(SHORT);
      expect(head).toBeNull();
    });
  });
});

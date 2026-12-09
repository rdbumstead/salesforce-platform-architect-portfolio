/**
 * @description       : Unit tests for c-ask-bubble. fetch and the Turnstile helper are mocked.
 *                      The tests cover nothing rendering with the switch off, on the Salesforce
 *                      site or when /ask cannot be read, the dialog's name, focus moving in and
 *                      back, Escape, Tab wrapping, a chat start and its next turn, the fallback
 *                      sentence with its contact link, a restart, the chat surviving a page
 *                      change, and the button docking, floating only in a wide margin and
 *                      scrolling clear of the header and the tour bar when reached by Tab.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 12/07/2026
 **/
import { createElement } from "@lwc/engine-dom";
import AskBubble, {
  askState,
  CHAT_KEY,
  COPY,
  START_DELAY_MS,
  STATE_KEY
} from "c/askBubble";
import { turnstileToken } from "../turnstile";

let mockStaticHost = true;
jest.mock("c/siteHost", () => {
  const actual = jest.requireActual("c/siteHost");
  return {
    ...actual,
    get IS_STATIC() {
      return mockStaticHost;
    }
  };
});

jest.mock(
  "@salesforce/community/basePath",
  () => ({ __esModule: true, default: "" }),
  { virtual: true }
);

jest.mock("../turnstile", () => ({
  turnstileToken: jest.fn(() => Promise.resolve("turnstile-token"))
}));

const flush = async (times = 6) => {
  for (let i = 0; i < times; i += 1) {
    await Promise.resolve();
  }
};

function reply(body, status = 200) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body)
  });
}

/** A fetch that answers GET /ask with the state and each POST with the next queued answer. */
function mockFetch(state = "on", answers = []) {
  const queue = [...answers];
  global.fetch = jest.fn((url, init = {}) => {
    if (!init.method || init.method === "GET") return reply({ state });
    const next = queue.shift() || { body: { reply: "Fine." } };
    return reply(next.body, next.status || 200);
  });
  return global.fetch;
}

function posts() {
  return global.fetch.mock.calls
    .filter(([, init]) => init && init.method === "POST")
    .map(([, init]) => JSON.parse(init.body));
}

async function create(props = {}) {
  const element = createElement("c-ask-bubble", { is: AskBubble });
  Object.assign(element, props);
  document.body.appendChild(element);
  // The bubble reads the switch only after a short settle delay.
  expect(global.fetch ? global.fetch.mock.calls.length : 0).toBe(0);
  jest.advanceTimersByTime(START_DELAY_MS);
  await flush();
  return element;
}

const $ = (element, selector) => element.shadowRoot.querySelector(selector);
const $$ = (element, selector) =>
  Array.from(element.shadowRoot.querySelectorAll(selector));

async function open(element) {
  $(element, ".ask-button").click();
  await flush();
}

async function askQuestion(element, text) {
  const box = $(element, ".question");
  box.value = text;
  box.dispatchEvent(new CustomEvent("input"));
  await flush(1);
  $(element, "form").dispatchEvent(
    new CustomEvent("submit", { cancelable: true })
  );
  await flush(12);
}

beforeAll(() => {
  // jsdom has no modal dialog, so showModal and close set the open state by hand.
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute("open");
  };
});

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ["queueMicrotask", "nextTick"] });
  mockStaticHost = true;
  window.sessionStorage.clear();
  turnstileToken.mockClear();
});

afterEach(() => {
  jest.useRealTimers();
  while (document.body.firstChild) {
    document.body.removeChild(document.body.firstChild);
  }
  delete global.fetch;
});

describe("c-ask-bubble", () => {
  it("renders nothing with the switch off", async () => {
    mockFetch("off");
    const element = await create();
    expect(element.shadowRoot.childNodes.length).toBe(0);
    expect(global.fetch).toHaveBeenCalledWith(
      "/ask",
      expect.objectContaining({ headers: { Accept: "application/json" } })
    );
  });

  it("renders nothing and asks nothing on the Salesforce site", async () => {
    mockStaticHost = false;
    mockFetch("on");
    const element = await create();
    expect(element.shadowRoot.childNodes.length).toBe(0);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("reads off when /ask cannot be read, and keeps a reading for the visit", async () => {
    global.fetch = jest.fn(() => Promise.reject(new Error("offline")));
    expect(await askState()).toBe(false);
    window.sessionStorage.clear();
    mockFetch("on");
    expect(await askState(global.fetch, 1000)).toBe(true);
    expect(JSON.parse(window.sessionStorage.getItem(STATE_KEY)).state).toBe(
      "on"
    );
    expect(await askState(global.fetch, 2000)).toBe(true);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it("shows a named button that opens a labelled modal dialog with the AI disclosure", async () => {
    mockFetch("on");
    const element = await create();
    const button = $(element, ".ask-button");
    expect(button.textContent.trim()).toBe(COPY.button);
    expect(button.getAttribute("aria-label")).toContain(COPY.button);
    expect(button.getAttribute("aria-haspopup")).toBe("dialog");
    await open(element);
    const dialog = $(element, "dialog");
    expect(dialog.hasAttribute("open")).toBe(true);
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect($(element, ".dialog-heading").textContent).toBe(COPY.heading);
    expect($(element, ".intro").textContent).toMatch(/AI agent/);
    expect($(element, ".log").getAttribute("role")).toBe("log");
    expect($(element, ".log").getAttribute("aria-live")).toBe("polite");
    expect(element.shadowRoot.activeElement).toBe($(element, ".question"));
  });

  it("closes on Escape and on the browser's cancel, returning focus to the button", async () => {
    mockFetch("on");
    const element = await create();
    await open(element);
    $(element, "dialog").dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
    );
    await flush();
    expect($(element, "dialog").hasAttribute("open")).toBe(false);
    expect(element.shadowRoot.activeElement).toBe($(element, ".ask-button"));
    await open(element);
    $(element, "dialog").dispatchEvent(
      new CustomEvent("cancel", { cancelable: true })
    );
    await flush();
    expect($(element, "dialog").hasAttribute("open")).toBe(false);
    expect(element.shadowRoot.activeElement).toBe($(element, ".ask-button"));
  });

  it("keeps Tab inside the dialog", async () => {
    mockFetch("on");
    const element = await create();
    await open(element);
    const close = $(element, ".close-button");
    const question = $(element, ".question");
    close.focus();
    $(element, "dialog").dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Tab",
        shiftKey: true,
        bubbles: true
      })
    );
    // Send is disabled while the box is empty, so the question box is the last stop.
    expect(element.shadowRoot.activeElement).toBe(question);
    $(element, "dialog").dispatchEvent(
      new KeyboardEvent("keydown", { key: "Tab", bubbles: true })
    );
    expect(element.shadowRoot.activeElement).toBe(close);
  });

  it("starts a chat with a Turnstile token, then continues it with the handle", async () => {
    mockFetch("on", [
      {
        body: {
          handle: "11111111-2222-3333-4444-555555555555",
          reply: "I built GlassOps.",
          turnsLeft: 7
        }
      },
      { body: { reply: "In 2025.", turnsLeft: 2 } }
    ]);
    const element = await create();
    await open(element);
    await askQuestion(element, "  What did you build?  ");
    await askQuestion(element, "When?");
    expect(posts()).toEqual([
      {
        action: "start",
        turnstileToken: "turnstile-token",
        text: "What did you build?"
      },
      {
        action: "send",
        handle: "11111111-2222-3333-4444-555555555555",
        text: "When?"
      }
    ]);
    expect(turnstileToken).toHaveBeenCalledTimes(1);
    const texts = $$(element, ".msg .text").map((node) => node.textContent);
    expect(texts).toEqual([
      "What did you build?",
      "I built GlassOps.",
      "When?",
      "In 2025."
    ]);
    expect($$(element, ".msg .who").map((node) => node.textContent)).toEqual([
      COPY.you,
      COPY.agent,
      COPY.you,
      COPY.agent
    ]);
    expect($(element, ".note").textContent).toBe(COPY.turnsLeft(2));
  });

  it("shows the fallback sentence with a link to my contact page", async () => {
    mockFetch("on", [
      { status: 429, body: { fallback: true, reason: "limit" } }
    ]);
    const element = await create();
    await open(element);
    await askQuestion(element, "Hi");
    const last = $$(element, ".msg_agent .text").pop();
    expect(last.textContent).toBe(
      `${COPY.fallbackBefore}${COPY.fallbackLink}${COPY.fallbackAfter}`
    );
    expect(last.querySelector("a").getAttribute("href")).toBe("/contact");
  });

  it("shows the fallback when the Turnstile check gives no token, and sends nothing", async () => {
    mockFetch("on");
    turnstileToken.mockImplementationOnce(() => Promise.resolve(null));
    const element = await create();
    await open(element);
    await askQuestion(element, "Hi");
    expect(posts()).toEqual([]);
    expect($$(element, ".msg_agent a").length).toBe(1);
  });

  it("starts a new chat when the edge says the old one ended", async () => {
    window.sessionStorage.setItem(
      CHAT_KEY,
      JSON.stringify({
        handle: "11111111-2222-3333-4444-555555555555",
        turnsLeft: 3,
        messages: [{ who: "you", text: "Earlier" }]
      })
    );
    mockFetch("on", [
      { status: 409, body: { restart: true } },
      {
        body: {
          handle: "99999999-2222-3333-4444-555555555555",
          reply: "Hello again.",
          turnsLeft: 7
        }
      }
    ]);
    const element = await create();
    await open(element);
    expect($$(element, ".msg .text")[0].textContent).toBe("Earlier");
    await askQuestion(element, "Still there?");
    expect(posts().map((body) => body.action)).toEqual(["send", "start"]);
    expect($$(element, ".msg .text").pop().textContent).toBe("Hello again.");
    const saved = JSON.parse(window.sessionStorage.getItem(CHAT_KEY));
    expect(saved.handle).toBe("99999999-2222-3333-4444-555555555555");
    expect(saved.messages.length).toBe(3);
  });

  it("New chat ends the chat at the edge and clears it", async () => {
    mockFetch("on", [
      {
        body: {
          handle: "11111111-2222-3333-4444-555555555555",
          reply: "Hi.",
          turnsLeft: 7
        }
      },
      { body: { ended: true } }
    ]);
    const element = await create();
    await open(element);
    await askQuestion(element, "Hi");
    $(element, ".new-chat-button").click();
    await flush();
    expect(posts().pop()).toEqual({
      action: "end",
      handle: "11111111-2222-3333-4444-555555555555"
    });
    expect($$(element, ".msg").length).toBe(0);
    expect(window.sessionStorage.getItem(CHAT_KEY)).toBeNull();
  });

  /** A content column whose right edge leaves the given margin, and a dock at a given bottom. */
  function placeParts(element, { margin, dockBottom }) {
    const content = document.createElement("div");
    content.className = "region-content";
    content.getBoundingClientRect = () => ({
      right: window.innerWidth - margin
    });
    document.body.appendChild(content);
    $(element, ".ask-dock").getBoundingClientRect = () => ({
      bottom: dockBottom()
    });
    return content;
  }

  async function scrolled() {
    window.dispatchEvent(new CustomEvent("scroll"));
    jest.advanceTimersByTime(50);
    await flush();
  }

  it("docks the button in its own strip when there is no margin beside the content", async () => {
    mockFetch("on");
    const element = await create({ bottomSpace: 72 });
    placeParts(element, { margin: 0, dockBottom: () => 5000 });
    await scrolled();
    const button = $(element, ".ask-dock .ask-button");
    expect(button).not.toBeNull();
    expect(button.className).toBe("ask-button");
    expect(button.getAttribute("style") || "").toBe("");
  });

  it("floats in a wide margin until the dock is on screen, above the tour bar", async () => {
    mockFetch("on");
    const element = await create({ bottomSpace: 72 });
    let dockBottom = 5000;
    const content = placeParts(element, {
      margin: 100,
      dockBottom: () => dockBottom
    });
    await scrolled();
    const button = $(element, ".ask-button");
    expect(button.className).toContain("ask-button_float");
    expect(button.getAttribute("style")).toContain("calc(88px");
    // The dock reaches the bottom of the screen above the tour bar, so the button settles there.
    dockBottom = window.innerHeight - 72;
    await scrolled();
    expect(button.className).toBe("ask-button");
    expect(button.getAttribute("style") || "").toBe("");
    // A margin narrower than the round button never floats it.
    content.getBoundingClientRect = () => ({
      right: window.innerWidth - 60
    });
    dockBottom = 5000;
    await scrolled();
    expect(button.className).toBe("ask-button");
  });

  it("scrolls a docked button reached by Tab clear of the tour bar and the header", async () => {
    mockFetch("on");
    const element = await create({ bottomSpace: 72 });
    placeParts(element, { margin: 0, dockBottom: () => 5000 });
    await scrolled();
    window.scrollBy = jest.fn();
    const button = $(element, ".ask-button");
    button.getBoundingClientRect = () => ({
      top: window.innerHeight - 60,
      bottom: window.innerHeight - 12
    });
    button.dispatchEvent(new CustomEvent("focus"));
    jest.advanceTimersByTime(50);
    expect(window.scrollBy).toHaveBeenCalledWith(0, 72 + 16 - 12);
    const header = document.createElement("header");
    header.getBoundingClientRect = () => ({ bottom: 64 });
    document.body.appendChild(header);
    button.getBoundingClientRect = () => ({ top: 40, bottom: 88 });
    button.dispatchEvent(new CustomEvent("focus"));
    jest.advanceTimersByTime(50);
    expect(window.scrollBy).toHaveBeenLastCalledWith(0, 40 - 80);
  });
});

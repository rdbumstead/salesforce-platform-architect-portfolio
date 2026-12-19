/**
 * @description       : Unit tests for c-ask-bubble. fetch and the Turnstile helper are mocked.
 *                      The tests cover nothing rendering with the switch off, on the Salesforce
 *                      site or when /ask cannot be read, the dialog's name, focus moving in and
 *                      back, Escape, Tab wrapping, a chat start and its next turn, the fallback
 *                      sentence with its contact link, a restart, the chat surviving a page
 *                      change, the button floating at every size with no space of its own in
 *                      the page, and the question pills that send a common question. They also
 *                      cover the failed person check with its own message and Try again, the
 *                      agent's voice in every message under its label, the conversation
 *                      scrolling to the newest question when an answer arrives, focus resting
 *                      on the conversation on a touch screen, and the panel fitting the space a
 *                      phone keyboard leaves.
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
  SCROLL_PAD,
  SHOW_AFTER_SCROLL,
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

/** Makes the page a touch screen, or not, for the code that asks through matchMedia. */
function touch(on) {
  window.matchMedia = jest.fn((query) => ({
    matches: on && query === "(pointer: coarse)",
    media: query
  }));
}

/** A stand-in for the browser's visual viewport that records who is listening. */
function fakeViewport(values) {
  const listeners = {};
  window.visualViewport = {
    scale: 1,
    offsetTop: 0,
    ...values,
    addEventListener: jest.fn((type, fn) => {
      listeners[type] = fn;
    }),
    removeEventListener: jest.fn((type) => {
      delete listeners[type];
    })
  };
  return listeners;
}

afterEach(() => {
  jest.useRealTimers();
  window.scrollY = 0;
  delete window.matchMedia;
  delete window.visualViewport;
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
    // The conversation is the one part that scrolls, so it is named and can take focus.
    const body = $(element, ".body");
    expect(body.getAttribute("role")).toBe("group");
    expect(body.getAttribute("aria-label")).toBe(COPY.conversation);
    expect(body.getAttribute("tabindex")).toBe("0");
    expect(body.contains($(element, ".intro"))).toBe(true);
    expect(body.contains($(element, ".log"))).toBe(true);
    expect(body.contains($(element, ".suggestions"))).toBe(true);
    // The waiting line is still a status for screen readers, and an empty note takes no row.
    expect($(element, ".status").getAttribute("role")).toBe("status");
    expect($(element, ".note").className).toBe("note note_empty");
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
    expect($(element, ".note").className).toBe("note");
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
    // The words are the agent's, so they name me in the third person.
    expect(last.textContent).toBe(
      "I can't answer right now. You can reach Ryan through his contact page."
    );
    expect(last.querySelector("a").getAttribute("href")).toBe("/contact");
    expect($(element, ".retry-button")).toBeNull();
  });

  it("says the person check did not pass when there is no token, sends nothing, and tries again", async () => {
    mockFetch("on", [
      {
        body: {
          handle: "11111111-2222-3333-4444-555555555555",
          reply: "Hello.",
          turnsLeft: 7
        }
      }
    ]);
    turnstileToken.mockImplementationOnce(() => Promise.resolve(null));
    const element = await create();
    await open(element);
    await askQuestion(element, "Hi");
    expect(posts()).toEqual([]);
    const failed = $$(element, ".msg_agent .text").pop();
    expect(failed.textContent).toBe(
      "I couldn't confirm you're a person, so your question didn't go through. Try again, or reach Ryan through his contact page."
    );
    expect(failed.querySelector("a").getAttribute("href")).toBe("/contact");
    const retry = $(element, ".retry-button");
    expect(retry.textContent.trim()).toBe(COPY.retry);
    expect(retry.getAttribute("type")).toBe("button");
    retry.click();
    await flush(12);
    // The same question goes out once the check passes, and it shows only once.
    expect(posts()).toEqual([
      { action: "start", turnstileToken: "turnstile-token", text: "Hi" }
    ]);
    expect($$(element, ".msg .text").map((node) => node.textContent)).toEqual([
      "Hi",
      "Hello."
    ]);
    expect($(element, ".retry-button")).toBeNull();
    expect(element.shadowRoot.activeElement).toBe($(element, ".question"));
  });

  it("shows the check message when the edge refuses the token, and only the newest one can be tried again", async () => {
    mockFetch("on", [
      { status: 400, body: { fallback: true, reason: "check" } },
      { status: 503, body: { fallback: true, reason: "check" } }
    ]);
    const element = await create();
    await open(element);
    await askQuestion(element, "Hi");
    expect($$(element, ".retry-button").length).toBe(1);
    await askQuestion(element, "Again");
    expect(posts().map((body) => body.action)).toEqual(["start", "start"]);
    expect($$(element, ".msg_agent .text").length).toBe(2);
    expect($$(element, ".retry-button").length).toBe(1);
    const saved = JSON.parse(window.sessionStorage.getItem(CHAT_KEY));
    expect(saved.messages.map((entry) => entry.kind)).toEqual([
      "",
      "check",
      "",
      "check"
    ]);
  });

  it("still shows the contact page message for a chat saved before message kinds", async () => {
    window.sessionStorage.setItem(
      CHAT_KEY,
      JSON.stringify({
        handle: null,
        turnsLeft: null,
        messages: [
          { who: "you", text: "Earlier" },
          { who: "agent", text: "", fallback: true }
        ]
      })
    );
    mockFetch("on");
    const element = await create();
    await open(element);
    expect($$(element, ".msg_agent .text").pop().textContent).toBe(
      `${COPY.fallbackBefore}${COPY.fallbackLink}${COPY.fallbackAfter}`
    );
  });

  it("shows a waiting message while a question is out, hidden from the live region", async () => {
    let answer;
    global.fetch = jest.fn((url, init = {}) => {
      if (!init.method || init.method === "GET") return reply({ state: "on" });
      return new Promise((resolve) => {
        answer = () =>
          resolve({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ reply: "Done.", turnsLeft: 5 })
          });
      });
    });
    const element = await create();
    await open(element);
    await askQuestion(element, "Hi");
    const waiting = $(element, ".msg_wait");
    expect(waiting.getAttribute("aria-hidden")).toBe("true");
    expect(waiting.querySelector(".text").textContent).toBe(COPY.waiting);
    expect($(element, ".status").textContent.trim()).toBe(COPY.waiting);
    answer();
    await flush(12);
    expect($(element, ".msg_wait")).toBeNull();
    expect($(element, ".status").textContent.trim()).toBe("");
  });

  it("scrolls the conversation to the newest question when an answer arrives", async () => {
    mockFetch("on", [
      {
        body: {
          handle: "11111111-2222-3333-4444-555555555555",
          reply: "A long answer.",
          turnsLeft: 7
        }
      }
    ]);
    const element = await create();
    await open(element);
    const body = $(element, ".body");
    // An empty chat opens at its top.
    expect(body.scrollTop).toBe(0);
    body.getBoundingClientRect = () => ({ top: 100 });
    const rect = jest
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function top() {
        return { top: this.classList.contains("msg_you") ? 340 : 0 };
      });
    await askQuestion(element, "Hi");
    rect.mockRestore();
    // The question sat 240 below the top of the conversation, so that is how far it moves,
    // less the room kept above the label.
    expect(body.scrollTop).toBe(240 - SCROLL_PAD);
  });

  it("rests focus on the conversation on a touch screen, so no keyboard covers the chat", async () => {
    touch(true);
    mockFetch("on", [
      {
        body: {
          handle: "11111111-2222-3333-4444-555555555555",
          reply: "Hello.",
          turnsLeft: 7
        }
      }
    ]);
    const element = await create();
    await open(element);
    expect(element.shadowRoot.activeElement).toBe($(element, ".body"));
    $$(element, ".suggestion")[0].click();
    await flush(12);
    expect(element.shadowRoot.activeElement).toBe($(element, ".body"));
    $(element, ".question").focus();
    await askQuestion(element, "And then?");
    expect(element.shadowRoot.activeElement).toBe($(element, ".body"));
  });

  it("fits the panel to the space a phone keyboard leaves, and stops watching when closed", async () => {
    const listeners = fakeViewport({ height: 700, offsetTop: 0 });
    mockFetch("on");
    const element = await create();
    await open(element);
    const dialog = $(element, "dialog");
    expect(dialog.getAttribute("style")).toBe(
      "--ask-top: 0px; --ask-height: 700px;"
    );
    expect(dialog.className).toBe("dialog");
    expect($(element, ".question").getAttribute("placeholder")).toBeFalsy();
    // The keyboard comes up: less height, and the browser has moved the view down the page.
    window.visualViewport.height = 372.4;
    window.visualViewport.offsetTop = 118.6;
    listeners.resize();
    await flush();
    expect(dialog.getAttribute("style")).toBe(
      "--ask-top: 119px; --ask-height: 372px;"
    );
    expect(dialog.className).toBe("dialog dialog_short");
    expect($(element, ".question").getAttribute("placeholder")).toBe(
      COPY.label
    );
    // A zoomed page is left alone.
    window.visualViewport.scale = 2;
    listeners.scroll();
    await flush();
    expect(dialog.getAttribute("style")).toBeFalsy();
    $(element, ".close-button").click();
    await flush();
    expect(window.visualViewport.removeEventListener).toHaveBeenCalledTimes(2);
    expect(listeners).toEqual({});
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

  it("floats the button at every size and takes no space in the page", async () => {
    mockFetch("on");
    const element = await create();
    const button = $(element, ".ask-button");
    // At the top of the page the stylesheet may hide it on a phone, so it carries the marker.
    expect(button.className).toBe("ask-button ask-button_top");
    expect(button.getAttribute("style")).toContain("calc(16px");
    // Nothing wraps the button, so only the fixed button and the dialog are rendered.
    expect($(element, ".ask-dock")).toBeNull();
    expect(
      Array.from(element.shadowRoot.children).map((node) => node.tagName)
    ).toEqual(["BUTTON", "DIALOG"]);
  });

  /** Moves the page to a scroll position and lets the next frame run. */
  async function scrollTo(y) {
    window.scrollY = y;
    window.dispatchEvent(new CustomEvent("scroll"));
    jest.advanceTimersByTime(50);
    await flush();
  }

  it("keeps the button off the first screen until the page has scrolled, then shows it", async () => {
    mockFetch("on");
    const element = await create();
    expect($(element, ".ask-button").className).toContain("ask-button_top");
    await scrollTo(SHOW_AFTER_SCROLL - 1);
    expect($(element, ".ask-button").className).toContain("ask-button_top");
    await scrollTo(SHOW_AFTER_SCROLL);
    expect($(element, ".ask-button").className).toBe("ask-button");
    await scrollTo(0);
    expect($(element, ".ask-button").className).toContain("ask-button_top");
  });

  it("shows the button at once when the page opens already scrolled", async () => {
    window.scrollY = 500;
    mockFetch("on");
    const element = await create();
    expect($(element, ".ask-button").className).toBe("ask-button");
  });

  it("keeps the button while it has focus or the chat is open, and gives focus back to it", async () => {
    mockFetch("on");
    const element = await create();
    const button = $(element, ".ask-button");
    button.dispatchEvent(new CustomEvent("focus"));
    await flush();
    expect(button.className).toBe("ask-button");
    button.dispatchEvent(new CustomEvent("blur"));
    await flush();
    expect(button.className).toContain("ask-button_top");
    await open(element);
    expect(button.className).toBe("ask-button");
    // Hidden buttons cannot take focus, so closing gives it back once the button has shown.
    const focus = jest.fn();
    button.focus = focus;
    $(element, ".close-button").click();
    await flush();
    expect(button.className).toBe("ask-button");
    expect(focus).toHaveBeenCalledTimes(2);
  });

  it("stops listening for scrolls when it leaves the page", async () => {
    mockFetch("on");
    const added = jest.spyOn(window, "addEventListener");
    const removed = jest.spyOn(window, "removeEventListener");
    const element = await create();
    const handler = added.mock.calls.find(([type]) => type === "scroll")[1];
    document.body.removeChild(element);
    expect(removed).toHaveBeenCalledWith("scroll", handler, { passive: true });
    added.mockRestore();
    removed.mockRestore();
  });

  it("lifts the floating button above the phone tour bar", async () => {
    mockFetch("on");
    const element = await create({ bottomSpace: 72 });
    expect($(element, ".ask-button").getAttribute("style")).toContain(
      "calc(88px"
    );
    element.bottomSpace = 0;
    await flush();
    expect($(element, ".ask-button").getAttribute("style")).toContain(
      "calc(16px"
    );
  });

  it("offers the common questions as pills in an empty chat", async () => {
    mockFetch("on");
    const element = await create();
    await open(element);
    const group = $(element, ".suggestions");
    expect(group.getAttribute("role")).toBe("group");
    expect(group.getAttribute("aria-label")).toBe(COPY.suggestionsLabel);
    const pills = $$(element, ".suggestion");
    expect(pills.map((pill) => pill.textContent.trim())).toEqual(
      COPY.suggestions
    );
    pills.forEach((pill) => expect(pill.getAttribute("type")).toBe("button"));
  });

  it("sends a pill's question, hides the pills, and brings them back for a new chat", async () => {
    mockFetch("on", [
      {
        body: {
          handle: "11111111-2222-3333-4444-555555555555",
          reply: "Seven of them.",
          turnsLeft: 7
        }
      },
      { body: { ended: true } }
    ]);
    const element = await create();
    await open(element);
    $$(element, ".suggestion")[1].click();
    await flush(12);
    expect(posts()).toEqual([
      {
        action: "start",
        turnstileToken: "turnstile-token",
        text: COPY.suggestions[1]
      }
    ]);
    expect($$(element, ".msg .text").map((node) => node.textContent)).toEqual([
      COPY.suggestions[1],
      "Seven of them."
    ]);
    expect($(element, ".suggestions")).toBeNull();
    expect(element.shadowRoot.activeElement).toBe($(element, ".question"));
    $(element, ".new-chat-button").click();
    await flush();
    expect($$(element, ".suggestion").length).toBe(COPY.suggestions.length);
  });

  it("keeps the pills away from a chat restored with messages", async () => {
    window.sessionStorage.setItem(
      CHAT_KEY,
      JSON.stringify({
        handle: "11111111-2222-3333-4444-555555555555",
        turnsLeft: 3,
        messages: [{ who: "you", text: "Earlier" }]
      })
    );
    mockFetch("on");
    const element = await create();
    await open(element);
    expect($(element, ".suggestions")).toBeNull();
  });
});

describe("c-ask-bubble agent reply formatting", () => {
  /** Opens a chat whose last message is the agent's, given as a saved chat. */
  async function showReply(text, who = "agent") {
    window.sessionStorage.setItem(
      CHAT_KEY,
      JSON.stringify({ handle: null, turnsLeft: 3, messages: [{ who, text }] })
    );
    mockFetch("on");
    const element = await create();
    await open(element);
    return element;
  }
  const body = (element) => $(element, ".msg .text");

  it("draws a paragraph as one p element", async () => {
    const element = await showReply("Ryan builds on Salesforce.");
    const paras = $$(element, ".msg .text p");
    expect(paras.length).toBe(1);
    expect(paras[0].textContent).toBe("Ryan builds on Salesforce.");
    expect($(element, ".msg .text ul")).toBeNull();
  });

  it("splits paragraphs on a blank line", async () => {
    const element = await showReply("First.\n\nSecond.");
    expect($$(element, ".msg .text p").map((p) => p.textContent)).toEqual([
      "First.",
      "Second."
    ]);
  });

  it("draws dash and star lines as a real bullet list", async () => {
    const element = await showReply("Two things:\n- One\n* Two");
    const list = $(element, ".msg .text ul");
    expect(list).not.toBeNull();
    expect(
      Array.from(list.querySelectorAll("li")).map((li) => li.textContent)
    ).toEqual(["One", "Two"]);
    expect($(element, ".msg .text p").textContent).toBe("Two things:");
  });

  it("draws numbered lines as a real ordered list", async () => {
    const element = await showReply("Steps:\n1. Open it\n2. Ask it\n10. Done");
    const list = $(element, ".msg .text ol");
    expect(list).not.toBeNull();
    expect(
      Array.from(list.querySelectorAll("li")).map((li) => li.textContent)
    ).toEqual(["Open it", "Ask it", "Done"]);
  });

  it("starts a new list when the marker kind changes", async () => {
    const element = await showReply("- a\n1. b\n- c");
    expect($$(element, ".msg .text ul").length).toBe(2);
    expect($$(element, ".msg .text ol").length).toBe(1);
  });

  it("draws bold as a strong element", async () => {
    const element = await showReply(
      "- **GlassOps** is mine\nAnd **bold** here."
    );
    expect($$(element, ".msg .text strong").map((s) => s.textContent)).toEqual([
      "GlassOps",
      "bold"
    ]);
    expect(body(element).textContent).toBe("GlassOps is mineAnd bold here.");
  });

  it("draws a link to an allowed https host as an anchor", async () => {
    const element = await showReply(
      "See [my site](https://ryanbumstead.com/projects) and [code](https://github.com/rdbumstead) and [me](https://www.linkedin.com/in/x)."
    );
    const anchors = $$(element, ".msg .text a");
    expect(anchors.map((a) => a.getAttribute("href"))).toEqual([
      "https://ryanbumstead.com/projects",
      "https://github.com/rdbumstead",
      "https://www.linkedin.com/in/x"
    ]);
    expect(anchors[0].getAttribute("rel")).toBe("noopener noreferrer");
    expect(anchors.map((a) => a.textContent)).toEqual([
      "my site",
      "code",
      "me"
    ]);
  });

  it("shows a link to a host outside the allowlist as plain text", async () => {
    const element = await showReply(
      "Try [this](https://evil.example.com/x) or [that](https://github.com.evil.io/y) or [tricky](https://ryanbumstead.com@evil.io/)."
    );
    expect($(element, ".msg .text a")).toBeNull();
    expect(body(element).textContent).toBe("Try this or that or tricky.");
  });

  it("shows javascript:, http: and other scheme links as plain text", async () => {
    const element = await showReply(
      "[a](javascript:alert(1)) [b](http://github.com/x) [c](data:text/html,hi) [d](//github.com/x) [e](/contact)"
    );
    expect($(element, ".msg .text a")).toBeNull();
    expect(body(element).textContent).toContain("a");
    expect(body(element).textContent).not.toContain("javascript");
  });

  describe("bare https addresses", () => {
    const rel = "noopener noreferrer";

    it("links an allowed address in brackets and keeps the brackets as text", async () => {
      const element = await showReply(
        'Latest Release: "v1.8.0" (https://github.com/glassops-platform/glassops/releases/tag/v1.8.0)'
      );
      const anchors = $$(element, ".msg .text a");
      expect(anchors.length).toBe(1);
      expect(anchors[0].getAttribute("href")).toBe(
        "https://github.com/glassops-platform/glassops/releases/tag/v1.8.0"
      );
      expect(anchors[0].textContent).toBe(
        "https://github.com/glassops-platform/glassops/releases/tag/v1.8.0"
      );
      expect(anchors[0].getAttribute("target")).toBe("_blank");
      expect(anchors[0].getAttribute("rel")).toBe(rel);
      expect(body(element).textContent).toBe(
        'Latest Release: "v1.8.0" (https://github.com/glassops-platform/glassops/releases/tag/v1.8.0)'
      );
    });

    it("leaves a closing full stop outside the link", async () => {
      const element = await showReply("See https://ryanbumstead.com/projects.");
      const anchors = $$(element, ".msg .text a");
      expect(anchors.length).toBe(1);
      expect(anchors[0].textContent).toBe("https://ryanbumstead.com/projects");
      expect(anchors[0].getAttribute("href")).toBe(
        "https://ryanbumstead.com/projects"
      );
      expect(body(element).textContent).toBe(
        "See https://ryanbumstead.com/projects."
      );
    });

    it("links an address at the end of a bullet line", async () => {
      const element = await showReply(
        "- Code: https://github.com/rdbumstead\n- Done"
      );
      const anchors = $$(element, ".msg .text li a");
      expect(anchors.length).toBe(1);
      expect(anchors[0].getAttribute("href")).toBe(
        "https://github.com/rdbumstead"
      );
      expect(anchors[0].getAttribute("rel")).toBe(rel);
    });

    it("links two addresses in one line", async () => {
      const element = await showReply(
        "Site https://ryanbumstead.com, code https://github.com/rdbumstead!"
      );
      const anchors = $$(element, ".msg .text a");
      expect(anchors.map((a) => a.getAttribute("href"))).toEqual([
        "https://ryanbumstead.com/",
        "https://github.com/rdbumstead"
      ]);
      expect(anchors.map((a) => a.textContent)).toEqual([
        "https://ryanbumstead.com",
        "https://github.com/rdbumstead"
      ]);
      expect(body(element).textContent).toBe(
        "Site https://ryanbumstead.com, code https://github.com/rdbumstead!"
      );
    });

    it("keeps a closing bracket that has an opener inside the address", async () => {
      const element = await showReply(
        "(https://github.com/a/b_(c)) and https://github.com/x?q=(1)."
      );
      expect($$(element, ".msg .text a").map((a) => a.textContent)).toEqual([
        "https://github.com/a/b_(c)",
        "https://github.com/x?q=(1)"
      ]);
    });

    it("leaves an address on a host outside the allowlist as text", async () => {
      const element = await showReply(
        "Try https://evil.example.com/x or https://github.com.evil.io/y"
      );
      expect($(element, ".msg .text a")).toBeNull();
      expect(body(element).textContent).toBe(
        "Try https://evil.example.com/x or https://github.com.evil.io/y"
      );
    });

    it("never links an http: address", async () => {
      const element = await showReply(
        "Old http://github.com/x and javascript:alert(1) and data:text/html,hi"
      );
      expect($(element, ".msg .text a")).toBeNull();
      expect(body(element).textContent).toBe(
        "Old http://github.com/x and javascript:alert(1) and data:text/html,hi"
      );
    });

    it("leaves an address with a port or user info as text", async () => {
      const element = await showReply(
        "https://github.com:8443/x and https://user:pw@github.com/x and https://ryanbumstead.com@evil.io/"
      );
      expect($(element, ".msg .text a")).toBeNull();
      expect(body(element).textContent).toBe(
        "https://github.com:8443/x and https://user:pw@github.com/x and https://ryanbumstead.com@evil.io/"
      );
    });

    it("keeps a markdown link whose text is an address as one link", async () => {
      const element = await showReply(
        "[https://github.com/a](https://github.com/b) and [https://github.com/c](http://evil.io/)"
      );
      const anchors = $$(element, ".msg .text a");
      expect(anchors.length).toBe(1);
      expect(anchors[0].getAttribute("href")).toBe("https://github.com/b");
      expect(anchors[0].textContent).toBe("https://github.com/a");
      expect(body(element).textContent).toBe(
        "https://github.com/a and https://github.com/c"
      );
    });

    it("does not let markup next to an address become an element", async () => {
      const element = await showReply(
        "<script>alert(1)</script>https://github.com/x<script>"
      );
      expect($(element, ".msg .text script")).toBeNull();
      const anchors = $$(element, ".msg .text a");
      expect(anchors.length).toBe(1);
      expect(anchors[0].getAttribute("href")).toBe("https://github.com/x");
      expect(body(element).textContent).toBe(
        "<script>alert(1)</script>https://github.com/x<script>"
      );
    });
  });

  it("keeps broken markdown as plain text", async () => {
    const element = await showReply(
      "An **unclosed bold and a [broken](link.\n- **also open"
    );
    expect($(element, ".msg .text strong")).toBeNull();
    expect($(element, ".msg .text a")).toBeNull();
    expect(body(element).textContent).toBe(
      "An **unclosed bold and a [broken](link.**also open"
    );
  });

  it("flattens nested list markers into plain item text", async () => {
    const element = await showReply("- top\n  - nested\n    * deeper\n- - odd");
    expect($$(element, ".msg .text ul").length).toBe(1);
    expect($$(element, ".msg .text li").map((li) => li.textContent)).toEqual([
      "top",
      "nested",
      "deeper",
      "- odd"
    ]);
    expect($(element, ".msg .text ul ul")).toBeNull();
  });

  it("shows headings, tables, code fences and HTML as plain text", async () => {
    const text =
      "# Heading\n| a | b |\n```js\nlet x = 1;\n```\n<script>alert(1)</script> <b>x</b> <img src=x onerror=alert(1)>";
    const element = await showReply(text);
    expect($(element, ".msg .text h1")).toBeNull();
    expect($(element, ".msg .text table")).toBeNull();
    expect($(element, ".msg .text pre")).toBeNull();
    expect($(element, ".msg .text script")).toBeNull();
    expect($(element, ".msg .text img")).toBeNull();
    expect($(element, ".msg .text b")).toBeNull();
    expect(body(element).textContent).toContain("<script>alert(1)</script>");
    expect(body(element).textContent).toContain("# Heading");
  });

  it("leaves the visitor's own words as plain text", async () => {
    const element = await showReply(
      "- **hi** [x](https://github.com/y)\n1. no",
      "you"
    );
    const text = $(element, ".msg_you .text");
    expect(text.tagName).toBe("SPAN");
    expect(text.querySelector("ul, ol, strong, a")).toBeNull();
    expect(text.textContent).toBe("- **hi** [x](https://github.com/y)\n1. no");
  });
});

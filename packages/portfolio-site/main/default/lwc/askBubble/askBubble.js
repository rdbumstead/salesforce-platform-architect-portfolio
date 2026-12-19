/**
 * @description       : The Ask bubble. A button fixed to the bottom right corner of every page
 *                      opens a chat with my portfolio agent in a native modal dialog. Answers
 *                      come from /ask, the site's edge function, which checks Turnstile, holds
 *                      the daily caps and talks to the agent.
 *
 *                      Nothing renders until /ask says the switch is on, so with the switch off
 *                      the page is exactly what it was. The bubble runs on the static site only.
 *                      On the Salesforce site it renders nothing, because /ask lives on the
 *                      static host.
 *
 *                      The dialog is a real modal: focus moves to the question box when it
 *                      opens, Tab stays inside, Escape and Close shut it and put focus back on
 *                      the button. Answers land in a log region, so a screen reader reads each
 *                      one as it arrives. The chat survives a move to another page for the rest
 *                      of the visit, in session storage.
 *
 *                      The button floats at every screen size: a round button fixed to the
 *                      bottom right corner, above the phone tour bar. It takes no space in the
 *                      page, so the page is the same height with the switch on as with it off.
 *                      At the very end of a page it sits over the corner of the footer. On a
 *                      phone it stays out of sight until the page has scrolled a little, so it
 *                      never sits over the first screen's text. It is gone from the tab order
 *                      and from assistive technology while hidden, and it stays while it has
 *                      focus or the chat is open, so focus always has a place to come back to.
 *
 *                      An empty chat offers a few common questions as pills. A click on one
 *                      sends it, the same as typing it and pressing Send.
 *
 *                      Everything under the Agent label is the agent speaking, so it names me
 *                      in the third person, the same as its answers do. A failed person check
 *                      gets its own message with a Try again button, because the visitor can
 *                      fix that and cannot fix an outage.
 *
 *                      On a phone the panel fills the part of the screen the keyboard leaves
 *                      free, read from the visual viewport, and the header and the form stay
 *                      put while the conversation scrolls between them. On a touch screen
 *                      focus rests on the conversation, not the question box, so the keyboard
 *                      comes up only when the visitor taps the box. When an answer arrives the
 *                      conversation shows the question from its label down.
 *
 *                      An agent answer is drawn as paragraphs, bullet lists and numbered lists,
 *                      with bold and a few safe links, by replyFormat.js. A visitor's own words
 *                      stay plain text.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/07/2026
 **/
import { LightningElement, api } from "lwc";
import basePath from "@salesforce/community/basePath";
import { IS_STATIC } from "c/siteHost";
import { contactHref } from "c/contactCall";
import { turnstileToken } from "./turnstile";
import { parseReply } from "./replyFormat";

export const ASK_PATH = "/ask";
export const STATE_KEY = "portfolio-ask-state";
export const CHAT_KEY = "portfolio-ask-chat";
export const STATE_TTL_MS = 10 * 60 * 1000;
export const MAX_CHARS = 500;
export const GAP = 16;
export const START_DELAY_MS = 400;
/**
 * On a phone the closed button waits until the page has scrolled this far, so the first screen
 * is clear of it. The Back to top arrow also waits for a scroll, and both listen the same way.
 */
export const SHOW_AFTER_SCROLL = 24;
/** Below this much visible height the form takes its compact shape. */
export const SHORT_HEIGHT = 480;
/** Room kept above a question when the conversation scrolls to it. */
export const SCROLL_PAD = 4;

export const COPY = {
  button: "Ask",
  buttonName: "Ask the portfolio agent",
  heading: "Ask about Ryan's work",
  conversation: "Conversation",
  intro:
    "Answers come from an AI agent that reads Ryan's portfolio data. It can get things wrong, so the pages themselves are the record.",
  label: "Your question",
  suggestionsLabel: "Questions you can ask",
  suggestions: [
    "Tell me about Ryan",
    "Which Salesforce certifications does Ryan hold?",
    "What projects has Ryan built?",
    "How can I contact Ryan?"
  ],
  send: "Send",
  close: "Close",
  newChat: "New chat",
  waiting: "Waiting for an answer",
  you: "You",
  agent: "Agent",
  fallbackBefore: "I can't answer right now. You can reach Ryan through his ",
  fallbackLink: "contact page",
  fallbackAfter: ".",
  checkBefore:
    "I couldn't confirm you're a person, so your question didn't go through. Try again, or reach Ryan through his ",
  retry: "Try again",
  restart: "That chat ended. Your next question starts a new one.",
  full: "This chat is full. Your next question starts a new one.",
  turnsLeft(count) {
    return count === 1
      ? "1 question left in this chat."
      : `${count} questions left in this chat.`;
  }
};

function storage() {
  try {
    return typeof window !== "undefined" ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

function readStored(key) {
  const store = storage();
  if (!store) return null;
  try {
    return JSON.parse(store.getItem(key));
  } catch {
    return null;
  }
}

function writeStored(key, value) {
  const store = storage();
  if (!store) return;
  try {
    if (value === null) store.removeItem(key);
    else store.setItem(key, JSON.stringify(value));
  } catch {
    // A full or blocked storage only costs the chat surviving a page change.
  }
}

/**
 * Whether the switch is on. A reading is kept for STATE_TTL_MS, so most pages of a visit ask
 * the edge nothing. Any failure reads off.
 */
export function askState(
  doFetch = (...args) => fetch(...args),
  now = Date.now()
) {
  const kept = readStored(STATE_KEY);
  if (kept && typeof kept.at === "number" && now - kept.at < STATE_TTL_MS)
    return Promise.resolve(kept.state === "on");
  return doFetch(`${basePath || ""}${ASK_PATH}`, {
    headers: { Accept: "application/json" }
  })
    .then((response) => (response.ok ? response.json() : null))
    .then((body) => {
      const state = body && body.state === "on" ? "on" : "off";
      writeStored(STATE_KEY, { state, at: now });
      return state === "on";
    })
    .catch(() => false);
}

/** True on a touch screen, where focus in a text box brings up a keyboard over the panel. */
function touchScreen() {
  try {
    return (
      typeof window.matchMedia === "function" &&
      window.matchMedia("(pointer: coarse)").matches
    );
  } catch {
    return false;
  }
}

let counter = 0;
function nextKey() {
  counter += 1;
  return `m${counter}`;
}

export default class AskBubble extends LightningElement {
  /** The tour bar's height on a phone, from the layout, so the button sits above it. */
  @api bottomSpace = 0;

  enabled = false;
  isOpen = false;
  busy = false;
  question = "";
  messages = [];
  handle = null;
  turnsLeft = null;
  note = "";
  focusOnRender;
  viewportStyle = "";
  short = false;
  copy = COPY;
  /** True once the page has scrolled past the first screen's worth of quiet. */
  scrolled = false;
  /** True while the button has focus or the chat is open, so it is never hidden from focus. */
  held = false;

  /**
   * The switch is read once the page has had a moment to settle, so the request never competes
   * with the page's own first loads.
   */
  connectedCallback() {
    if (!IS_STATIC) return;
    this.restoreChat();
    const begin = () => {
      this._startTimer = null;
      askState().then((on) => {
        if (!this._connected) return;
        this.enabled = on;
      });
    };
    this._connected = true;
    this._startTimer = setTimeout(begin, START_DELAY_MS);
    this.watchScroll(true);
  }

  disconnectedCallback() {
    this._connected = false;
    this.watchViewport(false);
    this.watchScroll(false);
    if (this._startTimer) {
      clearTimeout(this._startTimer);
      this._startTimer = null;
    }
  }

  // ---- position -------------------------------------------------------------------------

  /** Listens to the page scrolling, one frame at a time, the way the Back to top arrow does. */
  watchScroll(on) {
    if (typeof window === "undefined") return;
    if (!this._onScroll) {
      this._onScroll = () => {
        if (this._scrollFrame) return;
        const schedule =
          typeof window.requestAnimationFrame === "function"
            ? window.requestAnimationFrame.bind(window)
            : (run) => setTimeout(run, 16);
        this._scrollFrame = schedule(() => {
          this._scrollFrame = null;
          this.updateScroll();
        });
      };
    }
    const verb = on ? "addEventListener" : "removeEventListener";
    window[verb]("scroll", this._onScroll, { passive: true });
    if (on) this.updateScroll();
  }

  updateScroll() {
    const y = window.scrollY || window.pageYOffset || 0;
    const scrolled = y >= SHOW_AFTER_SCROLL;
    if (scrolled !== this.scrolled) this.scrolled = scrolled;
  }

  /** The class that lets the stylesheet hide the closed button on a phone's first screen. */
  get buttonClass() {
    return this.scrolled || this.held || this.isOpen
      ? "ask-button"
      : "ask-button ask-button_top";
  }

  handleButtonFocus() {
    this.held = true;
  }

  handleButtonBlur() {
    this.held = false;
  }

  /** The phone tour bar's height, from the layout. */
  get tourSpace() {
    const space = Number(this.bottomSpace);
    return Number.isFinite(space) && space > 0 ? space : 0;
  }

  /** The button is fixed to the bottom of the screen, lifted above the phone tour bar. */
  get buttonStyle() {
    return `bottom: calc(${GAP + this.tourSpace}px + env(safe-area-inset-bottom, 0px));`;
  }

  /**
   * The part of the screen that can be seen, which a phone keyboard makes shorter without
   * telling the page's own layout. The dialog reads these as its top and height when it fills
   * the screen. A zoomed page is left alone, so a visitor can still zoom in on the chat.
   */
  fitViewport() {
    const view = typeof window !== "undefined" ? window.visualViewport : null;
    const zoomed = view && Math.abs((view.scale || 1) - 1) > 0.01;
    const height = view && !zoomed ? view.height : window.innerHeight;
    this.short = Number.isFinite(height) && height < SHORT_HEIGHT;
    this.viewportStyle =
      view && !zoomed
        ? `--ask-top: ${Math.max(0, Math.round(view.offsetTop))}px; --ask-height: ${Math.round(view.height)}px;`
        : "";
  }

  watchViewport(on) {
    if (typeof window === "undefined") return;
    if (!this._fit) this._fit = () => this.fitViewport();
    const view = window.visualViewport;
    const verb = on ? "addEventListener" : "removeEventListener";
    if (on === Boolean(this._watching)) return;
    this._watching = on;
    window[verb]("resize", this._fit);
    if (view && typeof view[verb] === "function") {
      view[verb]("resize", this._fit);
      view[verb]("scroll", this._fit);
    }
  }

  get dialogClass() {
    return this.short ? "dialog dialog_short" : "dialog";
  }

  /** The compact form hides its label, so the box says what it is for. */
  get questionHint() {
    return this.short ? COPY.label : "";
  }

  /** Where focus rests inside the dialog: the question box, or the conversation on a touch screen. */
  get restingFocus() {
    return touchScreen() ? ".body" : ".question";
  }

  // ---- chat state -----------------------------------------------------------------------

  restoreChat() {
    const saved = readStored(CHAT_KEY);
    if (!saved || !Array.isArray(saved.messages)) return;
    this.messages = saved.messages
      .filter((entry) => entry && typeof entry.text === "string")
      .map(({ who, text, kind, fallback }) => ({
        key: nextKey(),
        who,
        text,
        // A chat saved before kinds existed marked its fallback with a flag.
        kind: kind || (fallback ? "fallback" : "")
      }));
    this.handle = typeof saved.handle === "string" ? saved.handle : null;
    this.turnsLeft = Number.isInteger(saved.turnsLeft) ? saved.turnsLeft : null;
  }

  saveChat() {
    writeStored(CHAT_KEY, {
      handle: this.handle,
      turnsLeft: this.turnsLeft,
      messages: this.messages.map(({ who, text, kind }) => ({
        who,
        text,
        kind
      }))
    });
  }

  /** kind is "" for words, "fallback" for the contact page message, "check" for a failed check. */
  add(who, text, kind = "") {
    this.messages = [...this.messages, { key: nextKey(), who, text, kind }];
  }

  get shownMessages() {
    const last = this.messages.length - 1;
    return this.messages.map((entry, index) => ({
      ...entry,
      isYou: entry.who === "you",
      isFallback: entry.kind === "fallback",
      isCheck: entry.kind === "check",
      // An agent answer is drawn as blocks. A visitor's words stay plain text.
      isReply: entry.who !== "you" && !entry.kind,
      blocks: entry.who !== "you" && !entry.kind ? parseReply(entry.text) : [],
      // Only the newest message can be tried again, and not while a question is out.
      canRetry: entry.kind === "check" && index === last && !this.busy,
      className: entry.who === "you" ? "msg msg_you" : "msg msg_agent",
      label: entry.who === "you" ? COPY.you : COPY.agent
    }));
  }

  get hasMessages() {
    return this.messages.length > 0;
  }

  /** The common questions, offered only while the chat is empty. */
  get suggestions() {
    return COPY.suggestions.map((text, index) => ({ key: `s${index}`, text }));
  }

  get showSuggestions() {
    return !this.hasMessages && !this.busy;
  }

  get contactUrl() {
    return contactHref();
  }

  get noteText() {
    if (this.note) return this.note;
    if (this.turnsLeft === 0) return COPY.full;
    if (Number.isInteger(this.turnsLeft) && this.turnsLeft <= 3)
      return COPY.turnsLeft(this.turnsLeft);
    return "";
  }

  /** An empty note takes no row, so the box and the buttons sit one even gap apart. */
  get noteClass() {
    return this.noteText ? "note" : "note note_empty";
  }

  get sendDisabled() {
    return this.busy || !this.question.trim();
  }

  get charsLeft() {
    return MAX_CHARS - this.question.length;
  }

  // ---- dialog ---------------------------------------------------------------------------

  /** The dialog is always in the template, so opening and closing move focus here, not on render. */
  handleOpen() {
    this.isOpen = true;
    this.fitViewport();
    this.watchViewport(true);
    this.showDialog();
    // An empty chat opens at its top. A chat with messages opens on its newest question.
    if (this.hasMessages) this.scrollBody("question");
    this.focusNow(this.restingFocus);
  }

  handleClose() {
    // isOpen goes false first, so the focusout that close() fires is not pulled back.
    this.isOpen = false;
    this.held = true;
    this.watchViewport(false);
    const dialog = this.template.querySelector("dialog");
    if (dialog && dialog.open && typeof dialog.close === "function")
      dialog.close();
    this.focusNow(".ask-button");
    // A button still hidden cannot take focus yet, so it is given focus once it shows.
    const button = this.template.querySelector(".ask-button");
    if (button && this.template.activeElement !== button)
      this.focusOnRender = ".ask-button";
  }

  focusNow(selector) {
    const target = this.template.querySelector(selector);
    if (target) target.focus();
  }

  /** The browser's own Escape on a modal dialog: close it my way so focus returns. */
  handleCancel(event) {
    event.preventDefault();
    this.handleClose();
  }

  /** A click on the dialog element itself, outside its panel, is a click on the backdrop. */
  handleDialogClick(event) {
    if (event.target === event.currentTarget) this.handleClose();
  }

  showDialog() {
    const dialog = this.template.querySelector("dialog");
    if (!dialog || dialog.open) return;
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
  }

  /**
   * Moves the conversation. "end" shows the newest message. "question" puts the newest
   * question at the top, label first, so an answer longer than the space is read from its
   * start and a short one still shows whole.
   */
  scrollBody(where) {
    const body = this.template.querySelector(".body");
    if (!body) return;
    const asked = Array.from(this.template.querySelectorAll(".msg_you")).pop();
    if (where === "question" && asked) {
      const gap =
        asked.getBoundingClientRect().top - body.getBoundingClientRect().top;
      body.scrollTop = Math.max(0, body.scrollTop + gap - SCROLL_PAD);
      return;
    }
    body.scrollTop = body.scrollHeight;
  }

  renderedCallback() {
    if (this.isOpen && this._scroll) {
      const where = this._scroll;
      this._scroll = null;
      this.scrollBody(where);
    }
    if (!this.focusOnRender) return;
    const target = this.template.querySelector(this.focusOnRender);
    this.focusOnRender = undefined;
    if (target) target.focus();
  }

  /** Catches focus leaving the open dialog by a route the key handler cannot see. */
  handleDialogFocusOut(event) {
    const dialog = this.template.querySelector("dialog");
    const next = event.relatedTarget;
    if (!this.isOpen || !dialog || (next && dialog.contains(next))) return;
    // Focus moving into the Turnstile frame is still inside the dialog.
    if (!next) return;
    const first = this.template.querySelector(".close-button");
    if (first) first.focus();
  }

  /** Escape closes. Tab and Shift+Tab wrap between the first and last stops. */
  handleDialogKeydown(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      this.handleClose();
      return;
    }
    if (event.key !== "Tab") return;
    const stops = Array.from(
      this.template.querySelectorAll(
        ".dialog-panel button:not([disabled]), .dialog-panel a[href], .dialog-panel textarea, .body"
      )
    );
    if (!stops.length) return;
    const first = stops[0];
    const last = stops[stops.length - 1];
    const active = this.template.activeElement;
    if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  // ---- asking ---------------------------------------------------------------------------

  handleInput(event) {
    this.question = String(event.target.value || "").slice(0, MAX_CHARS);
  }

  /** Enter sends, Shift+Enter starts a new line. */
  handleQuestionKeydown(event) {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      this.ask();
    }
  }

  handleSubmit(event) {
    event.preventDefault();
    this.ask();
  }

  /** A pill sends its question. Focus moves first, because the pills then go away. */
  handleSuggestion(event) {
    if (this.busy) return;
    const text = event.currentTarget.dataset.question;
    if (!text) return;
    this.focusNow(this.restingFocus);
    this.question = text;
    this.ask();
  }

  /**
   * Try again after a failed check: the message goes and the same question is sent again,
   * without a second copy of it in the conversation. Focus moves first, because the button
   * goes with the message.
   */
  handleRetry() {
    if (this.busy) return;
    const last = this.messages[this.messages.length - 1];
    if (!last || last.kind !== "check") return;
    const asked = [...this.messages]
      .reverse()
      .find((entry) => entry.who === "you");
    if (!asked) return;
    this.focusNow(this.restingFocus);
    this.messages = this.messages.slice(0, -1);
    this.run(asked.text);
  }

  post(body) {
    return fetch(`${basePath || ""}${ASK_PATH}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json"
      },
      body: JSON.stringify(body)
    }).then((response) =>
      response
        .json()
        .catch(() => ({}))
        .then((payload) => ({
          status: response.status,
          payload: payload || {}
        }))
    );
  }

  async ask() {
    const text = this.question.replace(/\s+/g, " ").trim();
    if (!text || this.busy) return;
    this.question = "";
    const box = this.template.querySelector(".question");
    if (box) box.value = "";
    this.add("you", text);
    // On a touch screen focus leaves the box, so the keyboard gets out of the answer's way.
    if (touchScreen()) this.focusNow(".body");
    await this.run(text);
  }

  /** Sends one question that is already in the conversation and shows what comes back. */
  async run(text) {
    this.busy = true;
    this.note = "";
    this._scroll = "end";
    try {
      const reply = await this.request(text);
      this.receive(reply);
    } catch {
      this.add("agent", "", "fallback");
    }
    this.busy = false;
    this._scroll = "question";
    this.focusOnRender = this.restingFocus;
    this.saveChat();
  }

  async request(text) {
    if (this.handle && this.turnsLeft !== 0) {
      const sent = await this.post({
        action: "send",
        handle: this.handle,
        text
      });
      if (!sent.payload.restart) return sent;
      this.handle = null;
    }
    this.handle = null;
    const holder = this.template.querySelector(".check-holder");
    const token = await turnstileToken(holder);
    if (!token)
      return { status: 400, payload: { fallback: true, reason: "check" } };
    return this.post({ action: "start", turnstileToken: token, text });
  }

  receive({ status, payload }) {
    if (payload.handle) this.handle = payload.handle;
    if (Number.isInteger(payload.turnsLeft)) this.turnsLeft = payload.turnsLeft;
    if (status === 200 && typeof payload.reply === "string" && payload.reply) {
      this.add("agent", payload.reply);
      return;
    }
    if (payload.reason === "check") {
      this.add("agent", "", "check");
      return;
    }
    if (payload.restart) {
      this.handle = null;
      this.turnsLeft = null;
      this.note = COPY.restart;
    }
    this.add("agent", "", "fallback");
  }

  handleNewChat() {
    const handle = this.handle;
    this.handle = null;
    this.turnsLeft = null;
    this.note = "";
    this.messages = [];
    writeStored(CHAT_KEY, null);
    this.focusOnRender = this.restingFocus;
    if (handle) this.post({ action: "end", handle }).catch(() => undefined);
  }
}

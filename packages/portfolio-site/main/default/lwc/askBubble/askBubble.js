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
 *                      The button lifts above the footer when the footer scrolls into view and
 *                      above the tour bar when the layout reports its height, so it never sits
 *                      on top of either.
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

export const ASK_PATH = "/ask";
export const STATE_KEY = "portfolio-ask-state";
export const CHAT_KEY = "portfolio-ask-chat";
export const STATE_TTL_MS = 10 * 60 * 1000;
export const MAX_CHARS = 500;
export const GAP = 16;
export const START_DELAY_MS = 400;

export const COPY = {
  button: "Ask",
  buttonName: "Ask my portfolio agent",
  heading: "Ask about my work",
  conversation: "Conversation",
  intro:
    "Answers come from an AI agent that reads my portfolio data. It can get things wrong, so the pages themselves are the record.",
  label: "Your question",
  send: "Send",
  close: "Close",
  newChat: "New chat",
  waiting: "Waiting for an answer",
  you: "You",
  agent: "Agent",
  fallbackBefore: "I can't answer here right now. Please reach me through my ",
  fallbackLink: "contact page",
  fallbackAfter: ".",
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
  footerLift = 0;
  focusOnRender;
  copy = COPY;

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
        if (on) this.watchFooter();
      });
    };
    this._connected = true;
    this._startTimer = setTimeout(begin, START_DELAY_MS);
  }

  disconnectedCallback() {
    this._connected = false;
    if (this._startTimer) {
      clearTimeout(this._startTimer);
      this._startTimer = null;
    }
    if (this._onScroll) {
      window.removeEventListener("scroll", this._onScroll);
      window.removeEventListener("resize", this._onScroll);
      this._onScroll = null;
    }
  }

  // ---- position -------------------------------------------------------------------------

  /** The footer region of the layout this bubble sits in, or null. */
  footerElement() {
    const root = this.template.host && this.template.host.getRootNode();
    return root && typeof root.querySelector === "function"
      ? root.querySelector(".region-footer")
      : null;
  }

  watchFooter() {
    if (typeof window === "undefined" || this._onScroll) return;
    let queued = false;
    this._onScroll = () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        this.measureFooter();
      });
    };
    window.addEventListener("scroll", this._onScroll, { passive: true });
    window.addEventListener("resize", this._onScroll, { passive: true });
    this.measureFooter();
  }

  measureFooter() {
    const footer = this.footerElement();
    if (!footer) return;
    const top = footer.getBoundingClientRect().top;
    const lift = Math.max(0, Math.ceil(window.innerHeight - top));
    if (lift !== this.footerLift) this.footerLift = lift;
  }

  get buttonStyle() {
    const space = Number(this.bottomSpace);
    const lift = Math.max(
      this.footerLift,
      Number.isFinite(space) && space > 0 ? space : 0
    );
    return `bottom: calc(${GAP + lift}px + env(safe-area-inset-bottom, 0px));`;
  }

  // ---- chat state -----------------------------------------------------------------------

  restoreChat() {
    const saved = readStored(CHAT_KEY);
    if (!saved || !Array.isArray(saved.messages)) return;
    this.messages = saved.messages
      .filter((entry) => entry && typeof entry.text === "string")
      .map((entry) => ({ ...entry, key: nextKey() }));
    this.handle = typeof saved.handle === "string" ? saved.handle : null;
    this.turnsLeft = Number.isInteger(saved.turnsLeft) ? saved.turnsLeft : null;
  }

  saveChat() {
    writeStored(CHAT_KEY, {
      handle: this.handle,
      turnsLeft: this.turnsLeft,
      messages: this.messages.map(({ who, text, fallback }) => ({
        who,
        text,
        fallback
      }))
    });
  }

  add(who, text, fallback = false) {
    this.messages = [...this.messages, { key: nextKey(), who, text, fallback }];
  }

  get shownMessages() {
    return this.messages.map((entry) => ({
      ...entry,
      isYou: entry.who === "you",
      className: entry.who === "you" ? "msg msg_you" : "msg msg_agent",
      label: entry.who === "you" ? COPY.you : COPY.agent
    }));
  }

  get hasMessages() {
    return this.messages.length > 0;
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
    this.showDialog();
    const log = this.template.querySelector(".log");
    if (log) log.scrollTop = log.scrollHeight;
    this.focusNow(".question");
  }

  handleClose() {
    // isOpen goes false first, so the focusout that close() fires is not pulled back.
    this.isOpen = false;
    const dialog = this.template.querySelector("dialog");
    if (dialog && dialog.open && typeof dialog.close === "function")
      dialog.close();
    this.focusNow(".ask-button");
  }

  focusNow(selector) {
    const target = this.template.querySelector(selector);
    if (target) target.focus();
  }

  /** The browser's own Escape on a modal dialog: close it our way so focus returns. */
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

  renderedCallback() {
    if (this.isOpen && this._scrollLog) {
      this._scrollLog = false;
      const log = this.template.querySelector(".log");
      if (log) log.scrollTop = log.scrollHeight;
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
        ".dialog-panel button:not([disabled]), .dialog-panel a[href], .dialog-panel textarea, .log"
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
    this.busy = true;
    this.note = "";
    this.question = "";
    const box = this.template.querySelector(".question");
    if (box) box.value = "";
    this.add("you", text);
    this._scrollLog = true;
    try {
      const reply = await this.request(text);
      this.receive(reply);
    } catch {
      this.add("agent", "", true);
    }
    this.busy = false;
    this._scrollLog = true;
    this.focusOnRender = ".question";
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
    if (!token) return { status: 400, payload: { fallback: true } };
    return this.post({ action: "start", turnstileToken: token, text });
  }

  receive({ status, payload }) {
    if (payload.handle) this.handle = payload.handle;
    if (Number.isInteger(payload.turnsLeft)) this.turnsLeft = payload.turnsLeft;
    if (status === 200 && typeof payload.reply === "string" && payload.reply) {
      this.add("agent", payload.reply);
      return;
    }
    if (payload.restart) {
      this.handle = null;
      this.turnsLeft = null;
      this.note = COPY.restart;
    }
    this.add("agent", "", true);
  }

  handleNewChat() {
    const handle = this.handle;
    this.handle = null;
    this.turnsLeft = null;
    this.note = "";
    this.messages = [];
    writeStored(CHAT_KEY, null);
    this.focusOnRender = ".question";
    if (handle) this.post({ action: "end", handle }).catch(() => undefined);
  }
}

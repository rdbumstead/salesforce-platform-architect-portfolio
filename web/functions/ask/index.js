/**
 * /ask, the edge side of the Ask bubble.
 *
 * GET answers { state: "on" } only when everything a question needs is set, and otherwise
 * { state: "off" }. The bubble renders nothing unless it reads on. POST takes one of three
 * actions:
 *
 *   { action: "start", turnstileToken, text }  checks Turnstile, takes one question from the
 *       visitor's and the site's daily caps, opens an agent session, asks the question and
 *       answers { handle, reply, turnsLeft }. The handle is opaque. The agent's own session Id
 *       stays at the edge.
 *   { action: "send", handle, text }  the next question in the same chat, under the same caps
 *       and a turn limit per chat.
 *   { action: "end", handle }  ends the chat and its agent session.
 *
 * Whenever a cap is reached or the agent cannot answer, the answer carries fallback: true and
 * the bubble points the visitor to my contact page. A failed Turnstile check also carries
 * reason: "check" and its own message, so the bubble can say the check did not pass and offer
 * to try again, which an outage message would not. A chat the edge no longer knows answers
 * restart: true, and the bubble starts a new one.
 *
 * The messages are the agent's words, so they speak of me in the third person, the same as
 * its answers do.
 *
 * The caps are read before anything is written, so a question a cap is going to refuse costs
 * the database no write. A cap reached between that read and the write still refuses the
 * question, and its turn is given back, because nothing reached the agent. When the agent fails
 * the caps stay spent and the chat ends with its session. A chat also ends, session and row,
 * once it answers its last allowed turn.
 *
 * Only the page's own origin may call it. There are no CORS headers, a cross site Origin or
 * Sec-Fetch-Site is refused, and a POST must be JSON, so a browser on another site cannot send
 * one without a preflight this function never grants. Nothing in a request is passed to the
 * org except the cleaned question text.
 */
import { json, methodNotAllowed } from "../_lib/http.js";
import { logFailure } from "../_lib/log.js";
import { verifyTurnstile } from "../_lib/turnstile.js";
import { askLimits, askOn } from "../_lib/ask/settings.js";
import {
  cleanQuestion,
  MAX_QUESTION_CHARS,
  scrubReply
} from "../_lib/ask/guard.js";
import {
  agentConfigured,
  endSession,
  sendMessage,
  startSession
} from "../_lib/ask/agent-api.js";
import {
  askStore,
  capReached,
  dropChat,
  findChat,
  giveTurnBack,
  releaseChat,
  saveChat,
  sweep,
  takeQuestion,
  takeTurn,
  visitorKey
} from "../_lib/ask/store.js";

export const ROUTE = "ask";
export const MAX_BODY_BYTES = 4096;
const TOO_LARGE = Symbol("too large");
const HANDLE_SHAPE = /^[0-9a-f-]{36}$/;

export const MESSAGES = {
  off: "Ask is switched off right now.",
  fallback:
    "I can't answer right now. You can reach Ryan through his contact page.",
  check:
    "I couldn't confirm you're a person, so your question didn't go through. Try again, or reach Ryan through his contact page.",
  tooLong: `A question can be up to ${MAX_QUESTION_CHARS} characters.`,
  restart: "That chat has ended. Ask again to start a new one.",
  forbidden: "This is not allowed.",
  badRequest: "The request could not be read.",
  tooLarge: "The request is too large."
};

const STATUS_FOR = {
  limit: 429,
  busy: 423,
  check: 400,
  checkDown: 503,
  down: 503
};

function fallback(reason) {
  return json(
    {
      error: reason === "limit" ? "RATE_LIMITED" : "UNAVAILABLE",
      fallback: true,
      reason: reason === "checkDown" ? "check" : reason,
      message:
        reason === "check" || reason === "checkDown"
          ? MESSAGES.check
          : MESSAGES.fallback
    },
    STATUS_FOR[reason] || 503,
    reason === "limit" ? { "Retry-After": "3600" } : {}
  );
}

function bad(message, status = 400) {
  return json({ error: "BAD_REQUEST", message }, status);
}

function restart() {
  return json(
    { error: "CHAT_ENDED", restart: true, message: MESSAGES.restart },
    409
  );
}

/** True when the request comes from another site. A request with neither header is let through. */
export function crossSite(request) {
  const fetchSite = request.headers.get("Sec-Fetch-Site");
  if (fetchSite && !["same-origin", "none"].includes(fetchSite)) return true;
  const origin = request.headers.get("Origin");
  if (!origin) return false;
  try {
    return new URL(origin).host !== new URL(request.url).host;
  } catch {
    return true;
  }
}

/**
 * True only for application/json, with or without parameters after a semicolon. Look alikes
 * such as application/json-seq are refused.
 */
export function jsonType(request) {
  return /^[ \t]*application\/json[ \t]*(?:;.*)?$/i.test(
    request.headers.get("Content-Type") || ""
  );
}

/** True when the request says up front that its body is over the limit. */
function declaredTooLarge(request) {
  const declared = Number(request.headers.get("Content-Length"));
  return Number.isFinite(declared) && declared > MAX_BODY_BYTES;
}

/**
 * The body as text, read a piece at a time and given up on as soon as it passes the limit, so
 * a body that does not say its length, or says it wrongly, is never read whole.
 * @returns {Promise<string|typeof TOO_LARGE>}
 */
async function readLimited(request) {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => undefined);
      return TOO_LARGE;
    }
    parts.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

/** @returns {Promise<object|null|typeof TOO_LARGE>} */
async function readBody(request) {
  try {
    const text = await readLimited(request);
    if (text === TOO_LARGE) return TOO_LARGE;
    const value = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value)
      ? value
      : null;
  } catch {
    return null;
  }
}

function later(context, promise) {
  const safe = promise.catch(() => undefined);
  if (typeof context.waitUntil === "function") context.waitUntil(safe);
}

function answer(reply, turn, limits, extra = {}) {
  const { text } = scrubReply(reply);
  return json({
    ...extra,
    reply: text,
    turnsLeft: Math.max(0, limits.turnsPerSession - turn)
  });
}

async function start(context, body, db, visitor, note) {
  const { request, env } = context;
  const verdict = await verifyTurnstile(
    env,
    body.turnstileToken,
    request.headers.get("CF-Connecting-IP")
  );
  if (verdict !== "ok") {
    note(
      `TURNSTILE_${verdict.toUpperCase()}`,
      verdict === "failed" ? 400 : 503
    );
    return fallback(verdict === "failed" ? "check" : "checkDown");
  }
  const question = cleanQuestion(body.text);
  if (!question) return bad(MESSAGES.tooLong);
  const limits = askLimits(env);
  // A read first, so a question a cap is going to refuse writes nothing.
  let gate = await capReached(db, visitor, limits);
  if (gate === "ok") gate = await takeQuestion(db, visitor, limits);
  if (gate !== "ok") {
    note(gate === "visitor" ? "CAP_VISITOR" : "CAP_SITE", 429);
    return fallback("limit");
  }
  let sessionId = null;
  try {
    ({ sessionId } = await startSession(env, crypto.randomUUID()));
    const reply = await sendMessage(env, sessionId, 1, question);
    if (!reply)
      throw Object.assign(new Error("empty"), { step: "empty", status: 200 });
    const handle = crypto.randomUUID();
    // A limit of one turn means the chat is over once it starts, so it is never kept.
    if (limits.turnsPerSession > 1)
      await saveChat(db, { handle, visitor, sessionId, turns: 1 });
    else later(context, endSession(env, sessionId));
    return answer(reply, 1, limits, { handle });
  } catch (error) {
    note(
      `AGENT_${String(error.step || "store").toUpperCase()}_${error.status || 0}`,
      503
    );
    if (sessionId) later(context, endSession(env, sessionId));
    return fallback("down");
  }
}

async function send(context, body, db, visitor, note) {
  const { env } = context;
  const handle = typeof body.handle === "string" ? body.handle : "";
  if (!HANDLE_SHAPE.test(handle)) return bad(MESSAGES.badRequest);
  const question = cleanQuestion(body.text);
  if (!question) return bad(MESSAGES.tooLong);
  const chat = await findChat(db, handle, visitor);
  if (!chat) return restart();
  const limits = askLimits(env);
  // A read before the turn is taken. Taking a turn and giving it back are two writes, and a
  // visitor already at a cap could spend them on every send.
  const reached = await capReached(db, visitor, limits);
  if (reached !== "ok") {
    note(reached === "visitor" ? "CAP_VISITOR" : "CAP_SITE", 429);
    return fallback("limit");
  }
  const turn = await takeTurn(db, handle, limits.turnsPerSession);
  if (turn === null) {
    // The chat is at its turn limit, so it is over. Its agent session ends and its row goes.
    await closeChat(context, db, handle, chat.sessionId);
    return restart();
  }
  if (turn === "busy") {
    note("CHAT_BUSY", 423);
    return fallback("busy");
  }
  const gate = await takeQuestion(db, visitor, limits);
  if (gate !== "ok") {
    // A cap was reached between the read above and this write. Nothing reached the agent, so
    // the turn is given back along with the hold.
    await giveTurnBack(db, handle);
    note(gate === "visitor" ? "CAP_VISITOR" : "CAP_SITE", 429);
    return fallback("limit");
  }
  try {
    const reply = await sendMessage(env, chat.sessionId, turn, question);
    if (!reply)
      throw Object.assign(new Error("empty"), { step: "empty", status: 200 });
    // The last turn the chat allows ends it here, rather than leaving the session open.
    if (turn >= limits.turnsPerSession)
      await closeChat(context, db, handle, chat.sessionId);
    return answer(reply, turn, limits);
  } catch (error) {
    note(
      `AGENT_${String(error.step || "send").toUpperCase()}_${error.status || 0}`,
      503
    );
    // The agent failed or never answered. Both caps stay spent, because the calls were made
    // and a refund would let a failing agent take calls without limit. The chat ends with its
    // session, so a sequence number is never sent twice or skipped, and the visitor's next
    // question opens a new chat. A session the agent already lost is not ended again.
    const lost = error.status === 404 || error.status === 410;
    await closeChat(context, db, handle, chat.sessionId, !lost).catch(
      () => undefined
    );
    return lost ? restart() : fallback("down");
  } finally {
    await releaseChat(db, handle).catch(() => undefined);
  }
}

async function end(context, body, db, visitor) {
  const handle = typeof body.handle === "string" ? body.handle : "";
  if (!HANDLE_SHAPE.test(handle)) return bad(MESSAGES.badRequest);
  const chat = await findChat(db, handle, visitor);
  if (chat) await closeChat(context, db, handle, chat.sessionId);
  return json({ ended: true });
}

/** Removes a chat's row and, unless told not to, ends its agent session after the answer. */
async function closeChat(context, db, handle, sessionId, endAgent = true) {
  await dropChat(db, handle);
  if (endAgent) later(context, endSession(context.env, sessionId));
}

/**
 * True only when everything a question needs is set: the switch, the agent's four settings,
 * the salt, the database and the Turnstile secret. The bubble shows only then, so it never
 * offers a question the edge would have to refuse.
 */
export function askReady(request, env) {
  return Boolean(
    askOn(request, env) &&
    agentConfigured(env) &&
    env.IP_HASH_SALT &&
    env.TURNSTILE_SECRET &&
    askStore(env)
  );
}

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method === "GET")
    return json({ state: askReady(request, env) ? "on" : "off" });
  if (request.method !== "POST") return methodNotAllowed("GET, POST");
  const requestId = request.headers.get("X-Request-Id") || undefined;
  const note = (error, status) =>
    logFailure({ route: ROUTE, error, status, requestId });
  if (!askOn(request, env))
    return json(
      { error: "UNAVAILABLE", state: "off", message: MESSAGES.off },
      503
    );
  if (crossSite(request)) {
    note("CROSS_SITE", 403);
    return json({ error: "FORBIDDEN", message: MESSAGES.forbidden }, 403);
  }
  if (!jsonType(request)) return bad(MESSAGES.badRequest, 415);
  if (declaredTooLarge(request)) return bad(MESSAGES.tooLarge, 413);
  const db = askStore(env);
  if (!askReady(request, env)) {
    note(db ? "NOT_CONFIGURED" : "NO_STORE", 503);
    return fallback("down");
  }
  const body = await readBody(request);
  if (body === TOO_LARGE) return bad(MESSAGES.tooLarge, 413);
  if (!body) return bad(MESSAGES.badRequest);
  try {
    const visitor = await visitorKey(request, env);
    later(context, sweep(db));
    if (body.action === "start")
      return await start(context, body, db, visitor, note);
    if (body.action === "send")
      return await send(context, body, db, visitor, note);
    if (body.action === "end") return await end(context, body, db, visitor);
    return bad(MESSAGES.badRequest);
  } catch {
    // The store failed. Without it no cap can be read, so the visitor gets the fallback.
    note("STORE_FAILED", 503);
    return fallback("down");
  }
}

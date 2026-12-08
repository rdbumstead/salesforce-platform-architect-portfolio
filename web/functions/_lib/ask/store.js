/**
 * The day's counts and the open chats, kept in a D1 database bound as ASK_DB.
 *
 * D1 is used rather than KV because a cap needs a count every isolate agrees on at once. One
 * upsert adds to a count only while it is under its cap, in a single statement, so two
 * visitors at the same moment cannot both take the last question. KV is eventually consistent
 * and its free plan allows far fewer writes a day.
 *
 * A visitor is a SHA-256 of IP_HASH_SALT, the UTC day and the IP, so the raw IP is never
 * stored and the same visitor reads as someone new the next day. A chat row maps the opaque
 * handle the browser holds to the agent's session Id, which never leaves the edge.
 *
 * With no ASK_DB binding there is no store, and the caller answers with the fallback. The
 * caps are never skipped.
 */

export const BINDING = "ASK_DB";
export const SITE_KEY = "site";
const KEEP_DAYS = 2;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS ask_counts (
     day TEXT NOT NULL,
     key TEXT NOT NULL,
     n INTEGER NOT NULL,
     PRIMARY KEY (day, key)
   )`,
  `CREATE TABLE IF NOT EXISTS ask_chats (
     handle TEXT PRIMARY KEY,
     visitor TEXT NOT NULL,
     session_id TEXT NOT NULL,
     turns INTEGER NOT NULL,
     day TEXT NOT NULL
   )`
];

let ready = null;
let sweptDay = "";

/** Test seam. */
export function resetStore() {
  ready = null;
  sweptDay = "";
}

export function utcDay(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

export function askStore(env) {
  const db = env && env[BINDING];
  return db &&
    typeof db.prepare === "function" &&
    typeof db.batch === "function"
    ? db
    : null;
}

async function prepared(db) {
  if (!ready) {
    ready = db.batch(SCHEMA.map((sql) => db.prepare(sql))).catch((error) => {
      ready = null;
      throw error;
    });
  }
  return ready;
}

export async function visitorKey(request, env, now = Date.now()) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const data = new TextEncoder().encode(
    `${env.IP_HASH_SALT}|${utcDay(now)}|${ip}`
  );
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** Adds one to a count when it is under cap. True when it was added. */
async function take(db, day, key, cap) {
  const row = await db
    .prepare(
      `INSERT INTO ask_counts (day, key, n) VALUES (?, ?, 1)
       ON CONFLICT (day, key) DO UPDATE SET n = n + 1 WHERE n < ?
       RETURNING n`
    )
    .bind(day, key, cap)
    .first();
  return Boolean(row);
}

async function giveBack(db, day, key) {
  await db
    .prepare(
      "UPDATE ask_counts SET n = n - 1 WHERE day = ? AND key = ? AND n > 0"
    )
    .bind(day, key)
    .run();
}

/**
 * Takes one question from the visitor's cap and then the site's. A visitor already at their
 * cap never touches the site count, so one visitor cannot use up the site's day. When the site
 * is at its cap the visitor's question is given back.
 * @returns {Promise<'ok'|'visitor'|'site'>}
 */
export async function takeQuestion(db, visitor, limits, now = Date.now()) {
  await prepared(db);
  const day = utcDay(now);
  if (!(await take(db, day, visitor, limits.visitorDaily))) return "visitor";
  if (!(await take(db, day, SITE_KEY, limits.siteDaily))) {
    await giveBack(db, day, visitor);
    return "site";
  }
  return "ok";
}

export async function saveChat(
  db,
  { handle, visitor, sessionId, turns },
  now = Date.now()
) {
  await prepared(db);
  await db
    .prepare(
      "INSERT INTO ask_chats (handle, visitor, session_id, turns, day) VALUES (?, ?, ?, ?, ?)"
    )
    .bind(handle, visitor, sessionId, turns, utcDay(now))
    .run();
}

/** The chat for this handle, only when the same visitor opened it today. */
export async function findChat(db, handle, visitor, now = Date.now()) {
  await prepared(db);
  const row = await db
    .prepare(
      "SELECT session_id, turns FROM ask_chats WHERE handle = ? AND visitor = ? AND day = ?"
    )
    .bind(handle, visitor, utcDay(now))
    .first();
  return row ? { sessionId: row.session_id, turns: Number(row.turns) } : null;
}

/**
 * Counts one more turn on a chat, only while it is under the turn limit.
 * @returns {Promise<number|null>} the turn number taken, or null at the limit
 */
export async function takeTurn(db, handle, limit) {
  const row = await db
    .prepare(
      "UPDATE ask_chats SET turns = turns + 1 WHERE handle = ? AND turns < ? RETURNING turns"
    )
    .bind(handle, limit)
    .first();
  return row ? Number(row.turns) : null;
}

export async function dropChat(db, handle) {
  await db.prepare("DELETE FROM ask_chats WHERE handle = ?").bind(handle).run();
}

/** Once a day per isolate, removes counts and chats older than KEEP_DAYS. */
export async function sweep(db, now = Date.now()) {
  const day = utcDay(now);
  if (sweptDay === day) return;
  sweptDay = day;
  await prepared(db);
  const cutoff = utcDay(now - KEEP_DAYS * 24 * 60 * 60 * 1000);
  await db.batch([
    db.prepare("DELETE FROM ask_counts WHERE day < ?").bind(cutoff),
    db.prepare("DELETE FROM ask_chats WHERE day < ?").bind(cutoff)
  ]);
}

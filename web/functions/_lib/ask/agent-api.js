/**
 * The one place that knows the Agent API's request and response shapes. A shape correction
 * changes this file and its tests, nothing else.
 *
 * The edge asks for a token with the client credentials flow of the External Client App made
 * for the agent, then opens a session, sends messages on it synchronously and ends it. Every
 * value that names the org (its My Domain URL, the agent Id, the app's key and secret) comes
 * from the function environment, never from this file.
 *
 *   SF_AGENT_DOMAIN         the org's My Domain URL, https://<name>.my.salesforce.com
 *   SF_AGENT_CLIENT_ID      the External Client App consumer key
 *   SF_AGENT_CLIENT_SECRET  the External Client App consumer secret
 *   SF_AGENT_ID             the agent's Id (the BotDefinition Id)
 *
 * The API host comes from the token response (api_instance_url). DEFAULT_API_HOST is the
 * documented public host, used when a token response leaves it out.
 */

export const DEFAULT_API_HOST = "https://api.salesforce.com";
export const API_PATH = "/einstein/ai-agent/v1";
export const TOKEN_TTL_MS = 10 * 60 * 1000;
export const CALL_TIMEOUT_MS = 30000;

let cached = null;
let inflight = null;

/** Test seam. */
export function resetAgentToken() {
  cached = null;
  inflight = null;
}

export function agentConfigured(env) {
  return Boolean(
    env &&
    env.SF_AGENT_DOMAIN &&
    env.SF_AGENT_CLIENT_ID &&
    env.SF_AGENT_CLIENT_SECRET &&
    env.SF_AGENT_ID
  );
}

function domain(env) {
  return String(env.SF_AGENT_DOMAIN).replace(/\/+$/, "");
}

function trimmed(url) {
  return String(url).replace(/\/+$/, "");
}

/** A failure that says which step failed and the status it got, and nothing else. */
export class AgentError extends Error {
  constructor(step, status) {
    super(`agent ${step} failed (${status})`);
    this.step = step;
    this.status = status;
  }
}

async function timed(url, init) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CALL_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchToken(env, now) {
  let response;
  try {
    response = await timed(`${domain(env)}/services/oauth2/token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json"
      },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: env.SF_AGENT_CLIENT_ID,
        client_secret: env.SF_AGENT_CLIENT_SECRET
      }).toString()
    });
  } catch {
    throw new AgentError("token", 0);
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.access_token)
    throw new AgentError("token", response.status);
  return {
    token: body.access_token,
    apiHost: trimmed(
      body.api_instance_url || env.ASK_API_HOST || DEFAULT_API_HOST
    ),
    at: now
  };
}

export async function agentToken(
  env,
  { force = false, now = Date.now() } = {}
) {
  if (!force && cached && now - cached.at < TOKEN_TTL_MS) return cached;
  if (!inflight) {
    inflight = fetchToken(env, now)
      .then((value) => {
        cached = value;
        return value;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

/**
 * One authorised call, asked again once with a fresh token on a 401 or a 404. The Agent API
 * answers a token it does not accept with a 404 and an empty body, not a 401, so a 404 may be
 * a stale token. A second 404 with a fresh token is a real one: an unknown or ended session,
 * or an agent with no active version.
 * @returns {Promise<{status: number, body: any}>}
 */
async function call(env, step, build) {
  const send = async (session) => {
    const { path, init } = build(session);
    try {
      return await timed(`${session.apiHost}${API_PATH}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${session.token}`,
          Accept: "application/json",
          ...(init.headers || {})
        }
      });
    } catch {
      throw new AgentError(step, 0);
    }
  };
  let response = await send(await agentToken(env));
  if (response.status === 401 || response.status === 404)
    response = await send(await agentToken(env, { force: true }));
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new AgentError(step, response.status);
  return { status: response.status, body };
}

/**
 * The text of every Inform message in a response, joined by a blank line. Other message types
 * (progress, session ended, failures) carry no answer for the visitor.
 */
export function informText(body) {
  const messages = body && Array.isArray(body.messages) ? body.messages : [];
  return messages
    .filter(
      (entry) =>
        entry &&
        entry.type === "Inform" &&
        entry.isContentSafe !== false &&
        typeof entry.message === "string"
    )
    .map((entry) => entry.message.trim())
    .filter(Boolean)
    .join("\n\n");
}

/**
 * Opens a session as the agent's own user.
 * @param {object} env the function environment
 * @param {string} key the session key the agent's event logs file the conversation under
 * @returns {Promise<{sessionId: string, greeting: string}>}
 */
export async function startSession(env, key) {
  const { body } = await call(env, "start", () => ({
    path: `/agents/${encodeURIComponent(env.SF_AGENT_ID)}/sessions`,
    init: {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        externalSessionKey: key,
        instanceConfig: { endpoint: domain(env) },
        featureSupport: "Sync",
        streamingCapabilities: { chunkTypes: ["Text"] },
        bypassUser: true
      })
    }
  }));
  if (!body || typeof body.sessionId !== "string" || !body.sessionId)
    throw new AgentError("start", 200);
  return { sessionId: body.sessionId, greeting: informText(body) };
}

/** True when the agent answered with a Failure message, which comes back as a 200. */
export function hasFailure(body) {
  const messages = body && Array.isArray(body.messages) ? body.messages : [];
  return messages.some((entry) => entry && entry.type === "Failure");
}

/**
 * Sends one visitor message and waits for the whole answer. A Failure message in a 200 is a
 * failed answer, never a reply.
 * @param {number} sequenceId one more than the last message sent on this session
 * @returns {Promise<string>} the answer text, empty when the agent sent none
 */
export async function sendMessage(env, sessionId, sequenceId, text) {
  const { body } = await call(env, "send", () => ({
    path: `/sessions/${encodeURIComponent(sessionId)}/messages`,
    init: {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: { sequenceId, type: "Text", text }
      })
    }
  }));
  if (hasFailure(body)) throw new AgentError("failure", 200);
  return informText(body);
}

/** Ends a session. A failure here is logged by the caller and never reaches the visitor. */
export async function endSession(env, sessionId) {
  await call(env, "end", () => ({
    path: `/sessions/${encodeURIComponent(sessionId)}`,
    init: {
      method: "DELETE",
      headers: { "x-session-end-reason": "UserRequest" }
    }
  }));
}

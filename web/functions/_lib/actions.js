/**
 * The shared shape of a function: the switch, the body, optional Turnstile, the visitor
 * ceiling on the org's API budget, the forward to Salesforce, the answer.
 */
import {
  failure,
  json,
  methodNotAllowed,
  readObject,
  MESSAGES
} from "./http.js";
import { isLive } from "./features.js";
import { callAction, ipHash } from "./salesforce.js";
import { verifyTurnstile } from "./turnstile.js";
import { checkBudget, recordCall } from "./budget.js";
import { logFailure } from "./log.js";

/** How long the browser is told to wait after a soft stop for the API budget. */
export const BUSY_RETRY_SECONDS = 900;

/**
 * The soft answer when the API budget stops a call. A feature with a recorded copy (the
 * sample letter, the recorded API Lab calls, the saved footer readings) says fallback
 * "recorded", and the browser then shows that copy. A form gets the message only. A caller that
 * stops for another reason gives its own message, so the budget is never blamed for it.
 */
export function busy(fallback, message = MESSAGES.BUSY) {
  return json(
    {
      error: "UNAVAILABLE",
      message,
      ...(fallback ? { fallback: "recorded" } : {})
    },
    503,
    { "Retry-After": String(BUSY_RETRY_SECONDS) }
  );
}

/**
 * One org call under the visitor ceiling (budget.js). Returns { outcome }, or { stopped } with
 * the reason (refused, ceiling or visitors) when the budget stopped the call or the org refused
 * it for its daily cap.
 */
async function budgetedCall(context, call) {
  const { env } = context;
  const gate = await checkBudget(env);
  if (!gate.allowed) return { stopped: gate.reason };
  const outcome = await callAction(env, call);
  // A call that never reached Salesforce (not set up, network down) spends nothing.
  if (outcome.upstream !== 0)
    recordCall(env, outcome, {
      waitUntil:
        typeof context.waitUntil === "function"
          ? context.waitUntil.bind(context)
          : undefined
    });
  return outcome.limited ? { stopped: "refused" } : { outcome };
}

export function sendResult(outcome) {
  if (outcome.ok)
    return json({ result: outcome.result }, 200, {
      "X-Request-Id": outcome.requestId
    });
  return failure(
    outcome.error,
    outcome.message,
    outcome.status === 429 ? { "Retry-After": "60" } : {}
  );
}

/**
 * @param {object} context Pages Functions context
 * @param {object} options feature (switch name), action, turnstile (bool), build(fields) returning
 *   the body to forward or an error string, timeoutMs, fallback (bool: the browser has a
 *   recorded copy to show when the API budget stops the call), onStopped(context, forward,
 *   reason) answering for the function itself when the budget stops the call, with a Response,
 *   or null to fall back to the soft answer, run({ env, fields, requestId, send }) for a function
 *   that makes more than one call. It starts only after every check above, and each
 *   send(action, body, timeoutMs) goes through the visitor ceiling
 */
export async function handlePost(context, options) {
  const { request, env } = context;
  if (request.method !== "POST") return methodNotAllowed("POST");
  if (!isLive(request, env, options.feature))
    return failure("UNAVAILABLE", MESSAGES.SWITCHED_OFF);
  const requestId = request.headers.get("X-Request-Id") || undefined;
  if (!env.IP_HASH_SALT) {
    logFailure({
      route: options.action,
      error: "NOT_CONFIGURED",
      status: 503,
      requestId
    });
    return failure("UNAVAILABLE", "This feature is not set up on this deploy.");
  }
  const body = await readObject(request);
  if (!body)
    return failure("BAD_REQUEST", "The request body must be a JSON object.");
  const { turnstileToken, ...fields } = body;
  if (options.turnstile) {
    const verdict = await verifyTurnstile(
      env,
      turnstileToken,
      request.headers.get("CF-Connecting-IP")
    );
    if (verdict !== "ok")
      logFailure({
        route: options.action,
        error: `TURNSTILE_${verdict.toUpperCase()}`,
        status: verdict === "failed" ? 400 : 503,
        requestId
      });
    if (verdict === "failed")
      return failure(
        "BAD_REQUEST",
        "The check that you are a person did not pass. Try again."
      );
    if (verdict !== "ok")
      return failure(
        "UNAVAILABLE",
        "The check that you are a person could not be run. Try again later."
      );
  }
  const forward = options.build ? options.build(fields) : fields;
  if (typeof forward === "string") return failure("BAD_REQUEST", forward);
  const hash = await ipHash(request, env);
  const send = (action, body, timeoutMs) =>
    budgetedCall(context, {
      action,
      method: "POST",
      body,
      requestId,
      ipHash: hash,
      timeoutMs
    });
  if (typeof options.run === "function")
    return options.run({ env, fields: forward, requestId, send });
  const { outcome, stopped } = await send(
    options.action,
    forward,
    options.timeoutMs
  );
  if (stopped) {
    logFailure({
      route: options.action,
      error: `STOPPED_${stopped.toUpperCase()}`,
      status: 503,
      requestId
    });
    if (typeof options.onStopped === "function") {
      const own = await options.onStopped(context, forward, stopped);
      if (own) return own;
    }
    return busy(Boolean(options.fallback));
  }
  return sendResult(outcome);
}

/** A GET function cached at the edge for `seconds`. */
export async function handleCachedGet(context, { feature, action, seconds }) {
  const { request, env } = context;
  if (request.method !== "GET") return methodNotAllowed("GET");
  if (!isLive(request, env, feature))
    return failure("UNAVAILABLE", MESSAGES.SWITCHED_OFF);
  const store = typeof caches !== "undefined" ? caches.default : null;
  const url = new URL(request.url);
  const key = new Request(url.origin + url.pathname, { method: "GET" });
  if (store) {
    const hit = await store.match(key).catch(() => undefined);
    if (hit) return hit;
  }
  const { outcome, stopped } = await budgetedCall(context, {
    action,
    method: "GET",
    requestId: request.headers.get("X-Request-Id") || undefined
  });
  // The live reads all have a recorded copy or a plain message in the browser.
  if (stopped) return busy(true);
  const response = sendResult(outcome);
  if (!outcome.ok) return response;
  const cacheable = new Response(response.body, response);
  cacheable.headers.set("Cache-Control", `public, max-age=${seconds}`);
  if (store) {
    const put = store.put(key, cacheable.clone()).catch(() => undefined);
    if (typeof context.waitUntil === "function") context.waitUntil(put);
  }
  return cacheable;
}

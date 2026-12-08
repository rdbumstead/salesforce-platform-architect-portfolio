/**
 * The Ask switch and its limits.
 *
 * FEATURE_ASK turns the bubble and every agent call on. It is off unless it reads "live" once
 * spaces at either end are trimmed, in any mix of upper and lower case, and off on any host that is not a production host, so a preview deploy never spends
 * an agent call. That is the reverse of the other switches, which default to live: the agent
 * ships dark and stays dark until I turn it on.
 *
 * The limits are plain variables, all optional:
 *   ASK_VISITOR_DAILY       questions one visitor may ask in a UTC day, default 15
 *   ASK_SITE_DAILY          questions the whole site may ask in a UTC day, default 200
 *   ASK_TURNS_PER_SESSION   questions in one chat before a new one is needed, default 8
 */
import { isProduction } from "../features.js";

export const SWITCH = "FEATURE_ASK";
export const DEFAULTS = Object.freeze({
  visitorDaily: 15,
  siteDaily: 200,
  turnsPerSession: 8
});

export function askOn(request, env) {
  const raw = env && env[SWITCH];
  return (
    isProduction(request, env) &&
    typeof raw === "string" &&
    raw.trim().toLowerCase() === "live"
  );
}

function whole(value, fallback) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : fallback;
}

export function askLimits(env = {}) {
  return {
    visitorDaily: whole(env.ASK_VISITOR_DAILY, DEFAULTS.visitorDaily),
    siteDaily: whole(env.ASK_SITE_DAILY, DEFAULTS.siteDaily),
    turnsPerSession: whole(env.ASK_TURNS_PER_SESSION, DEFAULTS.turnsPerSession)
  };
}

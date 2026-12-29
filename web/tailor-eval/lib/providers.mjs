/**
 * Model providers for the tailoring evaluation. Every provider has the same shape:
 *
 *   { name, model, complete({ kind, system, user, context, signal }) }
 *
 * and complete resolves to { text, usage: { inputTokens, outputTokens } }. kind is "selector",
 * "letter" or "check". context carries the parsed inputs, which only the fake provider reads.
 *
 * Each real provider reads its key from an environment variable and refuses to start without
 * it. Claude can take a saved `ant` sign-in instead of a key. Nothing here is called by a test with a real key or a real network: tests pass their own
 * fetch.
 */
import Anthropic from '@anthropic-ai/sdk';
import { buildFakeCheck, buildFakeLetter, buildFakeSelection, buildFakeSourcedLetter } from './fake.mjs';

export const ENV_NAMES = {
  gemini: { key: 'TAILOR_EVAL_GEMINI_KEY', model: 'TAILOR_EVAL_GEMINI_MODEL', thinking: 'TAILOR_EVAL_GEMINI_THINKING_BUDGET', level: 'TAILOR_EVAL_GEMINI_THINKING_LEVEL' },
  'workers-ai': { account: 'TAILOR_EVAL_CF_ACCOUNT_ID', key: 'TAILOR_EVAL_CF_TOKEN', model: 'TAILOR_EVAL_CF_MODEL' },
  paid: { url: 'TAILOR_EVAL_PAID_URL', key: 'TAILOR_EVAL_PAID_KEY', model: 'TAILOR_EVAL_PAID_MODEL' },
  claude: {
    key: 'TAILOR_EVAL_CLAUDE_KEY',
    profile: 'TAILOR_EVAL_CLAUDE_PROFILE',
    model: 'TAILOR_EVAL_CLAUDE_MODEL',
    effort: 'TAILOR_EVAL_CLAUDE_EFFORT'
  }
};

export const DEFAULT_MODELS = {
  gemini: 'gemini-2.5-flash',
  'workers-ai': '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  claude: 'claude-opus-5-5'
};

/** The thinking levels Gemini 3 and later take. A Flash-Lite model uses minimal when none is sent. */
export const GEMINI_THINKING_LEVELS = ['minimal', 'low', 'medium', 'high'];

export const PROVIDER_NAMES = ['fake', 'gemini', 'workers-ai', 'paid', 'claude'];

export class MissingKeyError extends Error {
  constructor(provider, names, joiner = 'and') {
    super(`The ${provider} provider needs ${names.join(` ${joiner} `)} in the environment. It was not started.`);
    this.name = 'MissingKeyError';
    this.provider = provider;
    this.names = names;
  }
}

function requireEnv(env, provider, names) {
  const missing = names.filter((name) => !env[name] || !String(env[name]).trim());
  if (missing.length) throw new MissingKeyError(provider, missing);
}

async function postJson(fetchImpl, url, headers, body, signal) {
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = data?.error?.message || data?.errors?.[0]?.message || `HTTP ${response.status}`;
    // The status travels with the error so the router can tell an outage from a quota refusal.
    throw Object.assign(new Error(`Provider call failed: ${detail}`), { status: response.status });
  }
  return data;
}

/** Gemini through the public Gemini API. */
export function geminiProvider({ env = process.env, fetch: fetchImpl = globalThis.fetch, temperature = 0.2 } = {}) {
  const names = ENV_NAMES.gemini;
  requireEnv(env, 'gemini', [names.key]);
  const model = env[names.model] || DEFAULT_MODELS.gemini;
  // An optional cap on the model's internal thinking, in tokens. 0 turns thinking off on Flash.
  // Unset leaves the model's own default, which can spend most of the site's wait on thinking.
  const rawBudget = String(env[names.thinking] ?? '').trim();
  if (rawBudget && !/^\d+$/.test(rawBudget)) throw new Error(`${names.thinking} must be a whole number of tokens.`);
  // Gemini 3 and later take a level instead of a budget and refuse a request that sends both.
  const level = String(env[names.level] ?? '').trim().toLowerCase();
  if (level && !GEMINI_THINKING_LEVELS.includes(level)) throw new Error(`${names.level} must be one of ${GEMINI_THINKING_LEVELS.join(', ')}.`);
  if (level && rawBudget) throw new Error(`Set ${names.level} or ${names.thinking}, not both.`);
  const thinking = level ? { thinkingLevel: level } : rawBudget ? { thinkingBudget: Number(rawBudget) } : null;
  const thinkingConfig = thinking ? { thinkingConfig: thinking } : {};
  return {
    name: 'gemini',
    model,
    async complete({ kind, system, user, context, signal }) {
      // Every answer is JSON except the letter in owner mode, which is plain text.
      const json = kind !== 'letter' || context?.mode === 'visitor';
      const data = await postJson(
        fetchImpl,
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        { 'x-goog-api-key': env[names.key] },
        {
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: user }] }],
          generationConfig: { temperature, ...thinkingConfig, ...(json ? { responseMimeType: 'application/json' } : {}) }
        },
        signal
      );
      // Thinking models such as Gemma 4 return their reasoning as parts flagged thought. Only the
      // other parts are the answer.
      const parts = (data?.candidates?.[0]?.content?.parts || []).filter((part) => !part.thought);
      const usage = data?.usageMetadata || {};
      return {
        text: parts.map((part) => part.text || '').join(''),
        usage: {
          inputTokens: usage.promptTokenCount || 0,
          outputTokens: (usage.candidatesTokenCount || 0) + (usage.thoughtsTokenCount || 0)
        }
      };
    }
  };
}

/** Cloudflare Workers AI through its REST API. */
export function workersAiProvider({ env = process.env, fetch: fetchImpl = globalThis.fetch, temperature = 0.2, maxTokens = 2048 } = {}) {
  const names = ENV_NAMES['workers-ai'];
  requireEnv(env, 'workers-ai', [names.account, names.key]);
  const model = env[names.model] || DEFAULT_MODELS['workers-ai'];
  return {
    name: 'workers-ai',
    model,
    async complete({ system, user, signal }) {
      const data = await postJson(
        fetchImpl,
        `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(env[names.account])}/ai/run/${model}`,
        { Authorization: `Bearer ${env[names.key]}` },
        {
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user }
          ],
          max_tokens: maxTokens,
          temperature
        },
        signal
      );
      if (data && data.success === false) throw new Error(`Provider call failed: ${data.errors?.[0]?.message || 'unknown error'}`);
      const result = data?.result || {};
      const text = typeof result.response === 'string' ? result.response : JSON.stringify(result.response ?? '');
      return {
        text,
        usage: { inputTokens: result.usage?.prompt_tokens || 0, outputTokens: result.usage?.completion_tokens || 0 }
      };
    }
  };
}

/** Any paid model behind a chat completions endpoint: messages in, choices out. */
export function paidProvider({ env = process.env, fetch: fetchImpl = globalThis.fetch, temperature = 0.2 } = {}) {
  const names = ENV_NAMES.paid;
  requireEnv(env, 'paid', [names.url, names.key, names.model]);
  const model = env[names.model];
  return {
    name: 'paid',
    model,
    async complete({ system, user, signal }) {
      const data = await postJson(
        fetchImpl,
        env[names.url],
        { Authorization: `Bearer ${env[names.key]}` },
        {
          model,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user }
          ],
          temperature
        },
        signal
      );
      return {
        text: data?.choices?.[0]?.message?.content || '',
        usage: { inputTokens: data?.usage?.prompt_tokens || 0, outputTokens: data?.usage?.completion_tokens || 0 }
      };
    }
  };
}

/**
 * Claude through the Anthropic SDK, for the owner mode comparison column only (a paid model
 * never serves the public site). The SDK does not retry here, so the router decides what happens
 * after a failure. Its typed errors carry status, which the router reads to tell a quota refusal
 * from an outage. Server side fallbacks are on, so a request a safety check declines is answered
 * by the fallback model. A refusal that
 * survives the fallback is thrown, so the router falls through to the next route.
 *
 * It signs in one of two ways. TAILOR_EVAL_CLAUDE_KEY is an API key. TAILOR_EVAL_CLAUDE_PROFILE
 * names a profile that `ant auth login` saved, so no key sits in the environment. The SDK reads
 * that profile and renews its token itself, and a named profile wins over any ANTHROPIC_API_KEY
 * left in the shell. With neither set the provider is not started. With both set it refuses,
 * so a run never bills an account nobody chose.
 */
export function claudeProvider({ env = process.env, fetch: fetchImpl, maxTokens = 16000 } = {}) {
  const names = ENV_NAMES.claude;
  const key = String(env[names.key] || '').trim();
  const profile = String(env[names.profile] || '').trim();
  if (!key && !profile) throw new MissingKeyError('claude', [names.key, names.profile], 'or');
  if (key && profile) {
    throw new Error(`The claude provider takes ${names.key} or ${names.profile}, not both. Unset one.`);
  }
  const model = env[names.model] || DEFAULT_MODELS.claude;
  const effort = env[names.effort] || 'medium';
  const client = new Anthropic({
    ...(key ? { apiKey: key } : { profile }),
    maxRetries: 0,
    ...(fetchImpl ? { fetch: fetchImpl } : {})
  });
  return {
    name: 'claude',
    model,
    async complete({ system, user, signal }) {
      const message = await client.beta.messages.create(
        {
          model,
          max_tokens: maxTokens,
          system,
          messages: [{ role: 'user', content: user }],
          output_config: { effort },
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default'
        },
        { signal }
      );
      if (message.stop_reason === 'refusal') {
        throw Object.assign(new Error('Provider call failed: the model declined the request.'), { code: 'REFUSAL' });
      }
      const text = message.content
        .filter((block) => block.type === 'text')
        .map((block) => block.text)
        .join('');
      const usage = message.usage || {};
      return {
        text,
        usage: {
          inputTokens: (usage.input_tokens || 0) + (usage.cache_read_input_tokens || 0) + (usage.cache_creation_input_tokens || 0),
          outputTokens: usage.output_tokens || 0
        }
      };
    }
  };
}

/**
 * A provider with no model behind it. By default it builds a selection and a letter from the
 * snapshot with fixed rules, so the whole harness runs offline. script replaces either answer:
 * script({ kind, attempt, context }) returns text or undefined for the default.
 */
export function fakeProvider({ latencyMs = 0, script, usage = { inputTokens: 1000, outputTokens: 400 } } = {}) {
  const attempts = { selector: 0, letter: 0 };
  return {
    name: 'fake',
    model: 'fake',
    async complete({ kind, context }) {
      attempts[kind] = (attempts[kind] || 0) + 1;
      if (latencyMs) await new Promise((resolve) => setTimeout(resolve, latencyMs));
      const scripted = script ? script({ kind, attempt: attempts[kind], context }) : undefined;
      if (scripted !== undefined) return { text: scripted, usage: { ...usage } };
      const answers = {
        selector: () => JSON.stringify(buildFakeSelection(context)),
        check: () => buildFakeCheck(context),
        letter: () => (context.mode === 'visitor' ? buildFakeSourcedLetter(context) : buildFakeLetter(context))
      };
      const text = answers[kind]();
      return { text, usage: { ...usage } };
    },
    reset() {
      attempts.selector = 0;
      attempts.letter = 0;
    }
  };
}

/** Builds a provider by name. Real providers throw MissingKeyError without their keys. */
export function createProvider(name, options = {}) {
  switch (name) {
    case 'fake':
      return fakeProvider(options);
    case 'gemini':
      return geminiProvider(options);
    case 'workers-ai':
      return workersAiProvider(options);
    case 'paid':
      return paidProvider(options);
    case 'claude':
      return claudeProvider(options);
    default:
      throw new Error(`Unknown provider "${name}". Known: ${PROVIDER_NAMES.join(', ')}.`);
  }
}

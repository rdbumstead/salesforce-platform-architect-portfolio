/**
 * Agentforce as a provider for the custom resume. It runs a prompt template in my org through
 * the Connect REST API, with my own CLI sign in, so it needs no key.
 *
 * The template is the cover letter one. Its whole text is the prompt it is given, plus a line
 * that applies only when that prompt has a Length line, and a selector prompt has none.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

export const TEMPLATE = 'Portfolio_Cover_Letter';
export const PATH = `/services/data/v65.0/einstein/prompt-templates/${TEMPLATE}/generations`;

/** The request body: one plain text input, and the application name the call requires. */
export function requestBody(system, user) {
  return {
    isPreview: false,
    inputParams: { valueMap: { 'Input:Prompt': { value: `${system}\n\n${user}` } } },
    additionalConfig: { applicationName: 'PromptTemplateGenerationsInvocable' }
  };
}

/** The first generation's text. Throws with the org's own message when there is none. */
export function textOf(stdout) {
  let answer;
  try {
    answer = JSON.parse(stdout);
  } catch {
    throw new Error('Agentforce gave no readable answer.');
  }
  const text = answer?.generations?.[0]?.text;
  if (typeof text === 'string' && text.trim()) return text;
  const problem = [].concat(answer)[0];
  throw new Error(`Agentforce gave no text. ${problem?.message || problem?.generationErrors?.[0]?.message || ''}`.trim());
}

/** Posts a body with the CLI. The body goes through a file, so no shell ever reads it. */
async function postWithCli({ org, body, signal }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'resume-pick-'));
  const file = path.join(dir, 'body.json');
  try {
    fs.writeFileSync(file, JSON.stringify(body));
    const args = ['api', 'request', 'rest', `"${PATH}"`, '--method', 'POST', '--body', `"@${file}"`, '--header', '"Content-Type: application/json"', '--target-org', org];
    // The exit code is not trusted, because the CLI can fail it on a good answer.
    const result = await promisify(execFile)('sf', args, { shell: true, signal, maxBuffer: 8 * 1024 * 1024 }).catch((error) => error);
    if (signal?.aborted) throw new Error('Agentforce took too long to answer.');
    return result.stdout;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export function agentforceProvider({ org = 'spap-portfolio', post = postWithCli } = {}) {
  return {
    name: 'Agentforce',
    model: 'the model my org prompt template names',
    async complete({ system, user, signal }) {
      // The API reports no token counts I rely on, so usage stays empty.
      return { text: textOf(await post({ org, body: requestBody(system, user), signal })), usage: {} };
    }
  };
}

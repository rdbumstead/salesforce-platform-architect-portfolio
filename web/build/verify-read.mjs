/**
 * The run binding check for a signed preview read. The Site preview job of a pull request run
 * runs it after `glassops evidence verify-results` has passed, and before `preview-data.mjs
 * prepare` uses any production data.
 *
 * verify-results proves the statement was signed by Site Preview Read on main and that the
 * results folder matches it. It does not compare run ids. The statement holds the pull request
 * run the PERMIT was made for in pull_request.run_id and pull_request.run_attempt, and this
 * file compares both with the run that is checking.
 *
 *   node build/verify-read.mjs outcome --answer <dir>
 *     Reads the answer and writes signed=true to GITHUB_OUTPUT when it claims a read, else
 *     signed=false. Only a read carries a statement. Claiming anything else gives the build
 *     no production data, so there is nothing to sign.
 *
 *   node build/verify-read.mjs check --answer <dir> [--statement <file>]
 *     Reads the statement without rewriting it, compares pull_request.run_id and
 *     pull_request.run_attempt with GITHUB_RUN_ID and GITHUB_RUN_ATTEMPT, and checks that
 *     <dir>/op.site-export.out/results.json is a plain file. prepare reads that same file, so
 *     the data it uses is the data the statement covers. The statement defaults to
 *     <dir>/op.site-export.results.json. Exits 1 on any miss, with one line that names the
 *     check that failed.
 *
 * Nothing here writes a file except the GITHUB_OUTPUT line.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAX_ANSWER_BYTES, SIGNED_RESULTS, fileProblem, linkOnPath, readChecked } from './preview-data.mjs';

export const STATEMENT_NAME = 'op.site-export.results.json';
export const MAX_STATEMENT_BYTES = 1048576;
const WHOLE = /^[1-9][0-9]{0,11}$/;

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** A run id or attempt as GitHub or the statement may write it, a number or a string, or null. */
function wholeNumber(value) {
  const text = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  return typeof text === 'string' && WHOLE.test(text) ? text : null;
}

/**
 * Why the statement is not bound to this run, or null when it is.
 * @param {unknown} statement the parsed statement
 * @param {{GITHUB_RUN_ID?: string, GITHUB_RUN_ATTEMPT?: string}} env
 */
export function bindingProblem(statement, env) {
  const runId = wholeNumber(env.GITHUB_RUN_ID);
  const attempt = wholeNumber(env.GITHUB_RUN_ATTEMPT);
  if (!runId || !attempt) return 'GITHUB_RUN_ID and GITHUB_RUN_ATTEMPT are not set to whole numbers.';
  if (!isPlainObject(statement)) return 'The statement is not a JSON object.';
  const pr = statement.pull_request;
  if (!isPlainObject(pr)) return 'The statement has no pull_request block.';
  const statementRun = wholeNumber(pr.run_id);
  const statementAttempt = wholeNumber(pr.run_attempt);
  if (!statementRun) return 'The statement has no pull_request.run_id.';
  if (!statementAttempt) return 'The statement has no pull_request.run_attempt.';
  if (statementRun !== runId) return `The statement is for run ${statementRun}, and this run is ${runId}.`;
  if (statementAttempt !== attempt) return `The statement is for attempt ${statementAttempt}, and this attempt is ${attempt}.`;
  return null;
}

/** True when the answer file claims a read. A missing or unreadable answer is not a read. */
export function claimsRead(answerDir) {
  try {
    const answer = JSON.parse(readChecked(path.resolve(answerDir), 'answer.json', MAX_ANSWER_BYTES).toString('utf8'));
    return isPlainObject(answer) && answer.outcome === 'read';
  } catch (error) {
    return false;
  }
}

/**
 * The check command as a function.
 * @returns {{ ok: boolean, problem?: string, check?: string }} check names which check failed
 */
export function checkRead({ answer, statement, env = process.env }) {
  if (!answer) return { ok: false, check: 'run binding', problem: 'check needs --answer.' };
  const answerDir = path.resolve(answer);
  const statementFile = path.resolve(statement || path.join(answerDir, STATEMENT_NAME));
  let parsed;
  try {
    const bytes = readChecked(path.dirname(statementFile), path.basename(statementFile), MAX_STATEMENT_BYTES);
    parsed = JSON.parse(bytes.toString('utf8'));
  } catch (error) {
    const unreadable = error instanceof SyntaxError ? `${path.basename(statementFile)} is not JSON.` : error.message;
    return { ok: false, check: 'run binding', problem: unreadable };
  }
  const binding = bindingProblem(parsed, env);
  if (binding) return { ok: false, check: 'run binding', problem: binding };
  const link = linkOnPath(answerDir, path.dirname(SIGNED_RESULTS));
  const problem = link ? `${link} is a link.` : fileProblem(path.join(answerDir, SIGNED_RESULTS));
  if (problem) return { ok: false, check: 'signed results', problem };
  return { ok: true };
}

function flags(argv) {
  const values = {};
  for (let index = 0; index < argv.length; index += 2) {
    const name = argv[index];
    if (!name || !name.startsWith('--') || index + 1 >= argv.length) return null;
    values[name.slice(2)] = argv[index + 1];
  }
  return values;
}

function writeOutput(name, value) {
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
}

function main(argv) {
  const [command, ...rest] = argv;
  const options = flags(rest);
  if (!options || !options.answer || !['outcome', 'check'].includes(command)) {
    console.error('Usage: node build/verify-read.mjs outcome --answer <dir> | check --answer <dir> [--statement <file>]');
    return 2;
  }
  if (command === 'outcome') {
    writeOutput('signed', claimsRead(options.answer) ? 'true' : 'false');
    return 0;
  }
  const result = checkRead({ answer: options.answer, statement: options.statement });
  if (!result.ok) {
    console.error(`::error title=Site preview::The signed read failed the ${result.check} check: ${result.problem}`);
    return 1;
  }
  console.log('The signed read is bound to this run, and its results are the file the statement covers.');
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}

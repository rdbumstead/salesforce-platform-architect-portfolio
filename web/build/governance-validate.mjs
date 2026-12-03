/**
 * The test figures on the Governance page, read from the public validation file of each
 * governed deploy. The org's own tests, tests passed and coverage fields come from a test run
 * after the deploy, and no public record holds them, so they never ship. For each deploy run
 * with an all digit run id and a permit id, this reads <runId>-validate.json from the public
 * evidence release and keeps three figures: the tests run, the tests that failed and the
 * org wide coverage from the summed class lines. A figure the file does not back is left out.
 * A fetch or parse failure leaves the figures out, prints one warning and lets the build go on.
 */

export const EVIDENCE_BASE =
  'https://github.com/rdbumstead/salesforce-platform-architect-portfolio/releases/download/governance-evidence/';
export const EVIDENCE_CALL = 'GovernanceController.getGovernanceEvidence';
const RUN_ID_PATTERN = /^\d+$/;
const CLASS_LINES = /^salesforce\.coverage\..+\.lines$/;
const CLASS_COVERED = /^salesforce\.coverage\..+\.lines_covered$/;
const UNBACKED_FIELDS = ['testsRun', 'testsPassed', 'coverage'];

/** The fields this module adds to a governance run. The leak scan allows them by this list. */
export const VALIDATE_FIELDS = ['validateTestsRun', 'validateTestsFailed', 'validateCoverage'];

export const DEFAULTS = { concurrency: 4, timeoutMs: 15000 };

const isCount = (value) => typeof value === 'number' && Number.isInteger(value) && value >= 0;
const isLineCount = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** The address of a run's validation file, or null when the run id is not all digits. */
export function validateUrl(runId) {
  const id = typeof runId === 'string' || typeof runId === 'number' ? String(runId).trim() : '';
  return RUN_ID_PATTERN.test(id) ? `${EVIDENCE_BASE}${id}-validate.json` : null;
}

/** True for a governed deploy that has a validation file to fetch. */
export function wantsValidate(run) {
  return Boolean(
    run &&
      run.workflow === 'deploy' &&
      validateUrl(run.runId) &&
      typeof run.permitId === 'string' &&
      run.permitId.trim() !== ''
  );
}

/**
 * The org wide coverage percent from the class lines, to one decimal, or null when the facts
 * hold no class lines. A class with a bad figure makes the whole figure null.
 */
export function coverageFrom(facts) {
  let lines = 0;
  let covered = 0;
  let seen = 0;
  for (const [key, value] of Object.entries(facts)) {
    if (CLASS_LINES.test(key)) {
      if (!isLineCount(value)) return null;
      lines += value;
      seen += 1;
    } else if (CLASS_COVERED.test(key)) {
      if (!isLineCount(value)) return null;
      covered += value;
    }
  }
  if (seen === 0 || lines <= 0 || covered > lines) return null;
  return Math.round((covered / lines) * 1000) / 10;
}

/**
 * The figures a validation envelope backs, as { validateTestsRun, validateTestsFailed,
 * validateCoverage }. Throws when the envelope is not a validate result of the GlassOps schema.
 */
export function figuresFrom(envelope) {
  if (!envelope || typeof envelope !== 'object' || envelope.schema !== 'glassops.result/v1') {
    throw new Error('the schema is not glassops.result/v1');
  }
  if (envelope.step !== 'validate') throw new Error('the step is not validate');
  const facts = envelope.facts && typeof envelope.facts === 'object' ? envelope.facts : {};
  const figures = {};
  if (isCount(facts['salesforce.tests_total'])) figures.validateTestsRun = facts['salesforce.tests_total'];
  if (isCount(facts['salesforce.tests_failed'])) figures.validateTestsFailed = facts['salesforce.tests_failed'];
  const coverage = coverageFrom(facts);
  if (coverage !== null && Number.isFinite(coverage)) figures.validateCoverage = coverage;
  return figures;
}

/** Fetches and reads one run's validation file. Throws on any failure. */
export async function fetchFigures(runId, fetchFn, timeoutMs) {
  const url = validateUrl(runId);
  const response = await fetchFn(url, { redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  let envelope;
  try {
    envelope = JSON.parse(await response.text());
  } catch (error) {
    throw new Error('the file is not JSON');
  }
  return figuresFrom(envelope);
}

/** Takes the unbacked post deploy figures off every run. Returns the number of runs touched. */
export function stripUnbacked(runs) {
  let touched = 0;
  for (const run of runs) {
    if (!run || typeof run !== 'object') continue;
    const had = UNBACKED_FIELDS.filter((field) => field in run);
    had.forEach((field) => delete run[field]);
    if (had.length) touched += 1;
  }
  return touched;
}

/**
 * Adds the validation figures to each eligible run of one getGovernanceEvidence result, and
 * removes testsRun, testsPassed and coverage from every run whether or not a fetch worked.
 * It changes the result in place and returns it.
 */
export async function applyValidateFigures(result, options = {}) {
  const { fetchFn = globalThis.fetch, concurrency = DEFAULTS.concurrency, timeoutMs = DEFAULTS.timeoutMs, warn = console.warn } = options;
  if (!result || !Array.isArray(result.runs)) return result;
  stripUnbacked(result.runs);
  VALIDATE_FIELDS.forEach((field) =>
    result.runs.forEach((run) => {
      if (run && typeof run === 'object') delete run[field];
    })
  );
  const queue = result.runs.filter(wantsValidate);
  async function worker() {
    while (queue.length) {
      const run = queue.shift();
      try {
        Object.assign(run, await fetchFigures(run.runId, fetchFn, timeoutMs));
      } catch (error) {
        warn(`Governance validation file for run ${String(run.runId).trim()} not used: ${error.message}`);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
  return result;
}

/**
 * Applies the figures to every governance evidence read in a build's reads, keyed by read key.
 * Returns the reads.
 */
export async function applyToReads(reads, options = {}) {
  for (const [key, value] of Object.entries(reads)) {
    if (key === EVIDENCE_CALL || key.startsWith(`${EVIDENCE_CALL}|`)) {
      await applyValidateFigures(value, options);
    }
  }
  return reads;
}

/** Only the removal, with no fetch. For a build that reads saved or sample data. */
export function stripFromReads(reads) {
  for (const [key, value] of Object.entries(reads)) {
    if ((key === EVIDENCE_CALL || key.startsWith(`${EVIDENCE_CALL}|`)) && value && Array.isArray(value.runs)) {
      stripUnbacked(value.runs);
    }
  }
  return reads;
}

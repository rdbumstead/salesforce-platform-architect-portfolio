/**
 * The verify.smoke command in .github/glassops/prod.yaml. GlassOps runs it after a production
 * deploy, and a failure fails the run before the site and the agent are published.
 *
 * It asks the public API for its health with no token. The right answer is a refusal: status 401
 * with errorCode UNAUTHORIZED in the API's own JSON. Only my Apex writes that body, so it shows
 * the site domain answers, guests can reach Apex REST and the class still runs. It needs no
 * login and no secret, and one good answer costs one request.
 *
 * A slow start or a network fault gets three more tries, ten seconds apart.
 * Exit 0 when the API answered as expected, 1 when it did not.
 */
const HEALTH_URL =
  "https://ryan-bumstead-dev-ed.develop.my.site.com/portfoliovforcesite/services/apexrest/papi/health";
const TRIES = 4;
const WAIT_MS = 10000;
const TIMEOUT_MS = 20000;

/** Returns null when the answer is the API's own refusal, or what was wrong with it. */
function problem(status, text) {
  if (status !== 401) return `status ${status}, not 401`;
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return "status 401, but the body is not JSON";
  }
  if (!body || body.errorCode !== "UNAUTHORIZED" || !body.correlationId) {
    return "status 401, but not in the API's own error format";
  }
  return null;
}

async function check({
  fetchImpl = fetch,
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  log = console.log
} = {}) {
  for (let attempt = 1; attempt <= TRIES; attempt += 1) {
    let wrong;
    try {
      const response = await fetchImpl(HEALTH_URL, {
        headers: { Accept: "application/json" },
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS)
      });
      wrong = problem(response.status, await response.text());
    } catch (error) {
      wrong = `no answer (${error.name})`;
    }
    if (!wrong) {
      log(`API smoke: passed on try ${attempt}, the API answered for itself.`);
      return true;
    }
    log(`API smoke: try ${attempt} of ${TRIES}, ${wrong}.`);
    if (attempt < TRIES) await wait(WAIT_MS);
  }
  return false;
}

module.exports = { check, problem, HEALTH_URL, TRIES };

if (require.main === module) {
  check().then((passed) => {
    process.exitCode = passed ? 0 : 1;
  });
}

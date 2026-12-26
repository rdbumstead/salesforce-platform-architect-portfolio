/**
 * Counts the GlassOps page states about the tool, read from the tool's own source at the release
 * this site's deploy pins.
 *
 * Nothing is typed on the page. The build reads one tarball of the pinned tag, unpacks it in
 * memory and counts:
 *
 *   checks, canDeny   the checks that feed every deploy permit, and how many of them can deny
 *   goLines           lines of Go outside test files
 *   goTestLines       lines of Go in test files
 *   testFunctions     Go test functions, the lines that start with func Test
 *
 * The permit checks come from the gate itself. They are the guard, the validation.bound check,
 * every rule in policy.Default() and the validate_passed rule. A check can deny when its source
 * can return a Fail outcome. If the source no longer has the shape this reader expects, it throws
 * and the build shows the page's wording with no number. It never guesses.
 *
 * One request fetches the tarball, about 1.4 MB. The registry is asked once, to confirm the tag is
 * the image the deploy workflow pins by digest. The token goes to api.github.com only.
 */
import zlib from 'node:zlib';

const GIT_TAG = /^v\d{1,4}\.\d{1,4}\.\d{1,4}(-rc\.\d{1,3})?$/;
const IMAGE_TAG = /^\d{1,4}\.\d{1,4}\.\d{1,4}(-rc\.\d{1,3})?$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const REPO = /^[\w.-]+\/[\w.-]+$/;
const MAX_TARBALL_BYTES = 40 * 1024 * 1024;

const POLICY_FILE = 'internal/core/policy/policy.go';
const GATE_FILE = 'internal/cli/gate.go';

/** The text of every .go file in a gzipped tarball, by path without the top folder. */
export function goFilesOf(gzipped) {
  const tar = zlib.gunzipSync(gzipped, { maxOutputLength: 400 * 1024 * 1024 });
  const files = new Map();
  let offset = 0;
  let pendingPath = null;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const field = (from, to) => header.toString('utf8', from, to).replace(/\0.*$/s, '');
    const size = parseInt(field(124, 136).trim() || '0', 8);
    if (!Number.isInteger(size) || size < 0) throw new Error('the tarball has an unreadable entry size');
    const type = field(156, 157) || '0';
    const body = tar.subarray(offset + 512, offset + 512 + size);
    offset += 512 + Math.ceil(size / 512) * 512;
    if (type === 'x') {
      const match = /\d+ path=([^\n]*)\n/.exec(body.toString('utf8'));
      pendingPath = match ? match[1] : null;
      continue;
    }
    if (type === 'g') continue;
    const prefix = field(345, 500);
    const name = pendingPath ?? (prefix ? `${prefix}/${field(0, 100)}` : field(0, 100));
    pendingPath = null;
    if ((type === '0' || type === '\0') && name.endsWith('.go')) {
      files.set(name.split('/').slice(1).join('/'), body.toString('utf8'));
    }
  }
  return files;
}

const lineCount = (text) => {
  const lines = text.split('\n');
  return text.endsWith('\n') ? lines.length - 1 : lines.length;
};

/** The checks of a deny capable gate, worked out from the source. Throws on an unexpected shape. */
export function permitChecks(files) {
  const policy = files.get(POLICY_FILE);
  const gate = files.get(GATE_FILE);
  if (!policy || !gate) throw new Error('the policy source is not where this reader expects it');

  const body = /func Default\(\) \[\]Rule \{\n([\s\S]*?)\n\}/.exec(policy);
  const types = body ? [...body[1].matchAll(/^\s*([A-Z]\w*)\{\},?\s*$/gm)].map((match) => match[1]) : [];
  if (!types.length) throw new Error('policy.Default() has no rules this reader can read');

  const policyFiles = [...files].filter(([name]) => name.startsWith('internal/core/policy/') && !name.endsWith('_test.go'));
  let canDeny = 0;
  for (const type of types) {
    const owner = policyFiles.find(([, text]) => new RegExp(`func \\(${type}\\) Name\\(\\) string \\{ return "[a-z_]+" \\}`).test(text));
    if (!owner) throw new Error(`the rule ${type} has no name this reader can read`);
    if (/\bFail\b/.test(owner[1])) canDeny += 1;
  }

  // The gate puts the guard and validation.bound first, then the rules, then validate_passed.
  if (!/checks := \[\]policy\.Result\{guardCheck, bound\}/.test(gate)) throw new Error('the gate no longer starts its checks the way this reader expects');
  // From 1.10 the rule's name sits in a constant that validate_passed shares.
  const namesValidate =
    /const rule = "validate_passed"/.test(gate) || (/const validateRule = "validate_passed"/.test(gate) && /const rule = validateRule\b/.test(gate));
  if (!/vp := gr\.validatePassed\(/.test(gate) || !namesValidate) throw new Error('the gate no longer runs validate_passed the way this reader expects');
  const guardDenies = /Rule:\s*"guard",\s*Outcome:\s*policy\.Fail/.test(gate);
  const boundResults = [...gate.matchAll(/Rule:\s*"validation\.bound",\s*Outcome:\s*policy\.(\w+)/g)].map((match) => match[1]);
  if (!boundResults.length) throw new Error('validation.bound is not in the gate source');
  const boundDenies = boundResults.includes('Fail');
  const validatePassedDenies = /Rule:\s*rule,\s*Outcome:\s*policy\.Fail/.test(gate);

  const checks = 2 + types.length + 1;
  const denying = (guardDenies ? 1 : 0) + (boundDenies ? 1 : 0) + canDeny + (validatePassedDenies ? 1 : 0);
  return { checks, canDeny: denying };
}

/** Every count, from the files of the tag. */
export function countsOf(files) {
  let goLines = 0;
  let goTestLines = 0;
  let testFunctions = 0;
  for (const [name, text] of files) {
    if (name.endsWith('_test.go')) {
      goTestLines += lineCount(text);
      testFunctions += (text.match(/^func Test(?![a-z])\w*\(/gm) || []).length;
    } else {
      goLines += lineCount(text);
    }
  }
  return { ...permitChecks(files), goLines, goTestLines, testFunctions };
}

/** A saved or fresh set of counts held to one shape, or null. */
export function checkCounts(value) {
  if (!value || typeof value !== 'object') return null;
  const whole = (n) => Number.isInteger(n) && n >= 1 && n < 10_000_000;
  const { tag, checks, canDeny, goLines, goTestLines, testFunctions } = value;
  if (typeof tag !== 'string' || !GIT_TAG.test(tag)) return null;
  if (![checks, canDeny, goLines, goTestLines, testFunctions].every(whole) || canDeny > checks) return null;
  return { tag, checks, canDeny, goLines, goTestLines, testFunctions };
}

async function getJson(url, headers, get) {
  const response = await get(url, { headers, signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`${new URL(url).pathname} answered ${response.status}`);
  return response.json();
}

/**
 * The counts for the release a deploy workflow pins. The image tag is read from the workflow, the
 * registry confirms it is the pinned digest, and the source of that tag is counted.
 * @param {{repo: string, image: string, imageTag: string, digest: string}} pin
 */
export async function readGlassopsCounts({ repo, image, imageTag, digest }, { get = fetch, token } = {}) {
  if (!REPO.test(repo) || !REPO.test(image)) throw new Error('the repository or image is not in the expected shape');
  if (!IMAGE_TAG.test(imageTag || '')) throw new Error('the pinned image tag is not in the expected shape');
  if (!DIGEST.test(digest || '')) throw new Error('the pinned digest is not in the expected shape');
  const { token: registry } = await getJson(`https://ghcr.io/token?scope=repository:${image}:pull`, {}, get);
  const manifest = await get(`https://ghcr.io/v2/${image}/manifests/${imageTag}`, {
    method: 'HEAD',
    headers: {
      Authorization: `Bearer ${registry}`,
      Accept: 'application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json'
    },
    signal: AbortSignal.timeout(15000)
  });
  if (!manifest.ok || manifest.headers.get('docker-content-digest') !== digest) {
    throw new Error(`the image tag ${imageTag} is not the pinned digest`);
  }
  const tag = `v${imageTag}`;
  const response = await get(`https://api.github.com/repos/${repo}/tarball/${tag}`, {
    headers: { Accept: 'application/vnd.github+json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    signal: AbortSignal.timeout(60000)
  });
  if (!response.ok) throw new Error(`the source of ${tag} answered ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > MAX_TARBALL_BYTES) throw new Error('the source tarball is larger than expected');
  const counts = checkCounts({ tag, ...countsOf(goFilesOf(bytes)) });
  if (!counts) throw new Error('the counts are not in the expected shape');
  return counts;
}

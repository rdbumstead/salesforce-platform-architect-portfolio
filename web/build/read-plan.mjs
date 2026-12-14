/**
 * Writes the read request for a pull request preview, with no login.
 *
 * It bundles the routes the way the build does, plans every read each route makes
 * (build/plan.mjs) and keeps only the reads whose key main's own fixtures hold, because Site
 * Preview Read reads nothing else. The rest go in leftOut, so the preview shows their sample
 * data. The document reads depend on the org's document list, which this step cannot see, so
 * the request says expandDocs instead and the trusted read takes the documents from the org.
 *
 *   node build/read-plan.mjs --main-fixtures <main's web/fixtures/reads.json> --out <file>
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { planRoute } from './plan.mjs';
import { keyOf } from './export.mjs';
import { REQUEST_VERSION, canonicalRequest, validateRequest } from './preview-reads.mjs';

const DOC_CALL = '\0site:apex:SourceController.getDoc';

/**
 * The request for every route.
 * @param {object[]} routes from routes.mjs
 * @param {Map<string, Set<string>>} reachable module ids per route key, from bundle()
 * @param {Set<string>} mainKeys the read keys main's fixtures hold
 * @param {(route: object, modules: Set<string>, org: object) => object} plan planRoute by default
 * @returns {{ request: object | null, problems: string[] }}
 */
export function planRequest(routes, reachable, mainKeys, plan = planRoute) {
  const problems = [];
  const reads = new Map();
  let expandDocs = false;
  routes.forEach((route) => {
    const modules = reachable.get(route.key) || new Set();
    if (modules.has(DOC_CALL)) expandDocs = true;
    const planned = plan(route, modules, { docKeys: [] });
    problems.push(...planned.problems);
    planned.reads.forEach((read) => reads.set(keyOf(read), read));
  });
  const keys = [...reads.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const sent = keys.filter((key) => mainKeys.has(key)).map((key) => reads.get(key));
  const leftOut = keys.filter((key) => !mainKeys.has(key));
  const { request, problems: refused } = validateRequest({ version: REQUEST_VERSION, expandDocs, reads: sent, leftOut });
  return { request: request && { ...request, leftOut }, problems: [...problems, ...refused] };
}

function option(argv, name) {
  const at = argv.indexOf(name);
  return at >= 0 ? argv[at + 1] : null;
}

async function main(argv) {
  const out = option(argv, '--out');
  const mainFixtures = option(argv, '--main-fixtures');
  if (!out || !mainFixtures) {
    console.error('Usage: node build/read-plan.mjs --main-fixtures <file> --out <file>');
    return 2;
  }
  const mainKeys = new Set(Object.keys(JSON.parse(fs.readFileSync(mainFixtures, 'utf8'))));
  // Imported here so the tests of planRequest need no bundler.
  const { bundle } = await import('./bundle.mjs');
  const { readRoutes } = await import('./routes.mjs');
  const { resourceIndex } = await import('./resources.mjs');
  const { WEB_DIR } = await import('./site-plugin.mjs');
  const { routes } = readRoutes();
  const resourceUrls = new Map([...resourceIndex()].map(([name, resource]) => [name, resource.url]));
  // Inside web/.build (ignored by git), because the LWC compiler looks for its config file in
  // the folders above each entry, and a folder outside the repository has none.
  const scratch = path.join(WEB_DIR, '.build/read-plan');
  fs.rmSync(scratch, { recursive: true, force: true });
  try {
    const bundled = await bundle(routes, {
      outDir: path.join(scratch, 'dist'),
      entryDir: path.join(scratch, 'entries'),
      resourceUrls,
      minify: false
    });
    const { request, problems } = planRequest(routes, bundled.reachable, mainKeys);
    if (!request || problems.length) {
      console.error(`The read plan has problems:\n${problems.join('\n')}`);
      return 1;
    }
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    fs.writeFileSync(out, canonicalRequest(request));
    console.log(
      `Read request: ${request.reads.length} reads for ${routes.length} routes, ${request.leftOut.length} left out with sample data, documents ${request.expandDocs ? 'from the org list' : 'not read'}.`
    );
    return 0;
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((error) => {
      console.error(error.message);
      process.exit(1);
    });
}

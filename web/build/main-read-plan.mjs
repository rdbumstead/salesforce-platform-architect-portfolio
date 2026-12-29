/**
 * Writes the read request for the production build, with no login.
 *
 * It bundles the routes the way the build does and plans every read each route makes, the same
 * way build/read-plan.mjs does for a preview. Nothing is left out, because the production build
 * has no sample data to fall back on. The document reads depend on the org's document list,
 * which this step cannot see, so the request says expandDocs and the trusted read
 * (build/read-main.mjs) takes the documents from the org.
 *
 *   node build/main-read-plan.mjs --out <file>
 *
 * Exit 0 with the request written, 1 on a plan problem with nothing written, 2 on a usage error.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { planRoute } from "./plan.mjs";
import { planRequest } from "./read-plan.mjs";
import { canonicalRequest } from "./preview-reads.mjs";

/** The largest request the read PERMIT takes. A larger one would only be refused later. */
export const MAX_PLAN_BYTES = 262144;

/** Stands in for main's fixture keys, so the preview planner keeps every read. */
const EVERY_KEY = { has: () => true };

/**
 * The request for every route, as the bytes to write.
 * @param {object[]} routes from routes.mjs
 * @param {Map<string, Set<string>>} reachable module ids per route key, from bundle()
 * @returns {{ text: string | null, request: object | null, problems: string[] }}
 */
export function planMainRequest(
  routes,
  reachable,
  plan = planRoute,
  maxBytes = MAX_PLAN_BYTES
) {
  const planned = planRequest(routes, reachable, EVERY_KEY, plan);
  const problems = [...planned.problems];
  if (!planned.request || problems.length)
    return { text: null, request: null, problems };
  const { version, expandDocs, reads } = planned.request;
  const request = { version, expandDocs, reads };
  const text = canonicalRequest(request);
  const bytes = Buffer.byteLength(text);
  if (bytes > maxBytes) {
    return {
      text: null,
      request: null,
      problems: [
        `The request is ${bytes} bytes, over the ${maxBytes} the read takes`
      ]
    };
  }
  return { text, request, problems };
}

/** Writes the request, or nothing when the plan has a problem. */
export function writeMainRequest(
  out,
  routes,
  reachable,
  { plan, maxBytes, log = console } = {}
) {
  const { text, request, problems } = planMainRequest(
    routes,
    reachable,
    plan,
    maxBytes
  );
  if (!text) {
    log.error(`The read plan has problems:\n${problems.join("\n")}`);
    return 1;
  }
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  fs.writeFileSync(out, text);
  log.log(
    `Read request: ${request.reads.length} reads for ${routes.length} routes, ${Buffer.byteLength(text)} bytes, documents ${request.expandDocs ? "from the org list" : "not read"}.`
  );
  return 0;
}

async function main(argv) {
  const at = argv.indexOf("--out");
  const out = at >= 0 ? argv[at + 1] : null;
  if (!out) {
    console.error("Usage: node build/main-read-plan.mjs --out <file>");
    return 2;
  }
  // Imported here so the tests of the planning need no bundler.
  const { bundle } = await import("./bundle.mjs");
  const { readRoutes } = await import("./routes.mjs");
  const { resourceIndex } = await import("./resources.mjs");
  const { WEB_DIR } = await import("./site-plugin.mjs");
  const { routes } = readRoutes();
  const resourceUrls = new Map(
    [...resourceIndex()].map(([name, resource]) => [name, resource.url])
  );
  // Inside web/.build (ignored by git), because the LWC compiler looks for its config file in
  // the folders above each entry, and a folder outside the repository has none.
  const scratch = path.join(WEB_DIR, ".build/main-read-plan");
  fs.rmSync(scratch, { recursive: true, force: true });
  try {
    const bundled = await bundle(routes, {
      outDir: path.join(scratch, "dist"),
      entryDir: path.join(scratch, "entries"),
      resourceUrls,
      minify: false
    });
    return writeMainRequest(out, routes, bundled.reachable);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((error) => {
      console.error(error.message);
      process.exit(1);
    });
}

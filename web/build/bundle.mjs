/**
 * Compiles one entry per route with LWC OSS. Shared code lands in hashed chunks, so a
 * route loads only its own components plus what it shares with the others.
 */
import fs from 'node:fs';
import path from 'node:path';
import { rollup } from 'rollup';
import lwc from '@lwc/rollup-plugin';
import { nodeResolve } from '@rollup/plugin-node-resolve';
import terser from '@rollup/plugin-terser';
import { sitePlugin, LWC_DIR, SHIM_DIR, WEB_DIR } from './site-plugin.mjs';
import { codeString } from './code-string.mjs';

function slash(file) {
  return file.split(path.sep).join('/');
}

function tagOf(name) {
  return `c-${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
}

/**
 * A component name from a view file, checked before it goes into generated code. Component
 * folder names are identifiers, so anything else is refused rather than escaped.
 */
export function componentSpecifier(name) {
  if (!/^[a-z][A-Za-z0-9]*$/.test(String(name))) {
    throw new Error(`Not a component name: ${JSON.stringify(name)}`);
  }
  return codeString(`c/${name}`);
}

/** Small parts that the top of several pages needs, kept in the shell file with the layout. */
const SHELL_COMPONENTS = new Set([
  'contentsPills',
  'countUp',
  'pageIntro',
  'pillarRail',
  'portfolioThemeLayout',
  'siteHost'
]);

/**
 * Puts the layout, the engine and the small shared parts in one file, the shell. Every page
 * loads it first. The data call stubs go there too. Each is about 100 bytes, and on their own
 * they made up to five extra files that the main text of a page waited for (SPAP-246).
 */
export function shellChunk(id) {
  const file = slash(String(id)).replace(/^\0/, '');
  if (file.startsWith('site:apex:')) return 'shell';
  if (/\/node_modules\/(@lwc\/engine-dom|lwc)\//.test(file)) return 'shell';
  if (/\/web\/src\/shims\/(shadow-styles-boot|mount)\.js$/.test(file)) return 'shell';
  const component = file.match(/\/main\/default\/lwc\/([A-Za-z0-9]+)\//);
  return component && SHELL_COMPONENTS.has(component[1]) ? 'shell' : undefined;
}

/** The components that hold a page's h1. Each page places exactly one of them. */
export const HEADING_COMPONENTS = new Set([
  'apiReference',
  'caseHeader',
  'docsViewer',
  'heroBanner',
  'messagePage',
  'pageIntro'
]);

/**
 * How many of a route's components go in its entry: all of them up to the one with the page's
 * h1, so a bar placed above the heading never pushes the main text into the second round of
 * downloads (SPAP-246). A route with no heading component keeps its first component only.
 */
export function topCount(components) {
  const heading = components.findIndex((component) => HEADING_COMPONENTS.has(component.name));
  return (heading === -1 ? components.findIndex((component) => component.name) : heading) + 1;
}

/**
 * The source of one route's entry module. The layout and the top of the page, through its
 * heading, are in the entry, so the main text paints as soon as they run. Every later
 * component and the footer load as their own chunks after that and are added together, so the
 * first paint never waits for the heaviest component on the page.
 */
export function entrySource(route) {
  const lines = [
    // First, so the style adoption is in place before the engine reads attachShadow.
    `import ${codeString(slash(path.join(SHIM_DIR, 'shadow-styles-boot.js')))};`,
    `import { mount } from ${codeString(slash(path.join(SHIM_DIR, 'mount.js')))};`,
    `import Layout from 'c/portfolioThemeLayout';`
  ];
  const top = topCount(route.components);
  const names = [...new Set(route.components.slice(0, top).map((component) => component.name).filter(Boolean))];
  names.forEach((name, index) => lines.push(`import Top${index} from ${componentSpecifier(name)};`));
  const entries = route.components.map((component, position) => {
    const placed = component.section === undefined || component.section === null ? 'null' : String(Number(component.section));
    const placement = `section: ${placed}, column: ${codeString(component.column || '')}`;
    if (component.html !== undefined) return `{ html: ${codeString(component.html)}, ${placement} }`;
    const tag = codeString(tagOf(component.name));
    const props = codeString(component.props || {});
    if (position < top) {
      return `{ tag: ${tag}, ctor: Top${names.indexOf(component.name)}, props: ${props}, ${placement} }`;
    }
    return `{ tag: ${tag}, load: () => import(${componentSpecifier(component.name)}), props: ${props}, ${placement} }`;
  });
  const footer = route.layout === 'portfolio' ? `() => import('c/footer')` : 'null';
  const sections = codeString((route.sections || []).map(({ columns, tablet }) => ({ columns, tablet })));
  lines.push(
    `mount({ Layout, loadFooter: ${footer}, sections: ${sections}, trailingSpacer: ${Boolean(route.trailingSpacer)}, components: [${entries.join(', ')}] });`
  );
  return `${lines.join('\n')}\n`;
}

/**
 * @param {object[]} routes from routes.mjs
 * @param {object} options outDir (dist), minify, entryDir, resourceUrls (name to served URL),
 * productFacts (from product-facts.mjs)
 * @returns {Promise<{scripts: Map<string, string[]>, apexCalls: Set<string>, resources: Set<string>, reachable: Map<string, Set<string>>}>}
 * reachable holds, per route, every module id the route can load, dynamic imports included.
 */
export async function bundle(routes, options = {}) {
  const outDir = options.outDir || path.join(WEB_DIR, 'dist');
  const entryDir = options.entryDir || path.join(WEB_DIR, '.build/entries');
  fs.rmSync(entryDir, { recursive: true, force: true });
  fs.mkdirSync(entryDir, { recursive: true });
  const input = {};
  routes.forEach((route) => {
    const file = path.join(entryDir, `${route.key}.js`);
    fs.writeFileSync(file, entrySource(route));
    input[route.key] = file;
  });

  const apexCalls = new Set();
  const resources = new Set();
  const reachable = new Map();
  const graphPlugin = {
    name: 'route-graph',
    buildEnd() {
      Object.entries(input).forEach(([key, file]) => {
        const seen = new Set();
        const queue = [path.resolve(file)];
        while (queue.length) {
          const id = queue.shift();
          if (seen.has(id)) continue;
          seen.add(id);
          const info = this.getModuleInfo(id);
          if (!info) continue;
          queue.push(...info.importedIds, ...info.dynamicallyImportedIds);
        }
        reachable.set(key, seen);
      });
    }
  };
  const build = await rollup({
    input,
    plugins: [
      sitePlugin({ apexCalls, resources, resourceUrls: options.resourceUrls, productFacts: options.productFacts }),
      graphPlugin,
      lwc({
        rootDir: LWC_DIR,
        enableDynamicComponents: true,
        disableSyntheticShadowSupport: true
      }),
      nodeResolve({ rootDir: WEB_DIR, modulePaths: [path.join(WEB_DIR, 'node_modules')] })
    ],
    onwarn(warning, warn) {
      if (warning.code === 'CIRCULAR_DEPENDENCY') return;
      warn(warning);
    }
  });
  const { output } = await build.write({
    dir: path.join(outDir, 'assets'),
    format: 'es',
    entryFileNames: '[name]-[hash].js',
    chunkFileNames: 'chunk-[hash].js',
    manualChunks: shellChunk,
    plugins: options.minify === false ? [] : [terser()]
  });
  await build.close();

  const scripts = new Map();
  output.forEach((item) => {
    if (item.type === 'chunk' && item.isEntry) {
      scripts.set(item.name, [`/assets/${item.fileName}`, ...item.imports.map((name) => `/assets/${name}`)]);
    }
  });
  return { scripts, apexCalls, resources, reachable };
}

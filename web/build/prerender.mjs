/**
 * Prerenders every public page after the build.
 *
 *   node build/prerender.mjs [dist] [--mode text|full]
 *
 * It serves the built site on a private local port, opens each public route in headless
 * Chrome, waits until the page has finished mounting, and writes what it rendered into that
 * route's HTML inside site-root. Crawlers, link previews and AI assistants read the first
 * HTML response, so they now get the sections and not only the head and the summary. The page
 * still mounts the live components on load.
 *
 * Two modes. The default, text, writes one hidden block, <div data-prerender-text hidden>, ahead
 * of the static summary. It holds the text of every section as plain headings, paragraphs,
 * lists, tables and links, with no style, no script, no shadow root and no attribute but a
 * link's href. The page a visitor sees is the page the build wrote, so the first paint, the
 * requests and the layout do not change, and mount() removes the block when the live page
 * opens. The full mode (--mode full or PRERENDER_MODE=full) is the earlier prerender, which
 * writes the finished markup with its shadow roots and style sheets. It costs mobile LCP, so
 * I keep it only for the audit to compare against. The rest of this comment is about it.
 *
 * Full mode, in the live page: src/shims/mount.js builds the live components out of sight and
 * swaps them in once all of them are in place.
 *
 * Shadow DOM: the components run in native shadow roots. The browser is asked to create
 * every root serializable, and the root is read with getHTML, which writes each one as a
 * declarative shadow root. Adopted style sheets are not serialized by the browser, so each
 * distinct sheet is written once to assets/pr-<hash>.css and every root links the sheets it
 * adopted, in order. Without that the markup would parse into roots with no styles. Set
 * PRERENDER_STYLES=inline to copy the text into each root instead, for comparison.
 *
 * Data: the page is served from dist, so it reads the same inlined and recorded data the
 * build wrote. Nothing reaches Salesforce, and every request to another host is refused.
 * The local /api/features answer says every switch is live, so the forms are drawn the way
 * the production host draws them. Without it they would be drawn as the recorded note.
 *
 * The browser driver is not a dependency of this repo. It resolves playwright or
 * playwright-core from PRERENDER_MODULES (a node_modules folder), then the usual places.
 * Set CHROME_PATH to use an installed Chrome.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { TEXT_BLOCK_ATTR } from './static-summary.mjs';

export const MODES = ['text', 'full'];

const SITE_ROOT_BLOCK = /<div id="site-root">([\s\S]*?)<noscript>[\s\S]*?<\/noscript><\/div>/;

const ALL_LIVE = { contact: 'live', testimonial: 'live', coverLetter: 'live', apiLab: 'live', liveReads: 'live' };

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8'
};

/** Where a request path lives inside dist, the way Cloudflare Pages resolves it. */
export function resolveFile(distDir, urlPath) {
  const clean = decodeURIComponent(urlPath.split('?')[0].split('#')[0]);
  const relative = clean.replace(/^\/+/, '');
  const base = path.resolve(distDir);
  const candidates = relative === '' ? ['index.html'] : [relative, `${relative}.html`, path.join(relative, 'index.html')];
  for (const candidate of candidates) {
    const file = path.resolve(base, candidate);
    if (!file.startsWith(base + path.sep)) continue;
    if (fs.existsSync(file) && fs.statSync(file).isFile()) return file;
  }
  return null;
}

/** Serves dist on a free local port. Resolves with the server and its origin. */
export function serve(distDir) {
  const server = http.createServer((request, response) => {
    const url = request.url || '/';
    if (url.split('?')[0] === '/api/features') {
      response.writeHead(200, { 'content-type': TYPES['.json'] });
      response.end(JSON.stringify(ALL_LIVE));
      return;
    }
    const file = resolveFile(distDir, url);
    if (!file) {
      response.writeHead(404, { 'content-type': 'text/plain' });
      response.end('Not found');
      return;
    }
    response.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(response);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({ server, origin: `http://127.0.0.1:${server.address().port}` }));
  });
}

/**
 * Puts the rendered markup in place of site-root's contents. The static summary stays after
 * it with the hidden attribute, so a reader that skips the shadow roots still finds the page
 * links and the profile links. The no script note goes, because the page now shows without
 * a script. Throws when the page has no site-root block.
 */
export function inject(html, markup) {
  if (!SITE_ROOT_BLOCK.test(html)) throw new Error('The page has no site-root block to prerender into.');
  // A function replacement, so a dollar sign in the markup is never read as a pattern.
  return html.replace(SITE_ROOT_BLOCK, (all, summary) => {
    const kept = summary.trim().replace(/^<([a-z][a-z0-9]*)/i, '<$1 hidden');
    return `<div id="site-root" data-prerendered="true">${markup}${kept}</div>`;
  });
}

// ---- Text mode -------------------------------------------------------------------------

const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const RAW_TEXT_TAGS = new Set(['script', 'style', 'textarea', 'title']);

/** The elements the block keeps. Every other element is dropped and only its text is read. */
const KEPT_TAGS = new Set(
  'h1 h2 h3 h4 h5 h6 p ul ol li a table caption thead tbody tfoot tr th td strong em dl dt dd blockquote pre code figure figcaption'.split(' ')
);

/** Elements whose content is never page text. */
const SKIPPED_TAGS = new Set(['script', 'style', 'noscript', 'svg', 'link', 'meta', 'title', 'head', 'input', 'select', 'textarea', 'option', 'iframe', 'object', 'canvas', 'img']);

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function unescapeText(text) {
  return String(text).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, body) => {
    if (body[0] === '#') {
      const code = body[1].toLowerCase() === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
    }
    const named = NAMED_ENTITIES[body.toLowerCase()];
    return named === undefined ? all : named;
  });
}

const escapeText = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttribute = (text) => escapeText(text).replace(/"/g, '&quot;');

/** A small HTML reader for the browser's own serialization, which is always well formed. */
export function parseMarkup(source) {
  const root = { tag: '#root', attrs: {}, children: [] };
  const stack = [root];
  const open = /<([a-zA-Z][^\s/>]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/y;
  const attribute = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  const addText = (text) => {
    if (text) stack[stack.length - 1].children.push({ text });
  };
  let i = 0;
  while (i < source.length) {
    const lt = source.indexOf('<', i);
    if (lt === -1) {
      addText(source.slice(i));
      break;
    }
    addText(source.slice(i, lt));
    i = lt;
    if (source.startsWith('<!--', lt)) {
      const end = source.indexOf('-->', lt + 4);
      i = end === -1 ? source.length : end + 3;
      continue;
    }
    const close = /^<\/([a-zA-Z][^\s/>]*)[^>]*>/.exec(source.slice(lt, lt + 300));
    if (close) {
      const name = close[1].toLowerCase();
      const at = stack.map((node) => node.tag).lastIndexOf(name);
      if (at > 0) stack.length = at;
      i = lt + close[0].length;
      continue;
    }
    open.lastIndex = lt;
    const tag = open.exec(source);
    if (!tag) {
      addText('<');
      i = lt + 1;
      continue;
    }
    const name = tag[1].toLowerCase();
    const attrs = {};
    for (const match of tag[2].matchAll(attribute)) {
      attrs[match[1].toLowerCase()] = unescapeText(match[2] ?? match[3] ?? match[4] ?? '');
    }
    const node = { tag: name, attrs, children: [] };
    stack[stack.length - 1].children.push(node);
    i = lt + tag[0].length;
    if (RAW_TEXT_TAGS.has(name)) {
      const end = source.toLowerCase().indexOf(`</${name}`, i);
      const stop = end === -1 ? source.length : end;
      node.children.push({ text: source.slice(i, stop) });
      i = stop;
    } else if (!VOID_TAGS.has(name)) {
      stack.push(node);
    }
  }
  return root;
}

/** A link target the block may keep: web, mail and phone links and relative paths. */
function safeHref(value) {
  const href = String(value || '').replace(/[\u0000-\u0020\u007f]+/g, '');
  if (!href) return '';
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(href);
  return scheme && !['http', 'https', 'mailto', 'tel'].includes(scheme[1].toLowerCase()) ? '' : href;
}

/**
 * The most words one table keeps. On the nonprofit page one decision table held half of the
 * page's words, and the extra bytes cost LCP in the audit. Past this size I keep the first rows
 * that fit and drop the rest, on every page. A table whose first row is itself longer keeps that row.
 */
export const TABLE_WORD_LIMIT = 200;

/** A table cut to TABLE_WORD_LIMIT words by whole rows, with its first row always kept. */
export function trimTable(html, limit = TABLE_WORD_LIMIT) {
  if (countWords(html) <= limit) return html;
  let used = 0;
  let kept = 0;
  const cut = html.replace(/<tr>[\s\S]*?<\/tr>/g, (row) => {
    const words = countWords(row);
    if (kept > 0 && used + words > limit) return '';
    used += words;
    kept += 1;
    return row;
  });
  return cut.replace(/<(thead|tbody|tfoot)><\/\1>/g, '');
}

function textOf(nodes, env) {
  return nodes.map((node) => textOfNode(node, env)).join('');
}

function textOfNode(node, env) {
  if (node.text !== undefined) return escapeText(unescapeText(node.text));
  const { tag, attrs } = node;
  // Hidden content is not page text. A drawing's aria-hidden text still is, so only hidden counts.
  if (SKIPPED_TAGS.has(tag) || 'hidden' in attrs) return '';
  if (tag === 'template') return '';
  if (tag === 'slot') {
    const assigned = env ? env.assign(attrs.name || '') : [];
    return ` ${assigned.length ? textOf(assigned, env.outer) : textOf(node.children, env)} `;
  }
  const shadow = node.children.find((child) => child.tag === 'template' && 'shadowrootmode' in child.attrs);
  let inner;
  if (shadow) {
    // Content a page passes to a component shows where the component's own slot sits.
    const light = node.children.filter((child) => child !== shadow);
    const assign = (name) => light.filter((child) => (name ? child.attrs && child.attrs.slot === name : child.text !== undefined || !child.attrs.slot));
    inner = textOf(shadow.children, { assign, outer: env });
  } else {
    inner = textOf(node.children, env);
  }
  if (!KEPT_TAGS.has(tag)) return ` ${inner} `;
  if (!inner.trim()) return '';
  if (tag === 'a') {
    const href = safeHref(attrs.href);
    return href ? `<a href="${escapeAttribute(href)}">${inner}</a>` : inner;
  }
  const html = `<${tag}>${inner}</${tag}>`;
  return tag === 'table' ? trimTable(html) : html;
}

/**
 * The text block's content for a rendered page. It takes the markup the browser wrote for
 * site-root, with its declarative shadow roots, and returns the text as plain semantic HTML.
 * Content that a page hands to a component is placed where the component's slot is. Text is
 * escaped. A link keeps its href only when that is a web, mail, phone or relative target.
 */
export function textBlock(markup) {
  return textOf(parseMarkup(markup).children, null).replace(/\s+/g, ' ').replace(/> </g, '><').trim();
}

/** The words in a text block, for the log and for the audit. */
export function countWords(block) {
  return block
    .replace(/<[^>]+>/g, ' ')
    .split(/\s+/)
    .filter(Boolean).length;
}

const TEXT_BLOCK_PATTERN = new RegExp(`<div ${TEXT_BLOCK_ATTR} hidden>[\\s\\S]*?</div>`);

/**
 * Puts the text block first inside site-root. Everything else on the page stays as the build
 * wrote it, the summary and the no script note included. A block already there is replaced.
 * Throws when the page has no site-root block.
 */
export function injectText(html, block) {
  const start = '<div id="site-root">';
  if (!html.includes(start)) throw new Error('The page has no site-root block to prerender into.');
  const bare = html.replace(TEXT_BLOCK_PATTERN, '');
  // A function replacement, so a dollar sign in the text is never read as a pattern.
  return bare.replace(start, () => `${start}<div ${TEXT_BLOCK_ATTR} hidden>${block}</div>`);
}

function loadDriver() {
  const require = createRequire(import.meta.url);
  const paths = [process.env.PRERENDER_MODULES, process.cwd()].filter(Boolean);
  for (const name of ['playwright', 'playwright-core']) {
    try {
      return require(require.resolve(name, { paths }));
    } catch (error) {
      // try the next name
    }
  }
  throw new Error('No browser driver: install playwright-core and set PRERENDER_MODULES to its node_modules folder.');
}

/** Runs before any page script: every shadow root is created serializable. */
function makeRootsSerializable() {
  const attach = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function attachSerializable(init) {
    return attach.call(this, { ...init, serializable: true });
  };
}

/**
 * Runs in the page: puts a link marker in each root for every adopted sheet, in order, then
 * reads site-root with its roots. Returns the markup and the distinct sheet texts, where
 * marker N in the markup stands for sheet N. With inline set, the text goes in a style
 * element in each root instead and no sheets come back.
 */
function readMarkup(inline) {
  const root = document.getElementById('site-root');
  const seen = new Set();
  const sheets = [];
  const stats = { roots: 0, copies: 0 };
  const visit = (node) => {
    if (seen.has(node)) return;
    seen.add(node);
    if (node.shadowRoot) {
      const shadow = node.shadowRoot;
      stats.roots += 1;
      const texts = [...shadow.adoptedStyleSheets].map((sheet) => [...sheet.cssRules].map((rule) => rule.cssText).join('\n'));
      const parts = texts.map((text) => {
        stats.copies += text.length;
        if (inline) {
          const style = document.createElement('style');
          style.textContent = text;
          return style;
        }
        let index = sheets.indexOf(text);
        if (index === -1) index = sheets.push(text) - 1;
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = '#sheet-' + index;
        return link;
      });
      shadow.prepend(...parts);
      visit(shadow);
    }
    Array.from(node.children || []).forEach(visit);
  };
  visit(root);
  return { markup: root.getHTML({ serializableShadowRoots: true }), sheets, stats };
}

/** Writes each distinct sheet once under assets, named by its content, and points the markers at the files. */
export function shareSheets(distDir, markup, sheets) {
  fs.mkdirSync(path.join(distDir, 'assets'), { recursive: true });
  let out = markup;
  const files = [];
  sheets.forEach((text, index) => {
    const name = `pr-${crypto.createHash('sha256').update(text).digest('hex').slice(0, 10)}.css`;
    fs.writeFileSync(path.join(distDir, 'assets', name), text);
    files.push(name);
    out = out.split(`href="#sheet-${index}"`).join(`href="/assets/${name}"`);
  });
  return { markup: out, files };
}

/** Waits until the page has mounted every component and its markup has stopped changing. */
async function settled(page) {
  await page.waitForSelector('#site-root[data-ready]', { state: 'attached', timeout: 30000 });
  await page.waitForLoadState('networkidle', { timeout: 30000 });
  let last = -1;
  let steady = 0;
  for (let i = 0; i < 40 && steady < 3; i += 1) {
    const length = await page.evaluate(() => document.getElementById('site-root').getHTML({ serializableShadowRoots: true }).length);
    steady = length === last ? steady + 1 : 0;
    last = length;
    await page.waitForTimeout(200);
  }
  if (steady < 3) throw new Error('The page markup kept changing and never settled.');
}

/** Runs in the page: the markup of site-root with its shadow roots, with no sheet markers. */
function readRawMarkup() {
  return document.getElementById('site-root').getHTML({ serializableShadowRoots: true });
}

/**
 * Prerenders each public route. mode is text (the default) or full, and PRERENDER_MODE sets it
 * when the caller gives none.
 */
export async function prerender({ distDir, routes, log = () => {}, mode = process.env.PRERENDER_MODE || 'text' }) {
  if (!MODES.includes(mode)) throw new Error(`Unknown prerender mode "${mode}". Use text or full.`);
  const driver = loadDriver();
  const { server, origin } = await serve(distDir);
  const browser = await driver.chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
  const results = [];
  const inline = process.env.PRERENDER_STYLES === 'inline';
  try {
    const context = await browser.newContext({
      viewport: { width: Number(process.env.PRERENDER_WIDTH) || 390, height: 844 },
      reducedMotion: 'reduce',
      serviceWorkers: 'block'
    });
    await context.route('**/*', (route) => (route.request().url().startsWith(origin) ? route.continue() : route.abort()));
    await context.addInitScript(makeRootsSerializable);
    for (const route of routes.filter((entry) => entry.path)) {
      const page = await context.newPage();
      const problems = [];
      page.on('pageerror', (error) => problems.push(`script error: ${error.message}`));
      page.on('console', (message) => {
        if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) problems.push(`console error: ${message.text()}`);
      });
      try {
        await page.goto(`${origin}${route.path}`, { waitUntil: 'load' });
        await settled(page);
        if (mode === 'text') {
          const block = textBlock(await page.evaluate(readRawMarkup));
          const words = countWords(block);
          if (problems.length) throw new Error(problems.join(' | '));
          if (!words) throw new Error('the page rendered no text');
          const file = path.join(distDir, route.file);
          fs.writeFileSync(file, injectText(fs.readFileSync(file, 'utf8'), block));
          results.push({ path: route.path, bytes: block.length, words });
          log(`Prerendered ${route.path} as text (${words} words, ${block.length} characters).`);
          continue;
        }
        const read = await page.evaluate(readMarkup, inline);
        const shared = inline ? { markup: read.markup, files: [] } : shareSheets(distDir, read.markup, read.sheets);
        const markup = shared.markup;
        if (problems.length) throw new Error(problems.join(' | '));
        const file = path.join(distDir, route.file);
        const withMarkup = inject(fs.readFileSync(file, 'utf8'), markup);
        fs.writeFileSync(file, withMarkup);
        results.push({ path: route.path, bytes: markup.length, roots: read.stats.roots, copiedCss: read.stats.copies, distinctSheets: read.sheets.length });
        log(`Prerendered ${route.path} (${markup.length} characters, ${read.stats.roots} roots, ${read.stats.copies} characters of sheet text, ${read.sheets.length} distinct sheets).`);
      } catch (error) {
        throw new Error(`Prerender of ${route.path} failed: ${error.message}`);
      } finally {
        await page.close();
      }
    }
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
  return results;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const at = args.indexOf('--mode');
  const mode = at < 0 ? undefined : args.splice(at, 2)[1];
  const distDir = path.resolve(args[0] || fileURLToPath(new URL('../dist', import.meta.url)));
  const { readRoutes } = await import('./routes.mjs');
  const started = Date.now();
  prerender({ distDir, routes: readRoutes().routes, log: console.log, ...(mode ? { mode } : {}) })
    .then((results) => console.log(`Prerendered ${results.length} pages in ${Date.now() - started} ms.`))
    .catch((error) => {
      console.error(error.message);
      process.exit(1);
    });
}

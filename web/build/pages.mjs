/**
 * Writes one HTML page per route, the shared stylesheet, the analytics script, the data
 * files, sitemap.xml, llms.txt and robots.txt.
 *
 * The global head tags (icons, link preview image) and the GA4 bootstrap
 * come from the Salesforce site's own head markup, and each route's title, description and
 * link preview tags from its view, so both hosts read one source until cutover.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { SITE_DIR, SITE_ORIGIN } from './routes.mjs';
import { pageLayoutCss } from './layout.mjs';
import { copySmallFonts, splitInterFaces } from './small-fonts.mjs';
import { assertDescriptions, buildPerson, listedRoutes, llmsTxt, summaryBlock, summaryCss } from './static-summary.mjs';

/** Reads under this many characters are inlined in the page. Larger ones load on demand. */
export const INLINE_LIMIT = 12000;

const SALESFORCE_SITE = /https:\/\/[a-z0-9-]+\.develop\.my\.site\.com\/portfolio/g;

function hash(text, length = 10) {
  return crypto.createHash('sha256').update(text).digest('hex').slice(0, length);
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Characters that would end the script element or break it as a line. */
const UNSAFE_IN_SCRIPT = new RegExp('[<' + String.fromCharCode(0x2028, 0x2029) + ']', 'g');

/** JSON that is safe inside a script element. */
export function scriptJson(value) {
  return JSON.stringify(value).replace(UNSAFE_IN_SCRIPT, (c) => String.fromCharCode(92) + 'u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}

function resourcePath(text, resourceUrls) {
  const swap = (origin) => (all, name, rest) => {
    const url = resourceUrls.get(name);
    return url ? `${origin}${url}${rest}` : all;
  };
  return text
    .replace(/\{ basePath \}\/sfsites\/c\/resource\/([A-Za-z0-9_]+)((?:\/[^"'\s?]*)?)/g, swap(''))
    .replace(
      /https:\/\/[a-z0-9-]+\.develop\.my\.site\.com\/portfolio\/sfsites\/c\/resource\/([A-Za-z0-9_]+)((?:\/[^"'\s?]*)?)/g,
      swap(SITE_ORIGIN)
    );
}

/**
 * The analytics file: the GA4 bootstrap, then the lines that load the tag. The page defers this
 * file, so it never holds up the first paint, and it still runs before the page's own module.
 * The file asks for the tag itself, so the tag can never run before the bootstrap has taken the
 * from=sf mark off the address (SPAP-246).
 */
export function analyticsSource(bootstrap, loader) {
  if (!loader) return bootstrap;
  return `${bootstrap}
(function () {
  var tag = document.createElement('script');
  tag.async = true;
  tag.src = ${JSON.stringify(loader)};
  document.head.appendChild(tag);
})();
`;
}

/**
 * Splits the site's head markup into the tags every static page keeps, the GA4 bootstrap,
 * and the GA4 loader address.
 */
export function readHeadMarkup(resourceUrls, siteDir = SITE_DIR) {
  const app = JSON.parse(
    fs.readFileSync(path.join(siteDir, 'sfdc_cms__appPage/mainAppPage/content.json'), 'utf8')
  );
  const markup = app.contentBody.headMarkup;
  const keep = [];
  const perRoute = /property="og:(title|description|url)"|name="twitter:(title|description)"|name="description"/;
  for (const match of markup.matchAll(/<(link|meta)\b[^>]*>/g)) {
    const tag = match[0];
    if (perRoute.test(tag)) continue;
    if (/\/assets\/styles\/|\{ styles\//.test(tag)) continue;
    if (/rel="preload"/.test(tag)) continue;
    // The Salesforce copy carries noindex to stay out of search. The static site must not.
    if (/name="robots"/i.test(tag)) continue;
    keep.push(resourcePath(tag, resourceUrls).replace(SALESFORCE_SITE, SITE_ORIGIN));
  }
  // The head markup is this repo's own file, never visitor input. Tag names match in any case.
  const jsonLdMatch = markup.match(/<script\s+type="application\/ld\+json"\s*>([\s\S]*?)<\/script\s*>/i);
  // The static build writes its own Person block from export data, so the copy is not kept.
  const person = jsonLdMatch ? JSON.parse(jsonLdMatch[1]) : null;
  const inline = [...markup.matchAll(/<script\s*>([\s\S]*?)<\/script\s*>/gi)].map((m) => m[1]);
  const hidden = [...markup.matchAll(/<x-oasis-script\s+hidden="true"[^>]*>([\s\S]*?)<\/x-oasis-script\s*>/gi)].map((m) => m[1]);
  const loader = (markup.match(/<x-oasis-script\s+async\s+src="([^"]+)"/i) || [])[1] || null;
  return { tags: keep, person, analytics: [...hidden, ...inline].join('\n'), analyticsLoader: loader };
}

/** The site's global stylesheet, with its font addresses moved to /sr. */
export function siteStylesheet(siteDir = SITE_DIR) {
  const css = fs.readFileSync(path.join(siteDir, 'sfdc_cms__styles/styles_css/styles.css'), 'utf8');
  return css.replace(/url\((["']?)(?:\.\.\/)+resource\/([A-Za-z0-9_]+)\//g, 'url($1/sr/$2/');
}

/**
 * The page stylesheet: the layout and SLDS rules the live site gets from Salesforce, then
 * the site's own stylesheet, so the site's rules win where both set the same thing.
 */
export function pageStylesheet(siteDir = SITE_DIR) {
  return `${pageLayoutCss()}\n${siteStylesheet(siteDir)}`;
}

/**
 * Takes the code font's faces out of a stylesheet. Near the top of a page that font only draws
 * the </> mark on the View source button, and its 23 KB arrived ahead of the main text. Each
 * page carries the faces in a style that is off until the first paint (SPAP-246).
 */
export function splitLateFonts(css) {
  const late = [];
  const rest = css.replace(/@font-face\s*\{[^}]*\}\n*/g, (face) => {
    if (!/font-family:\s*["']?Fira Code/.test(face)) return face;
    late.push(face.trim());
    return '';
  });
  return { rest, late: late.join('\n') };
}

function writeHashed(distDir, name, extension, text) {
  const file = `assets/${name}-${hash(text)}.${extension}`;
  fs.mkdirSync(path.join(distDir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(distDir, file), text);
  return `/${file}`;
}

/** Splits a route's reads into those inlined in the page and those it fetches on demand. */
export function pageData(keys, reads, distDir, written) {
  const inline = {};
  const lazy = {};
  keys.forEach((key) => {
    if (!Object.prototype.hasOwnProperty.call(reads, key)) return;
    const text = JSON.stringify(reads[key]);
    if (text.length <= INLINE_LIMIT) {
      inline[key] = reads[key];
      return;
    }
    if (!written.has(key)) {
      const file = `data/${hash(text, 16)}.json`;
      fs.mkdirSync(path.join(distDir, 'data'), { recursive: true });
      fs.writeFileSync(path.join(distDir, file), text);
      written.set(key, `/${file}`);
    }
    lazy[key] = written.get(key);
  });
  return { inline, lazy };
}

function page({ route, routes, person, head, styles, lateFonts, scripts, data, analytics, fontPreload }) {
  const lines = [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(route.title)}</title>`
  ];
  if (route.description) lines.push(`<meta name="description" content="${escapeHtml(route.description)}">`);
  if (route.headTags) lines.push(route.headTags.trim());
  if (route.errorCode) lines.push('<meta name="robots" content="noindex">');
  // An error page is short, so the content region does not hold a full screen above its footer (F-60).
  if (route.errorCode) lines.push('<style>#site-root{--pf-region-min-height:0}</style>');
  lines.push(`<script type="application/ld+json">${scriptJson(person)}</script>`);
  lines.push(...head);
  if (route.path) lines.push(`<style>${summaryCss()}</style>`);
  if (fontPreload) lines.push(`<link rel="preload" href="${fontPreload}" as="font" type="font/woff2" crossorigin>`);
  lines.push(`<link rel="stylesheet" href="${styles}">`);
  if (lateFonts) lines.push(`<style data-late-fonts media="not all">${lateFonts}</style>`);
  scripts.slice(1).forEach((chunk) => lines.push(`<link rel="modulepreload" href="${chunk}">`));
  if (analytics) lines.push(`<script defer src="${analytics}"></script>`);
  if (route.autoRefresh) lines.push('<meta http-equiv="refresh" content="30">');
  lines.push(
    '</head>',
    '<body>',
    `<div id="site-root">${route.path ? `${summaryBlock({ route, routes, person })}
` : ''}<noscript><p>This site needs JavaScript to show its sections.</p></noscript></div>`,
    `<script type="application/json" id="site-data">${scriptJson(data)}</script>`,
    `<script type="module" src="${scripts[0]}"></script>`,
    '</body>',
    '</html>',
    ''
  );
  return lines.join('\n');
}

/**
 * @param {object} input routes, scripts (route key to script URLs), readKeys (route key to
 *   read keys), reads (all results by key), manifest, resourceUrls, distDir
 */
export function writePages(input) {
  const { routes, scripts, readKeys, reads, manifest, resourceUrls, distDir } = input;
  assertDescriptions(routes);
  const head = readHeadMarkup(resourceUrls);
  if (!head.person) throw new Error('The site head markup has no Person block to build the static pages from.');
  const person = buildPerson(head.person, reads);
  const smallFonts = copySmallFonts(distDir);
  const { rest, late: lateFonts } = splitLateFonts(splitInterFaces(pageStylesheet(), smallFonts));
  const styles = writeHashed(distDir, 'site', 'css', rest);
  const analytics = head.analytics ? writeHashed(distDir, 'analytics', 'js', analyticsSource(head.analytics, head.analyticsLoader)) : null;
  const fontPreload = smallFonts.get('400');
  const written = new Map();
  const build = {
    builtAt: manifest.builtAt,
    commit: manifest.commit || null,
    fixture: Boolean(manifest.fixture),
    // Public by design: the Turnstile widget needs it in the browser.
    turnstileSiteKey: process.env.TURNSTILE_SITE_KEY || null
  };
  routes.forEach((route) => {
    const { inline, lazy } = pageData(readKeys.get(route.key) || [], reads, distDir, written);
    const html = page({
      route,
      routes,
      person,
      head: head.tags,
      styles,
      lateFonts,
      scripts: scripts.get(route.key),
      data: { build: { ...build, routeName: route.routeName }, reads: inline, lazy },
      analytics,
      fontPreload
    });
    const file = path.join(distDir, route.file);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, html);
  });

  const day = String(manifest.builtAt || '').slice(0, 10);
  const listed = listedRoutes(routes, reads);
  const urls = listed
    .filter((route) => route.path)
    .map((route) => `  <url><loc>${SITE_ORIGIN}${route.path === '/' ? '/' : route.path}</loc>${day ? `<lastmod>${day}</lastmod>` : ''}</url>`);
  fs.writeFileSync(
    path.join(distDir, 'sitemap.xml'),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`
  );
  fs.writeFileSync(path.join(distDir, 'llms.txt'), llmsTxt({ routes: listed, person, origin: SITE_ORIGIN }));
  fs.writeFileSync(path.join(distDir, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${SITE_ORIGIN}/sitemap.xml\n`);
  return { styles, analytics, lazyFiles: written.size };
}

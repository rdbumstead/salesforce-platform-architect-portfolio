/**
 * Rollup plugin that lets the Salesforce site's own components build with LWC OSS.
 *
 * c/<name> resolves to the component folder in packages/portfolio-site, so the static site
 * and the Salesforce site compile the same files. Platform imports resolve to the small
 * shims in web/src/shims, and lightning-card, lightning-spinner and lightning-icon to the
 * native stand ins in web/src/modules/lightning.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { modeOf } from './calls.mjs';
import { adoptedCss } from './layout.mjs';
import { codeString } from './code-string.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const WEB_DIR = path.resolve(here, '..');
export const REPO_DIR = path.resolve(WEB_DIR, '..');
export const LWC_DIR = path.join(REPO_DIR, 'packages/portfolio-site/main/default/lwc');
export const SHIM_DIR = path.join(WEB_DIR, 'src/shims');
export const LIGHTNING_DIR = path.join(WEB_DIR, 'src/modules/lightning');

const VIRTUAL = '\0site:';

const SHIMS = {
  'lightning/navigation': 'navigation.js',
  'lightning/platformResourceLoader': 'resource-loader.js',
  'lightning/uiGraphQLApi': 'graphql.js',
  '@salesforce/community/basePath': 'base-path.js',
  '@salesforce/client/formFactor': 'form-factor.js',
  'c/siteHost': 'site-host.js'
};

/** The import name for the sheet that is adopted into every component's shadow root. */
export const ADOPTED_STYLES = 'site:adopted-styles';

const LIGHTNING_COMPONENTS = new Set(['card', 'spinner', 'icon']);

function slash(file) {
  return file.split(path.sep).join('/');
}

/** The file a c/<name> import names: the bundle's JS, or its CSS for a CSS only module. */
export function componentFile(name) {
  const js = path.join(LWC_DIR, name, `${name}.js`);
  if (fs.existsSync(js)) return js;
  const css = path.join(LWC_DIR, name, `${name}.css`);
  if (fs.existsSync(css)) return css;
  return null;
}

/*
 * Custom labels.
 *
 * When a piece of visible copy has to read the same in Apex and in a component, it goes in
 * one custom label in the labels folder below, and nowhere else. Three readers then share it.
 * Apex reads System.Label.<Name>. A component imports @salesforce/label/c.<Name>, and on the
 * Salesforce site the platform fills that in. The static build has no platform, so the shim
 * here reads the same labels file at build time and puts the value into the bundle. A label
 * the file does not hold fails the build, so a typo can never ship the label's name as copy.
 * A Jest test gets the label's own name back by default (c.<Name>), so a test that needs the
 * real text mocks the import with the value it reads from the same file.
 *
 * The static build always serves the value in the source file. A translation or a value
 * edited in the org does not reach it.
 */
export const LABELS_FILE = path.join(
  REPO_DIR,
  'packages/portfolio-site/main/default/labels/CustomLabels.labels-meta.xml'
);

const LABEL_PREFIX = '@salesforce/label/';

const XML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function xmlText(text) {
  return text.replace(/&(amp|lt|gt|quot|apos);/g, (match, name) => XML_ENTITIES[name]);
}

/**
 * Every label in a CustomLabels file, by API name. A missing file holds no labels.
 * @param {string} file the labels metadata file
 * @returns {Map<string, string>} API name to value
 */
export function readLabels(file = LABELS_FILE) {
  const labels = new Map();
  if (!fs.existsSync(file)) return labels;
  const xml = fs.readFileSync(file, 'utf8');
  // A tag may hold a line break before its closing bracket, as the XML formatter writes a
  // long value, so each pattern allows white space there.
  for (const [, block] of xml.matchAll(/<labels\s*>([\s\S]*?)<\/labels\s*>/g)) {
    const name = /<fullName\s*>([\s\S]*?)<\/fullName\s*>/.exec(block);
    const value = /<value\s*>([\s\S]*?)<\/value\s*>/.exec(block);
    if (name && value) labels.set(name[1].trim(), xmlText(value[1]));
  }
  return labels;
}

export function sitePlugin(options = {}) {
  const apexCalls = options.apexCalls || new Set();
  const resources = options.resources || new Set();
  const resourceUrls = options.resourceUrls || new Map();
  const labelsFile = options.labelsFile || LABELS_FILE;
  let labels = null;
  return {
    name: 'portfolio-site',
    resolveId(source) {
      // One engine for every file. The components live outside web/, and resolving lwc from
      // there would find a second copy in the repo's own node_modules.
      if (source === 'lwc' || source.startsWith('@lwc/')) {
        return this.resolve(source, path.join(WEB_DIR, 'package.json'), { skipSelf: true });
      }
      if (SHIMS[source]) return path.join(SHIM_DIR, SHIMS[source]);
      if (source === ADOPTED_STYLES) return `${VIRTUAL}adopted-styles`;
      if (source === '@salesforce/apex') return `${VIRTUAL}apex-core`;
      if (source.startsWith('@salesforce/apex/')) return `${VIRTUAL}apex:${source.slice(17)}`;
      if (source.startsWith('@salesforce/resourceUrl/')) {
        return `${VIRTUAL}resource:${source.slice(24)}`;
      }
      if (source.startsWith(LABEL_PREFIX)) {
        const name = source.slice(LABEL_PREFIX.length);
        if (!/^c\.[A-Za-z][A-Za-z0-9_]*$/.test(name)) {
          this.error(`No static site shim for ${source}. Import a label as @salesforce/label/c.<Name>`);
        }
        return `${VIRTUAL}label:${name.slice(2)}`;
      }
      if (source.startsWith('@salesforce/')) {
        this.error(`No static site shim for ${source}`);
      }
      if (source.startsWith('lightning/')) {
        const name = source.slice(10);
        if (LIGHTNING_COMPONENTS.has(name)) return path.join(LIGHTNING_DIR, name, `${name}.js`);
        this.error(`No static site stand in for ${source}`);
      }
      if (/^c\/[A-Za-z0-9_]+$/.test(source)) {
        const file = componentFile(source.slice(2));
        if (!file) this.error(`No component folder for ${source}`);
        return file;
      }
      return null;
    },
    load(id) {
      if (!id.startsWith(VIRTUAL)) return null;
      const spec = id.slice(VIRTUAL.length);
      if (spec === 'adopted-styles') return `export default ${codeString(adoptedCss())};`;
      const apexShim = JSON.stringify(slash(path.join(SHIM_DIR, 'apex.js')));
      if (spec === 'apex-core') {
        return `export { refreshApex, getSObjectValue } from ${apexShim};`;
      }
      if (spec.startsWith('apex:')) {
        const call = spec.slice(5);
        apexCalls.add(call);
        return `import { apexMethod } from ${apexShim};\nexport default apexMethod(${JSON.stringify(call)}, ${JSON.stringify(modeOf(call))});`;
      }
      if (spec.startsWith('resource:')) {
        const name = spec.slice(9);
        resources.add(name);
        const url = resourceUrls.get(name);
        if (!url) this.error(`No static resource named ${name}`);
        return `export default ${JSON.stringify(url)};`;
      }
      if (spec.startsWith('label:')) {
        const name = spec.slice(6);
        if (!labels) labels = readLabels(labelsFile);
        if (!labels.has(name)) {
          this.error(
            `No custom label named ${name} in ${slash(path.relative(REPO_DIR, labelsFile))}. Add it there or fix the import of @salesforce/label/c.${name}`
          );
        }
        return `export default ${codeString(labels.get(name))};`;
      }
      return null;
    },
    transform(code) {
      // The LWC engine reads process.env.NODE_ENV, which a browser does not have.
      if (!code.includes('process.env.NODE_ENV')) return null;
      return { code: code.replace(/process\.env\.NODE_ENV/g, '"production"'), map: null };
    }
  };
}

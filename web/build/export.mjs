/**
 * Reads the site's data from Salesforce through the allowlisted export (/site/export) and
 * the UI API GraphQL endpoint, as the build user the Salesforce CLI is signed in as. The
 * GraphQL rows then lose every unverified skill and project (see verified.mjs), found by a
 * SOQL query for their Ids.
 *
 * The access token comes from `sf org display` and stays in memory. It is never printed,
 * written to a file or put in an error message. When the API refuses that token (some CLI
 * versions hand back one it rejects), each request goes through `sf api request rest`
 * instead, which signs itself in.
 */
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readKey } from '../src/shims/site-data.js';
import { graphqlParams } from '../src/shims/graphql.js';
import { VERIFIED_OBJECTS, unverifiedQuery, dropUnverified } from './verified.mjs';
import { WEB_DIR } from './site-plugin.mjs';

export const DATA_DIR = path.join(WEB_DIR, '.data');
export const API_VERSION = 'v62.0';
const PARALLEL = 4;

/**
 * One argument, checked for a quoted cmd string. cmd has no escape for a quote or a line
 * break, and it expands %NAME% even inside quotes, so an argument holding any of those is
 * refused instead of passed on. A percent encoded address is fine, because its pieces between
 * percent signs, such as 7B or 22call, name no variable.
 */
export function cmdArgument(arg, env = process.env) {
  const text = String(arg);
  // eslint-disable-next-line no-control-regex
  if (/["\u0000-\u001f]/.test(text)) {
    throw new Error('An sf argument holds a quote or a control character, which cmd cannot carry safely.');
  }
  const names = new Set(Object.keys(env).map((name) => name.toUpperCase()));
  const expands = text
    .split('%')
    .slice(1, -1)
    .some((piece) => names.has(piece.split(':')[0].toUpperCase()));
  if (expands) {
    throw new Error('An sf argument holds a %NAME% that cmd would expand.');
  }
  return text;
}

/**
 * How to run the sf CLI. On Windows sf is a .cmd file, which Node runs only through the
 * shell, so each argument is checked and quoted for cmd. No argument comes from a visitor.
 */
export function sfCommand(args, options = {}, platform = process.platform) {
  if (platform === 'win32') {
    const quoted = args.map((arg) => `"${cmdArgument(arg)}"`).join(' ');
    return { file: `sf ${quoted}`, args: [], options: { ...options, shell: true } };
  }
  return { file: 'sf', args, options };
}

/** The org the CLI is signed in to, by alias or username. Never a default. */
export function connect(targetOrg) {
  if (!targetOrg) {
    throw new Error('Set SF_TARGET_ORG to the alias of the org the build user is signed in to.');
  }
  const command = sfCommand(['org', 'display', '--target-org', targetOrg, '--json'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore']
  });
  let raw;
  try {
    raw = execFileSync(command.file, command.args, command.options);
  } catch (error) {
    raw = error.stdout || '';
  }
  const result = (JSON.parse(raw || '{}') || {}).result || {};
  if (!result.accessToken || !result.instanceUrl) {
    throw new Error(`The Salesforce CLI has no session for ${targetOrg}.`);
  }
  return {
    orgId: result.id,
    username: result.username,
    // A scratch org is the only kind the CLI reports with a Dev Hub and an expiry date.
    isScratch: Boolean(result.devHubId && result.expirationDate),
    instanceUrl: result.instanceUrl.replace(/\/+$/, ''),
    token: result.accessToken,
    targetOrg,
    viaCli: undefined
  };
}

/** One request through `sf api request rest`, parsed into status and JSON body. */
function cliRequest(connection, url, init = {}) {
  const relative = url.slice(connection.instanceUrl.length);
  const args = ['api', 'request', 'rest', relative, '--target-org', connection.targetOrg, '--include'];
  let bodyFile;
  if (init.method && init.method !== 'GET') args.push('--method', init.method);
  if (init.body) {
    bodyFile = path.join(os.tmpdir(), `site-export-${process.pid}-${Math.random().toString(36).slice(2)}.json`);
    fs.writeFileSync(bodyFile, init.body);
    args.push('--body', `@${bodyFile}`);
  }
  const command = sfCommand(args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return new Promise((resolve) => {
    execFile(command.file, command.args, command.options, (error, stdout) => {
      if (bodyFile) fs.rmSync(bodyFile, { force: true });
      const text = String(stdout || '');
      const status = Number((text.match(/^HTTP\/[0-9.]+ (\d{3})/m) || [])[1] || 0);
      // The CLI prints the status line and headers, then the body with no blank line between.
      const start = text.search(/^[{[]/m);
      let body;
      try {
        body = JSON.parse(start >= 0 ? text.slice(start).trim() : '');
      } catch (parseError) {
        body = undefined;
      }
      resolve({ status, body });
    });
  });
}

async function request(connection, url, init = {}) {
  connection.requests = (connection.requests || 0) + 1;
  if (connection.viaCli === undefined) {
    const probe = await fetch(`${connection.instanceUrl}/services/data/${API_VERSION}/limits`, {
      headers: { Authorization: `Bearer ${connection.token}` }
    }).catch(() => ({ status: 0 }));
    connection.requests += 1;
    connection.viaCli = probe.status !== 200;
  }
  if (connection.viaCli) return cliRequest(connection, url, init);
  const response = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${connection.token}`, Accept: 'application/json', ...(init.headers || {}) }
  });
  const text = await response.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch (error) {
    body = undefined;
  }
  return { status: response.status, body };
}

/** An answer for one read: its result, or an error that names it. */
function resultOf({ call, params }, status, body) {
  if (status !== 200 || !body || body.error || body.call !== call) {
    const reason = body && body.error ? `${body.error}: ${body.message}` : `HTTP ${status}`;
    throw new Error(`Export of ${call} ${JSON.stringify(params)} failed (${reason})`);
  }
  return body.result;
}

/** Settles one waiting read from its answer. */
function settle(read, status, body) {
  try {
    read.resolve(resultOf(read, status, body));
  } catch (error) {
    read.reject(error);
  }
}

/** One read in a request of its own. */
async function sendOne(connection, read) {
  const query = new URLSearchParams({ call: read.call });
  if (Object.keys(read.params).length) query.set('params', JSON.stringify(read.params));
  const { status, body } = await request(connection, `${connection.instanceUrl}/services/apexrest/site/export?${query}`);
  settle(read, status, body);
}

/** The longest list one address carries. Windows allows a command of about 8,000 characters. */
const MAX_LIST_CHARS = 6000;

/** The address for the first reads that fit in one list, and how many it holds. */
function listAddress(connection, reads) {
  const asked = [];
  let query = '';
  for (const { call, params } of reads) {
    asked.push(Object.keys(params).length ? { call, params } : { call });
    const longer = String(new URLSearchParams({ calls: JSON.stringify(asked) }));
    if (query && longer.length > MAX_LIST_CHARS) {
      asked.pop();
      break;
    }
    query = longer;
  }
  return { url: `${connection.instanceUrl}/services/apexrest/site/export?${query}`, count: asked.length };
}

/**
 * Sends the waiting reads as lists. The export answers in order and may stop early to stay inside
 * its limits, so the reads it did not reach go in the next list. An org without the list answers
 * with its allowlist, and then each read is sent on its own, a few at a time. A scheduled build
 * can run before the Apex that serves lists is deployed.
 */
async function sendAll(connection, reads) {
  let waiting = reads;
  while (waiting.length > 1 && connection.listsCalls !== false) {
    const { url, count } = listAddress(connection, waiting);
    const { status, body } = await request(connection, url);
    if (status === 200 && body && body.calls) {
      connection.listsCalls = false;
      break;
    }
    const answers = status === 200 && body && Array.isArray(body.results) ? body.results : [];
    if (!answers.length || answers.length > count) {
      waiting.forEach((read) => settle(read, status, body && body.error ? body : undefined));
      return;
    }
    answers.forEach((answer, index) => settle(waiting[index], status, answer));
    waiting = waiting.slice(answers.length);
  }
  const queue = [...waiting];
  async function worker() {
    while (queue.length) await sendOne(connection, queue.shift());
  }
  await Promise.all(Array.from({ length: PARALLEL }, worker));
}

const waitingReads = new WeakMap();

/**
 * One allowlisted Apex call through the export. Calls started together share a request, so a
 * caller that needs many reads starts them all and awaits them, and the org counts few API calls.
 */
export function exportCall(connection, call, params) {
  return new Promise((resolve, reject) => {
    const read = { call, params: params || {}, resolve, reject };
    if (waitingReads.has(connection)) {
      waitingReads.get(connection).push(read);
      return;
    }
    const reads = [read];
    waitingReads.set(connection, reads);
    setImmediate(() => {
      waitingReads.delete(connection);
      // Rejecting a read that is already settled does nothing, so this reaches only the rest.
      sendAll(connection, reads).catch((error) => reads.forEach((each) => each.reject(error)));
    });
  });
}

/** The export's own list of the calls it serves. */
export async function exportAllowlist(connection) {
  const { status, body } = await request(connection, `${connection.instanceUrl}/services/apexrest/site/export`);
  if (status !== 200 || !body || !body.calls) throw new Error(`Export allowlist failed (HTTP ${status})`);
  return body.calls;
}

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&#x27;': "'" };

/**
 * The recorded GraphQL response carries text HTML encoded, such as "AI &amp; Innovation". The
 * Lightning wire on the Salesforce site hands the component the plain text, and a component
 * escapes what it prints. So the build decodes each string once, in one pass, and a literal
 * "&amp;amp;" comes out as "&amp;".
 */
export function decodeEntities(value) {
  if (typeof value === 'string') return value.replace(/&(?:amp|lt|gt|quot|#39|#x27);/g, (match) => ENTITIES[match]);
  if (Array.isArray(value)) return value.map(decodeEntities);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, decodeEntities(item)]));
  }
  return value;
}

/** One GraphQL query as the build user. */
export async function graphqlCall(connection, query, variables) {
  const { status, body } = await request(connection, `${connection.instanceUrl}/services/data/${API_VERSION}/graphql`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(variables ? { query, variables } : { query })
  });
  if (status !== 200 || !body) throw new Error(`GraphQL query failed (HTTP ${status})`);
  if (body.errors && body.errors.length) {
    throw new Error(`GraphQL query failed: ${body.errors.map((error) => error.message).join('; ')}`);
  }
  return { data: decodeEntities(body.data), errors: [] };
}

/**
 * The Ids of every unverified skill and project, through the REST query endpoint as the build
 * user, who can read Is_Verified__c on both objects. This is a SOQL read and not an export call
 * on purpose: no page imports it, so it does not belong on the export allowlist, and it needs
 * no Apex. A failed read fails the build, so unverified rows are never published by mistake.
 * @returns {Promise<Set<string>>}
 */
export async function unverifiedIds(connection) {
  const ids = new Set();
  for (const object of VERIFIED_OBJECTS) {
    let url = `${connection.instanceUrl}/services/data/${API_VERSION}/query?q=${encodeURIComponent(unverifiedQuery(object))}`;
    while (url) {
      const { status, body } = await request(connection, url);
      if (status !== 200 || !body || !Array.isArray(body.records)) {
        throw new Error(`Reading the unverified ${object} Ids failed (HTTP ${status})`);
      }
      body.records.forEach((record) => ids.add(record.Id));
      url = body.nextRecordsUrl ? `${connection.instanceUrl}${body.nextRecordsUrl}` : null;
    }
  }
  return ids;
}

/** The key a read is filed under, the same key the browser shims look up. */
export function keyOf(read) {
  if (read.call === 'graphql') {
    return readKey('graphql', graphqlParams({ query: read.query, variables: read.variables }));
  }
  return readKey(read.call, read.params);
}

/** The export's answer to a call it does not serve, such as a read a pull request adds. */
export const NOT_YET_SERVED = /NOT_ALLOWED: Unknown call/;

/**
 * Runs every read once. They start together, so the export calls share requests. A preview build may pass `fallback`, sample results by
 * read key: a read the org does not serve yet (a pull request that adds one, before it deploys)
 * then takes its sample result, and its key is added to `usedFallback`. Every other failure still
 * fails, a GraphQL read's included, and a production build passes no fallback, so it fails on any
 * read it cannot get.
 * @returns {Promise<Record<string, any>>} results by read key
 */
export async function runReads(connection, reads, { fallback, usedFallback = [] } = {}) {
  const unique = new Map();
  reads.forEach((read) => unique.set(keyOf(read), read));
  const entries = [...unique.entries()];
  const results = {};
  const unverified = entries.some(([, read]) => read.call === 'graphql') ? await unverifiedIds(connection) : new Set();
  let dropped = 0;
  async function run([key, read]) {
    if (read.call === 'graphql') {
      const response = await graphqlCall(connection, read.query, read.variables);
      const filtered = dropUnverified(response, unverified);
      dropped += filtered.dropped;
      results[key] = filtered.response;
      return;
    }
    try {
      results[key] = await exportCall(connection, read.call, read.params);
    } catch (error) {
      const known = fallback && Object.prototype.hasOwnProperty.call(fallback, key);
      if (!known || !NOT_YET_SERVED.test(error.message)) throw error;
      results[key] = fallback[key];
      usedFallback.push(key);
    }
  }
  await Promise.all(entries.map(run));
  console.log(`Verified filter: ${unverified.size} unverified skills and projects, ${dropped} GraphQL rows dropped`);
  if (usedFallback.length) {
    console.log(`Preview: the org does not serve ${usedFallback.join(', ')} yet, so this preview shows its sample data.`);
  }
  return results;
}

/**
 * Writes the results and the manifest that says where and when they were read. It replaces
 * only those two files. The folder can hold other files, such as web/fixtures/recorded and
 * the fixture resume snapshot, and a refresh of the reads must leave them alone.
 */
export function writeData(results, manifest, dir = DATA_DIR) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'reads.json'), JSON.stringify(results));
  fs.writeFileSync(path.join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
}

export function readData(dir) {
  const manifestFile = path.join(dir, 'manifest.json');
  const readsFile = path.join(dir, 'reads.json');
  if (!fs.existsSync(manifestFile) || !fs.existsSync(readsFile)) return null;
  return {
    manifest: JSON.parse(fs.readFileSync(manifestFile, 'utf8')),
    reads: JSON.parse(fs.readFileSync(readsFile, 'utf8'))
  };
}

/** The resume snapshot: a build only read that no page shows. */
export const SNAPSHOT_CALL = 'ResumeSnapshotService.getSnapshot';
/**
 * Where the snapshot goes. Pages Functions code can import it, and Cloudflare never serves a
 * file under functions/ as a page or an asset. It holds unverified items, so it must never be
 * written under dist or public, and a real export of it must never be committed.
 */
export const SNAPSHOT_FILE = path.join(WEB_DIR, 'functions/_generated/resume-snapshot.json');
/** The snapshot a fixture build uses, exported from a seeded scratch org. */
export const FIXTURE_SNAPSHOT_FILE = path.join(WEB_DIR, 'fixtures/resume-snapshot.json');
const SERVED_DIRS = [path.join(WEB_DIR, 'dist'), path.join(WEB_DIR, 'public')];

export const SNAPSHOT_ITEM_TYPES = ['headline', 'summary', 'bullet', 'skill', 'project', 'certification'];
const TOP_KEYS = ['version', 'generatedAt', 'owner', 'roles', 'items'];
const ROLE_KEYS = ['id', 'employer', 'title', 'start', 'end', 'current'];
const ITEM_KEYS = ['id', 'type', 'roleId', 'text', 'titleFamily', 'value', 'solution', 'problem', 'part', 'decision', 'tags', 'priority', 'verified', 'visibility'];
/** The text a project carries, each key null when its field is blank. */
const PROJECT_KEYS = ['value', 'solution', 'problem', 'part', 'decision'];
/** Keys only some item types carry: roleId on bullets, titleFamily on headlines and summaries, and the project text on projects. */
const TYPE_KEYS = {
  roleId: ['bullet'],
  titleFamily: ['headline', 'summary'],
  ...Object.fromEntries(PROJECT_KEYS.map((key) => [key, ['project']]))
};

/** The keys an item of this type carries, in contract order. */
export function itemKeys(type) {
  return ITEM_KEYS.filter((key) => !TYPE_KEYS[key] || TYPE_KEYS[key].includes(type));
}
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function ordered(source, keys) {
  return Object.fromEntries(keys.map((key) => [key, source[key] === undefined ? null : source[key]]));
}

/**
 * The export leaves out null fields, so a role with no end date and an item with no role come
 * back without the key. This puts each object in the contract's key order, with a missing
 * value as null. roleId stays on bullets only, titleFamily on headlines and summaries only, and
 * the project text on projects only. An org that does not send a project key yet reads as null.
 */
export function normalizeSnapshot(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  return {
    ...raw,
    owner: raw.owner && typeof raw.owner === 'object' ? ordered(raw.owner, ['name', 'currentEmployer']) : raw.owner,
    roles: Array.isArray(raw.roles) ? raw.roles.map((role) => ordered(role, ROLE_KEYS)) : raw.roles,
    items: Array.isArray(raw.items)
      ? raw.items.map((item) => ordered(item, itemKeys(item.type)))
      : raw.items
  };
}

const isText = (value) => typeof value === 'string' && value.trim() !== '';

function checkRoles(roles, owner, problems) {
  const ids = new Set();
  roles.forEach((role, index) => {
    const where = `roles[${index}]`;
    if (!isText(role.id)) problems.push(`${where} has no id`);
    else if (ids.has(role.id)) problems.push(`${where} repeats the role id ${role.id}`);
    ids.add(role.id);
    if (!isText(role.title)) problems.push(`${where} has no title`);
    if (!(role.employer === null || typeof role.employer === 'string')) problems.push(`${where}.employer must be text or null`);
    if (!(role.start === null || ISO_DATE.test(role.start))) problems.push(`${where}.start must be a date or null`);
    if (!(role.end === null || ISO_DATE.test(role.end))) problems.push(`${where}.end must be a date or null`);
    if (typeof role.current !== 'boolean') problems.push(`${where}.current must be true or false`);
  });
  if (!roles.some((role) => role.current === true && role.employer === owner.currentEmployer)) {
    problems.push("No current role has the owner's current employer");
  }
  return ids;
}

function checkItems(items, roleIds, problems) {
  const ids = new Set();
  items.forEach((item, index) => {
    const where = `items[${index}]`;
    if (!isText(item.id)) problems.push(`${where} has no id`);
    else if (ids.has(item.id.toLowerCase())) problems.push(`${where} repeats the id ${item.id}`);
    else ids.add(item.id.toLowerCase());
    if (!SNAPSHOT_ITEM_TYPES.includes(item.type)) problems.push(`${where}.type must be one of ${SNAPSHOT_ITEM_TYPES.join(', ')}`);
    if (item.type === 'bullet' && !roleIds.has(item.roleId)) problems.push(`${where} is a bullet of a role the snapshot does not hold`);
    if (item.type !== 'bullet' && 'roleId' in item) problems.push(`${where} is not a bullet but names a role`);
    for (const key of ['titleFamily', ...PROJECT_KEYS]) {
      const carries = TYPE_KEYS[key].includes(item.type);
      if (!carries && key in item) problems.push(`${where} is a ${item.type} and must not carry ${key}`);
      if (carries && !(key in item)) problems.push(`${where} is a ${item.type} and must carry ${key}, text or null`);
      if (carries && key in item && !(item[key] === null || isText(item[key]))) problems.push(`${where}.${key} must be text or null`);
    }
    const extra = Object.keys(item).filter((key) => !ITEM_KEYS.includes(key));
    if (extra.length) problems.push(`${where} has keys the contract does not define: ${extra.join(', ')}`);
    if (!isText(item.text)) problems.push(`${where} has no text`);
    if (!Array.isArray(item.tags) || item.tags.some((tag) => !isText(tag))) problems.push(`${where}.tags must be a list of text`);
    if (![1, 2, 3].includes(item.priority)) problems.push(`${where}.priority must be 1, 2 or 3`);
    if (typeof item.verified !== 'boolean') problems.push(`${where}.verified must be true or false`);
    if (item.visibility !== 'public') problems.push(`${where}.visibility must be public, not ${JSON.stringify(item.visibility)}`);
  });
}

/**
 * Checks a snapshot against the contract and returns the problems, empty when it holds. The
 * check lives here on purpose, because the build must not import from the evaluation harness.
 */
export function checkSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return ['The snapshot is not an object'];
  const problems = [];
  const extra = Object.keys(snapshot).filter((key) => !TOP_KEYS.includes(key));
  if (extra.length) problems.push(`The snapshot has keys the contract does not define: ${extra.join(', ')}`);
  if (snapshot.version !== 1) problems.push(`version must be 1, not ${JSON.stringify(snapshot.version)}`);
  if (!isText(snapshot.generatedAt) || Number.isNaN(Date.parse(snapshot.generatedAt))) problems.push('generatedAt must be an ISO date');
  const owner = snapshot.owner;
  if (!owner || !isText(owner.name) || !isText(owner.currentEmployer)) problems.push('owner needs a name and a currentEmployer');
  if (!Array.isArray(snapshot.roles) || !snapshot.roles.length) problems.push('roles must be a list with at least one role');
  if (!Array.isArray(snapshot.items) || !snapshot.items.length) problems.push('items must be a list with at least one item');
  if (problems.length) return problems;
  const roleIds = checkRoles(snapshot.roles, owner, problems);
  checkItems(snapshot.items, roleIds, problems);
  return problems;
}

/** Throws with every problem when the snapshot breaks the contract. */
export function assertSnapshot(snapshot, source) {
  const problems = checkSnapshot(snapshot);
  if (problems.length) {
    throw new Error(`The resume snapshot from ${source} does not match the contract:\n${problems.join('\n')}`);
  }
  return snapshot;
}

/** Reads the snapshot through the export and checks it. Throws when the call or the check fails. */
export async function exportSnapshot(connection) {
  const raw = await exportCall(connection, SNAPSHOT_CALL, {});
  return assertSnapshot(normalizeSnapshot(raw), SNAPSHOT_CALL);
}

/** Writes the snapshot, and refuses any path the site serves to visitors. */
export function writeSnapshot(snapshot, file = SNAPSHOT_FILE) {
  const target = path.resolve(file);
  if (SERVED_DIRS.some((dir) => target === dir || target.startsWith(`${dir}${path.sep}`))) {
    throw new Error(`The resume snapshot holds unverified items and is never written where the site is served: ${target}`);
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify(snapshot, null, 2)}\n`);
  return target;
}

/** The fixture snapshot, checked, for a build with no Salesforce connection. */
export function readFixtureSnapshot(file = FIXTURE_SNAPSHOT_FILE) {
  return assertSnapshot(JSON.parse(fs.readFileSync(file, 'utf8')), path.basename(file));
}

/** Counts by item type, for a log line that carries no item text. */
export function snapshotCounts(snapshot) {
  const byType = {};
  snapshot.items.forEach((item) => {
    byType[item.type] = (byType[item.type] || 0) + 1;
  });
  return {
    roles: snapshot.roles.length,
    items: snapshot.items.length,
    byType,
    unverified: snapshot.items.filter((item) => !item.verified).length
  };
}

/** The production org. Its Id starts this way whatever alias names it. */
export const PRODUCTION_ORG_PREFIX = '00Dfj00000FSoCX';

/**
 * Why the fixture may not be written from this org, or null when it may. The fixture is tracked
 * and public, so it is written only from a scratch org holding the seed data, never from
 * production, whose snapshot holds real and unverified resume text.
 * @param {{ orgId?: string, isScratch?: boolean, targetOrg?: string }} org what connect() knows
 */
export function fixtureRefusal(org) {
  const name = (org && org.targetOrg) || 'the org';
  if (!org || typeof org.orgId !== 'string' || !org.orgId) {
    return `Refusing --write-fixture: the Id of ${name} is unknown.`;
  }
  if (org.orgId.startsWith(PRODUCTION_ORG_PREFIX)) {
    return `Refusing --write-fixture: ${name} is the production org. The fixture is public and takes seed data from a scratch org only.`;
  }
  if (org.isScratch !== true) {
    return `Refusing --write-fixture: ${name} is not a scratch org. The fixture is public and takes seed data from a scratch org only.`;
  }
  return null;
}

/**
 *   node build/export.mjs --snapshot                   export the snapshot to functions/_generated
 *   node build/export.mjs --snapshot --write-fixture   and refresh web/fixtures/resume-snapshot.json
 * Both need SF_TARGET_ORG. Refresh the fixture only from a scratch org that holds the seed data.
 */
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = new Set(process.argv.slice(2));
  if (!args.has('--snapshot')) {
    console.error('Usage: node build/export.mjs --snapshot [--write-fixture]');
    process.exit(1);
  }
  let connection;
  try {
    connection = connect(process.env.SF_TARGET_ORG);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
  const refusal = args.has('--write-fixture') ? fixtureRefusal(connection) : null;
  if (refusal) {
    console.error(refusal);
    process.exit(1);
  }
  exportSnapshot(connection)
    .then((snapshot) => {
      const written = [writeSnapshot(snapshot)];
      if (args.has('--write-fixture')) {
        written.push(writeSnapshot({ ...snapshot, generatedAt: '2026-01-01T00:00:00.000Z' }, FIXTURE_SNAPSHOT_FILE));
      }
      console.log(JSON.stringify({ ...snapshotCounts(snapshot), written: written.map((file) => path.relative(WEB_DIR, file)) }));
    })
    .catch((error) => {
      console.error(error.message);
      process.exit(1);
    });
}

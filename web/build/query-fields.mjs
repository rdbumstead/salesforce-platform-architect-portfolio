/**
 * Checks that every object and field a GraphQL query on a public page names is real and readable,
 * from the metadata in this repository alone. Needs no Salesforce connection.
 *
 * A pull request preview asks production only for the reads main already has. A read the pull
 * request changed takes its sample data, so a field name spelled wrong in both the query and the
 * sample data builds green, and the site build fails only after the merge, when production answers
 * that the field is undefined. This check stops it in the pull request (SPAP-179).
 *
 * For each query it follows the selection from the object down through lookups (Project__r) and
 * child lists (Project_Assets__r). It wants:
 *   - a field file for every custom field, and a known name for every standard one
 *   - read access to the object and the field for each reader below, except a required or
 *     master detail field, which Salesforce shows to anyone who reads the object
 * A query shape it cannot follow is a problem too, so nothing passes unread.
 */
import fs from 'node:fs';
import path from 'node:path';
import { REPO_DIR } from './site-plugin.mjs';

/** Who runs these reads, and the permission sets each one holds in production. */
export const READERS = Object.freeze([
  { name: 'the site build user', sets: ['Portfolio_Guest', 'Portfolio_Site_Build'] },
  { name: 'the preview reader', sets: ['Portfolio_Preview_Read', 'Portfolio_Site_Build'] }
]);

/** The standard fields a query here may name. A new one is added on purpose, after a check in the org. */
export const STANDARD_FIELDS = new Set(['Id', 'Name', 'CreatedDate', 'LastModifiedDate', 'SystemModstamp']);

/** The words an argument list is built from. Any other name in one is taken as a field. */
const ARGUMENT_WORDS = new Set(
  ('where orderBy first after upperBound scope order nulls and or not eq ne in nin like gt gte lt lte includes excludes ' +
    'value literal range').split(' ')
);

const tag = (xml, name) => (xml.match(new RegExp(`<${name}>([^<]*)</${name}>`)) || [])[1];

/** Every object folder's fields, keyed by object then field. */
export function readFields(packagesDir = path.join(REPO_DIR, 'packages')) {
  const objects = new Map();
  for (const pack of fs.readdirSync(packagesDir)) {
    const root = path.join(packagesDir, pack, 'main/default/objects');
    if (!fs.existsSync(root)) continue;
    for (const object of fs.readdirSync(root)) {
      const fields = objects.get(object) || new Map();
      objects.set(object, fields);
      const dir = path.join(root, object, 'fields');
      if (!fs.existsSync(dir)) continue;
      for (const file of fs.readdirSync(dir)) {
        if (!file.endsWith('.field-meta.xml')) continue;
        const xml = fs.readFileSync(path.join(dir, file), 'utf8');
        const type = tag(xml, 'type');
        fields.set(file.slice(0, -'.field-meta.xml'.length), {
          target: tag(xml, 'referenceTo') || null,
          childName: tag(xml, 'relationshipName') || null,
          alwaysReadable: type === 'MasterDetail' || tag(xml, 'required') === 'true'
        });
      }
    }
  }
  return objects;
}

/** The objects and Object.Field names a permission set lets its holder read. */
export function readAccess(xml) {
  const granted = new Set();
  for (const [block] of xml.matchAll(/<objectPermissions>[\s\S]*?<\/objectPermissions>/g)) {
    if (tag(block, 'allowRead') === 'true') granted.add(tag(block, 'object'));
  }
  for (const [block] of xml.matchAll(/<fieldPermissions>[\s\S]*?<\/fieldPermissions>/g)) {
    if (tag(block, 'readable') === 'true') granted.add(tag(block, 'field'));
  }
  return granted;
}

function readReaders(packagesDir = path.join(REPO_DIR, 'packages')) {
  const dir = path.join(packagesDir, 'portfolio-site/main/default/permissionsets');
  return READERS.map(({ name, sets }) => ({
    name,
    granted: new Set(
      sets.flatMap((set) => [...readAccess(fs.readFileSync(path.join(dir, `${set}.permissionset-meta.xml`), 'utf8'))])
    )
  }));
}

/**
 * A query's selection as a tree of { name, args, fields }. args holds the field names an argument
 * list uses, such as where and orderBy. An alias is dropped, because only the real name matters.
 */
export function parseSelection(query) {
  const tokens = query.replace(/#[^\n]*/g, '').match(/\.\.\.|"(?:[^"\\]|\\.)*"|[A-Za-z_][A-Za-z0-9_]*|[{}()[\]:$@!=,|]|-?[0-9.]+/g) || [];
  let at = 0;
  const args = () => {
    const names = [];
    let depth = 0;
    do {
      const token = tokens[at];
      if (token === undefined) throw new Error('an argument list never ends');
      if (token === '(') depth += 1;
      else if (token === ')') depth -= 1;
      else if (/^[A-Za-z_]/.test(token) && tokens[at + 1] === ':' && tokens[at - 1] !== '$') names.push(token);
      at += 1;
    } while (depth);
    return names;
  };
  const block = () => {
    const list = [];
    at += 1;
    while (tokens[at] !== '}') {
      let name = tokens[at];
      if (name === undefined) throw new Error('a selection never ends');
      if (!/^[A-Za-z_]/.test(name)) throw new Error(`"${name}" is a shape this check does not follow`);
      at += 1;
      if (tokens[at] === ':') {
        name = tokens[at + 1];
        at += 2;
      }
      const node = { name, args: tokens[at] === '(' ? args() : [], fields: null };
      if (tokens[at] === '{') node.fields = block();
      list.push(node);
    }
    at += 1;
    return list;
  };
  while (tokens[at] !== '{') {
    if (tokens[at] === undefined) throw new Error('it has no selection');
    if (tokens[at] === '(') args();
    else at += 1;
  }
  const tree = block();
  if (at !== tokens.length) throw new Error('it holds more than one operation');
  return tree;
}

const child = (nodes, name) => (nodes || []).find((node) => node.name === name);
const CUSTOM = /__c$/;
const RELATION = /__r$/;

/** The problems in one query, each a plain sentence that names the object and the field. */
export function queryProblems({ name, text, file }, { objects, readers }) {
  const problems = [];
  const where = `GraphQL query ${name || 'with no name'}${file ? ` in ${file}` : ''}`;
  const say = (what) => problems.push(`${where} ${what}`);

  const canRead = (item, what) => {
    readers.forEach((reader) => {
      if (!reader.granted.has(item)) say(`reads ${what} ${item}, which ${reader.name} has no permission to read`);
    });
  };
  const checkField = (object, field) => {
    if (!CUSTOM.test(field)) {
      if (!STANDARD_FIELDS.has(field)) say(`names ${object}.${field}, which is not a standard field this check knows`);
      return;
    }
    const found = objects.get(object).get(field);
    if (!found) say(`names ${object}.${field}, which has no field file in packages`);
    else if (!found.alwaysReadable) canRead(`${object}.${field}`, 'the field');
  };
  const checkObject = (object) => {
    if (!objects.has(object)) {
      say(`names the object ${object}, which is not in packages`);
      return false;
    }
    canRead(object, 'the object');
    return true;
  };

  const walkList = (object, node) => {
    if (!checkObject(object)) return;
    node.args.forEach((arg) => {
      if (RELATION.test(arg)) say(`filters or sorts ${object} through ${arg}, which this check does not follow`);
      else if (!ARGUMENT_WORDS.has(arg)) checkField(object, arg);
    });
    const record = child(child(node.fields, 'edges')?.fields, 'node');
    if (!record?.fields) {
      say(`has no edges and node under ${object}, so its fields cannot be read`);
      return;
    }
    walkRecord(object, record.fields);
  };
  const walkRecord = (object, fields) => {
    fields.forEach((node) => {
      if (!RELATION.test(node.name)) {
        checkField(object, node.name);
        return;
      }
      const lookup = node.name.replace(RELATION, '__c');
      const parent = objects.get(object).get(lookup);
      if (parent?.target) {
        checkField(object, lookup);
        if (checkObject(parent.target)) walkRecord(parent.target, node.fields || []);
        return;
      }
      const childName = node.name.replace(RELATION, '');
      for (const [other, list] of objects) {
        for (const [field, { target, childName: found }] of list) {
          if (target === object && found === childName) {
            checkField(other, field);
            walkList(other, node);
            return;
          }
        }
      }
      say(`follows ${object}.${node.name}, which is no lookup or child list in packages`);
    });
  };

  try {
    const roots = child(child(parseSelection(text), 'uiapi')?.fields, 'query')?.fields;
    if (!roots?.length) say('has no uiapi and query selection, so its fields cannot be read');
    else roots.forEach((root) => walkList(root.name, root));
  } catch (error) {
    say(`cannot be read: ${error.message}`);
  }
  return [...new Set(problems)];
}

/** The problems in every query given, read against this repository's metadata. */
export function checkQueryFields(queries, metadata = { objects: readFields(), readers: readReaders() }) {
  return queries.flatMap((query) => queryProblems(query, metadata));
}

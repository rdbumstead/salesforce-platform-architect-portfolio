import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { graphqlQueries } from '../build/plan.mjs';
import { LWC_DIR } from '../build/site-plugin.mjs';
import { checkQueryFields, parseSelection, readAccess, readFields } from '../build/query-fields.mjs';

// A pull request that changes a read builds its preview from sample data for that read, so a field
// name spelled wrong in both places used to build green and break the site build after the merge.
// These tests pin that every query on the site passes today, and that each kind of mistake is
// named: a field or object that does not exist, one a reader cannot read, and a shape the check
// cannot follow.

/** Every query in the components, tests left out. */
function siteQueries() {
  return fs.readdirSync(LWC_DIR).flatMap((name) => {
    const file = path.join(LWC_DIR, name, `${name}.js`);
    if (!fs.existsSync(file)) return [];
    return graphqlQueries(fs.readFileSync(file, 'utf8')).map((query) => ({ ...query, file: `${name}/${name}.js` }));
  });
}

const FIELDS = new Map([
  [
    'Project__c',
    new Map([
      ['Status__c', { target: null, childName: null, alwaysReadable: false }],
      ['Secret__c', { target: null, childName: null, alwaysReadable: false }],
      ['Code__c', { target: null, childName: null, alwaysReadable: true }]
    ])
  ],
  [
    'Asset__c',
    new Map([
      ['Project__c', { target: 'Project__c', childName: 'Assets', alwaysReadable: true }],
      ['Type__c', { target: null, childName: null, alwaysReadable: false }]
    ])
  ],
  ['Hidden__c', new Map()]
]);
const READER = { name: 'the reader', granted: new Set(['Project__c', 'Project__c.Status__c', 'Asset__c', 'Asset__c.Type__c']) };
const check = (selection, readers = [READER]) =>
  checkQueryFields([{ name: 'Q', text: `query Q { uiapi { query { ${selection} } } }` }], { objects: FIELDS, readers });
const list = (object, fields, args = '') => `${object}${args} { edges { node { ${fields} } } }`;

test('every query on the site names real fields that both readers can read', () => {
  const queries = siteQueries();
  assert.ok(queries.length >= 5, `only ${queries.length} queries found`);
  assert.deepEqual(checkQueryFields(queries), []);
});

test('a field spelled wrong in a real query is named, with its object', () => {
  const query = siteQueries().find((entry) => entry.name === 'SkillNetworkGraph');
  const wrong = { ...query, text: query.text.replace('Date_Completed__c', 'Date_Complete__c') };
  assert.notEqual(wrong.text, query.text);
  assert.deepEqual(checkQueryFields([wrong]), [
    'GraphQL query SkillNetworkGraph in skillNetwork/skillNetwork.js names Project__c.Date_Complete__c, which has no field file in packages'
  ]);
});

test('a real field that a reader has no permission for names the reader', () => {
  const [problem, ...rest] = check(list('Project__c', 'Id Secret__c { value }'), [
    READER,
    { name: 'the other reader', granted: new Set([...READER.granted, 'Project__c.Secret__c']) }
  ]);
  assert.match(problem, /reads the field Project__c\.Secret__c, which the reader has no permission to read$/);
  assert.deepEqual(rest, []);
});

test('an object that does not exist, or that a reader cannot read, is named', () => {
  assert.match(check(list('Projct__c', 'Id'))[0], /names the object Projct__c, which is not in packages/);
  assert.match(check(list('Hidden__c', 'Id'))[0], /reads the object Hidden__c, which the reader has no permission to read/);
});

test('required and master detail fields need only the object', () => {
  assert.deepEqual(check(list('Project__c', 'Id Name { value } Code__c { value }')), []);
  assert.deepEqual(check(list('Asset__c', 'Project__c { value }')), []);
});

test('a standard field name the check does not know is named', () => {
  assert.match(check(list('Project__c', 'Nmae { value }'))[0], /names Project__c\.Nmae, which is not a standard field/);
});

test('fields behind a lookup and a child list are checked on their own object', () => {
  assert.deepEqual(check(list('Asset__c', 'Project__r { Status__c { value } }')), []);
  assert.match(check(list('Asset__c', 'Project__r { Stats__c { value } }'))[0], /names Project__c\.Stats__c/);
  assert.deepEqual(check(list('Project__c', list('Assets__r', 'Type__c { value }'))), []);
  assert.match(check(list('Project__c', list('Assets__r', 'Typo__c { value }')))[0], /names Asset__c\.Typo__c/);
  assert.match(check(list('Project__c', list('Asets__r', 'Type__c { value }')))[0], /follows Project__c\.Asets__r, which is no lookup or child list/);
});

test('fields in a filter or a sort are checked too', () => {
  const args = '(where: { Status__c: { eq: $s } } orderBy: { Sort__c: { order: ASC } } first: 5)';
  assert.deepEqual(check(list('Project__c', 'Id', args)), [
    'GraphQL query Q names Project__c.Sort__c, which has no field file in packages'
  ]);
  assert.match(check(list('Project__c', 'Id', '(where: { Status_c: { eq: "x" } })'))[0], /names Project__c\.Status_c, which is not a standard field/);
  assert.match(check(list('Asset__c', 'Id', '(where: { Project__r: { Status__c: { eq: "x" } } })'))[0], /through Project__r, which this check does not follow/);
});

test('an alias does not hide the real field', () => {
  assert.match(check(list('Project__c', 'Status__c: Stats__c { value }'))[0], /names Project__c\.Stats__c/);
});

test('a shape the check cannot follow is a problem, never a pass', () => {
  assert.match(check(list('Project__c', '...ProjectFields'))[0], /cannot be read: "\.\.\." is a shape/);
  assert.match(check('Project__c { totalCount }')[0], /has no edges and node under Project__c/);
  const loose = (text) => checkQueryFields([{ name: null, text }], { objects: FIELDS, readers: [READER] })[0];
  assert.match(loose('query { other { Id } }'), /query with no name has no uiapi and query selection/);
  assert.match(loose('query Q'), /it has no selection/);
  assert.match(loose('query Q { uiapi { query {'), /a selection never ends/);
  assert.match(loose('query A { uiapi { query { x } } } query B { uiapi { query { y } } }'), /more than one operation/);
});

test('variables in the operation line are not read as fields', () => {
  const tree = parseSelection('query Q($pillar: Picklist = "A", $n: Int!) { uiapi { query { Project__c(first: $n) { edges { node { Id } } } } } }');
  assert.equal(tree[0].fields[0].fields[0].name, 'Project__c');
  assert.deepEqual(tree[0].fields[0].fields[0].args, ['first']);
});

test('only a grant that says read counts', () => {
  const granted = readAccess(
    '<objectPermissions><allowRead>false</allowRead><object>A__c</object></objectPermissions>' +
      '<objectPermissions><allowRead>true</allowRead><object>B__c</object></objectPermissions>' +
      '<fieldPermissions><editable>false</editable><field>B__c.X__c</field><readable>true</readable></fieldPermissions>' +
      '<fieldPermissions><editable>false</editable><field>B__c.Y__c</field><readable>false</readable></fieldPermissions>'
  );
  assert.deepEqual([...granted], ['B__c', 'B__c.X__c']);
});

test('the field files are read with their lookups', () => {
  const field = readFields().get('Project_Asset__c').get('Project__c');
  assert.deepEqual(field, { target: 'Project__c', childName: 'Project_Assets', alwaysReadable: true });
});

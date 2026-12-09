import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import customLabels from '../../scripts/custom-labels.js';
import { LABELS_FILE } from '../build/site-plugin.mjs';

const { parseCustomLabels, parseCustomLabelEntries, readCustomLabels } = customLabels;

function wrap(blocks) {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<CustomLabels xmlns="http://soap.sforce.com/2006/04/metadata">\n${blocks}</CustomLabels>\n`;
}

function block(name, valueTag) {
  return `    <labels>\n        <fullName>${name}</fullName>\n        <language>en_US</language>\n        <protected>false</protected>\n        <shortDescription>x</shortDescription>\n        ${valueTag}\n    </labels>\n`;
}

function one(valueTag) {
  return parseCustomLabels(wrap(block('L', valueTag))).get('L');
}

test('the real labels file has no padding and no line break in any value', () => {
  const entries = parseCustomLabelEntries(fs.readFileSync(LABELS_FILE, 'utf8'), LABELS_FILE);
  assert.ok(entries.length > 0);
  for (const { name, untrimmed } of entries) {
    assert.equal(untrimmed, untrimmed.trim(), `${name} has leading or trailing white space`);
    assert.ok(!/[\r\n]/.test(untrimmed), `${name} has a line break inside it`);
  }
});

test('named references are decoded once', () => {
  assert.equal(one('<value>Tom &amp; Jerry, &amp;lt; stays &quot;q&quot; &apos;a&apos;</value>'), `Tom & Jerry, &lt; stays "q" 'a'`);
});

test('decimal and hex numeric references are decoded', () => {
  assert.equal(one('<value>It&#39;s &#x27;x&#x27; &#8212; &#x2014; &#x1F600;</value>'), "It's 'x' — — \u{1F600}");
  // XML spells a hex reference with a lower case x only.
  assert.throws(() => one('<value>&#X2014;</value>'), /unknown reference &#X2014;/);
});

test('a CDATA section is unwrapped and its text kept as written', () => {
  assert.equal(one('<value><![CDATA[a < b & c &amp; d]]></value>'), 'a < b & c &amp; d');
  assert.equal(one('<value>before <![CDATA[<x>]]> after</value>'), 'before <x> after');
});

test('a CDATA section may hold text that looks like a closing tag', () => {
  assert.equal(one('<value><![CDATA[</value></labels>]]></value>'), '</value></labels>');
});

test('labels inside an XML comment are ignored', () => {
  const xml = wrap('    <!-- <labels><fullName>L</fullName><value>from comment</value></labels> -->\n' + block('L', '<value>real</value>'));
  assert.deepEqual([...parseCustomLabels(xml)], [['L', 'real']]);
});

test('a comment inside a value is dropped from the text', () => {
  assert.equal(one('<value>one <!-- note --> two</value>'), 'one  two');
});

test('a name given twice is refused instead of the last one winning', () => {
  const xml = wrap(block('L', '<value>English</value>') + block('L', '<value>Francais</value>'));
  assert.throws(() => parseCustomLabels(xml, 'labels.xml'), /labels\.xml holds the label L twice\. Keep one\./);
});

test('outer white space in a value is trimmed, inner white space kept', () => {
  assert.equal(one('<value>  spaced  </value>'), 'spaced');
  assert.equal(one('<value>\n            padded text\n        </value>'), 'padded text');
  assert.equal(one('<value>two  spaces</value>'), 'two  spaces');
  const [entry] = parseCustomLabelEntries(wrap(block('L', '<value>  spaced  </value>')));
  assert.equal(entry.untrimmed, '  spaced  ');
});

test('names that share a prefix stay apart in either order', () => {
  const forward = parseCustomLabels(wrap(block('Cap', '<value>short</value>') + block('Cap_Long', '<value>long</value>')));
  const reversed = parseCustomLabels(wrap(block('Cap_Long', '<value>long</value>') + block('Cap', '<value>short</value>')));
  for (const labels of [forward, reversed]) {
    assert.equal(labels.get('Cap'), 'short');
    assert.equal(labels.get('Cap_Long'), 'long');
  }
});

test('a name holding a regex character is refused', () => {
  for (const name of ['Cap$', 'A.b', 'Cap*', '1abc', 'with space']) {
    assert.throws(() => parseCustomLabels(wrap(block(name, '<value>x</value>'))), /not a valid API name/, name);
  }
});

test('line breaks inside tags and before the bracket are read, as the formatter writes them', () => {
  const xml = wrap('    <labels\n    >\n        <fullName\n        >L</fullName>\n        <value\n    >text here</value>\n    </labels\n    >\n');
  assert.equal(parseCustomLabels(xml).get('L'), 'text here');
});

test('a value written before its fullName is still read', () => {
  const xml = wrap('    <labels>\n        <value>early</value>\n        <fullName>L</fullName>\n    </labels>\n');
  assert.equal(parseCustomLabels(xml).get('L'), 'early');
});

test('CRLF line endings read the same as LF', () => {
  const lf = wrap(block('L', '<value>same</value>'));
  assert.deepEqual([...parseCustomLabels(lf.replace(/\n/g, '\r\n'))], [...parseCustomLabels(lf)]);
});

test('an empty, self closing or missing value is refused', () => {
  assert.throws(() => one('<value/>'), /The label L in .* has an empty value\./);
  assert.throws(() => one('<value>   </value>'), /has an empty value/);
  assert.throws(() => one('<language>en_US</language>'), /has 0 value elements/);
});

test('a label with no fullName, or two values, is refused', () => {
  assert.throws(() => parseCustomLabels(wrap('    <labels>\n        <value>x</value>\n    </labels>\n')), /0 fullName elements/);
  assert.throws(() => one('<value>a</value><value>b</value>'), /has 2 value elements/);
});

test('a bare & or an unknown reference is refused', () => {
  assert.throws(() => one('<value>Tom & Jerry</value>'), /an & that starts no reference/);
  assert.throws(() => one('<value>&nbsp;</value>'), /unknown reference &nbsp;/);
  assert.throws(() => one('<value>&#0;</value>'), /unknown reference/);
  assert.throws(() => one('<value>&#xD800;</value>'), /unknown reference/);
});

test('markup inside a value is refused', () => {
  assert.throws(() => one('<value>a <b>bold</b></value>'), /holds markup where text belongs/);
});

test('an unclosed comment or CDATA section is refused', () => {
  assert.throws(() => parseCustomLabels(wrap('<!-- open' + block('L', '<value>x</value>'))), /comment that is never closed/);
  assert.throws(() => one('<value><![CDATA[open</value>'), /CDATA section that is never closed/);
});

test('readCustomLabels reads a file and gives an empty map for a missing one', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'custom-labels-'));
  const file = path.join(dir, 'CustomLabels.labels-meta.xml');
  fs.writeFileSync(file, wrap(block('L', '<value>x</value>')));
  assert.deepEqual([...readCustomLabels(file)], [['L', 'x']]);
  assert.equal(readCustomLabels(path.join(dir, 'none.xml')).size, 0);
});

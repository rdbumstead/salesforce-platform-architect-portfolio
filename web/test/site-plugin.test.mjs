import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { rollup } from 'rollup';
import { sitePlugin, readLabels, LABELS_FILE } from '../build/site-plugin.mjs';
import customLabels from '../../scripts/custom-labels.js';

// The sentence itself is pinned once, in the contactForm Jest test. Here it is read from the
// labels file, so a reword changes the XML and that one pin only.
const DAILY_CAP = readLabels().get('Contact_Form_Daily_Cap');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'site-plugin-'));
}

function labelsXml(entries) {
  const blocks = entries
    .map(
      ([name, value]) =>
        `    <labels>\n        <fullName>${name}</fullName>\n        <language>en_US</language>\n        <protected>false</protected>\n        <shortDescription>${name}</shortDescription>\n        <value>${value}</value>\n    </labels>\n`
    )
    .join('');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<CustomLabels xmlns="http://soap.sforce.com/2006/04/metadata">\n${blocks}</CustomLabels>\n`;
}

/** Bundles one entry module with the site plugin alone and returns the output code. */
async function buildEntry(source, options = {}) {
  const dir = tempDir();
  const entry = path.join(dir, 'entry.js');
  fs.writeFileSync(entry, source);
  const build = await rollup({ input: entry, plugins: [sitePlugin(options)], onwarn() {} });
  try {
    const { output } = await build.generate({ format: 'es' });
    return output[0].code;
  } finally {
    await build.close();
  }
}

test('the package labels file holds the contact form daily cap message', () => {
  assert.ok(fs.existsSync(LABELS_FILE));
  assert.equal(typeof DAILY_CAP, 'string');
  assert.ok(DAILY_CAP.length > 0, 'the label has a value');
});

test('readLabels reads every label and decodes XML entities', () => {
  const file = path.join(tempDir(), 'CustomLabels.labels-meta.xml');
  fs.writeFileSync(file, labelsXml([['First', 'Tom &amp; Jerry &lt;3'], ['Second', 'It&apos;s &quot;fine&quot;']]));
  const labels = readLabels(file);
  assert.deepEqual([...labels.keys()], ['First', 'Second']);
  assert.equal(labels.get('First'), 'Tom & Jerry <3');
  assert.equal(labels.get('Second'), `It's "fine"`);
});

test('readLabels gives an empty map when the file is missing', () => {
  assert.equal(readLabels(path.join(tempDir(), 'none.xml')).size, 0);
});

test('a label import builds to the value from the labels file', async () => {
  const code = await buildEntry(
    `import cap from '@salesforce/label/c.Contact_Form_Daily_Cap';\nexport const text = cap;\n`
  );
  assert.ok(code.includes(DAILY_CAP), 'the bundle carries the label value');
  assert.ok(!code.includes('c.Contact_Form_Daily_Cap'), 'and not the label name');
});

test('a label value that could close a script element is escaped in the bundle', async () => {
  const file = path.join(tempDir(), 'CustomLabels.labels-meta.xml');
  fs.writeFileSync(file, labelsXml([['Risky', '&lt;/script&gt; "quoted"']]));
  const code = await buildEntry(`import risky from '@salesforce/label/c.Risky';\nexport const text = risky;\n`, {
    labelsFile: file
  });
  assert.ok(!code.includes('</script>'));
  assert.ok(code.includes('\\u003C/script\\u003E'));
});

test('a label the file does not hold fails the build with a clear message', async () => {
  await assert.rejects(
    buildEntry(`import missing from '@salesforce/label/c.Not_A_Label';\nexport const text = missing;\n`),
    (error) => {
      assert.match(
        error.message,
        /No custom label named Not_A_Label in packages\/portfolio-site\/main\/default\/labels\/CustomLabels\.labels-meta\.xml/
      );
      return true;
    }
  );
});

test('a label import with no c. namespace fails the build', async () => {
  await assert.rejects(
    buildEntry(`import odd from '@salesforce/label/Contact_Form_Daily_Cap';\nexport const text = odd;\n`),
    /Import a label as @salesforce\/label\/c\.<Name>/
  );
});

test('a label import fails when the labels file is missing', async () => {
  await assert.rejects(
    buildEntry(`import cap from '@salesforce/label/c.Contact_Form_Daily_Cap';\nexport const text = cap;\n`, {
      labelsFile: path.join(tempDir(), 'none.xml')
    }),
    /No custom label named Contact_Form_Daily_Cap/
  );
});

test('any other unknown @salesforce import still fails as before', async () => {
  await assert.rejects(
    buildEntry(`import id from '@salesforce/user/Id';\nexport const value = id;\n`),
    /No static site shim for @salesforce\/user\/Id/
  );
});

test('a labels file the reader refuses fails the build and names the label', async () => {
  const file = path.join(tempDir(), 'CustomLabels.labels-meta.xml');
  fs.writeFileSync(file, labelsXml([['Twice', 'one'], ['Twice', 'two']]));
  await assert.rejects(
    buildEntry(`import twice from '@salesforce/label/c.Twice';\nexport const text = twice;\n`, { labelsFile: file }),
    /Cannot read custom labels: .* holds the label Twice twice\. Keep one\./
  );
});

test('the build and the shared reader give the same value for every label', () => {
  const shared = customLabels.readCustomLabels(LABELS_FILE);
  assert.deepEqual([...readLabels().entries()], [...shared.entries()]);
});

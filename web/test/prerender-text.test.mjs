import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TABLE_WORD_LIMIT, countWords, injectText, parseMarkup, textBlock, trimTable } from '../build/prerender.mjs';
import { scan } from '../build/leak-scan.mjs';
import { TEXT_BLOCK_ATTR } from '../build/static-summary.mjs';

const SUMMARY = '<div id="static-summary"><p><strong>Name</strong></p><nav aria-label="Pages"><ul><li><a href="/resume">Resume</a></li></ul></nav></div>';
const NOSCRIPT = '<noscript><p>This site needs JavaScript to show its sections.</p></noscript>';

function page(title) {
  return [
    '<!doctype html><html><head><title>' + title + '</title><style>body{margin:0}</style></head><body>',
    `<div id="site-root">${SUMMARY}\n${NOSCRIPT}</div>`,
    '<script type="application/json" id="site-data">{}</script>',
    '</body></html>'
  ].join('\n');
}

/** What the browser writes for site-root: components in declarative shadow roots, with sheets, scripts and ids. */
function rendered(heading, body) {
  return [
    '<c-portfolio-theme-layout><template shadowrootmode="open" shadowrootserializable="">',
    '<link rel="stylesheet" href="/assets/pr-1234.css"><style>h1{color:red}</style>',
    `<header id="top"><nav><a href="/">Home</a> <a href="javascript:alert(1)" onclick="evil()">Bad</a></nav></header>`,
    '<main><slot></slot></main><slot name="footer"></slot>',
    '</template>',
    '<div class="section"><c-hero><template shadowrootmode="open" shadowrootserializable="">',
    `<style>p{margin:0}</style><section id="hero"><h1 class="title" id="t">${heading}</h1>`,
    `<p>${body}</p><ul><li>One &amp; two</li><li><a href="https://example.com/a?b=1&amp;c=2">Outside</a></li></ul>`,
    '<button hidden>Hidden button</button><svg><text>drawing</text></svg><script>var x=1</script>',
    '</section></template></c-hero></div>',
    '<c-footer slot="footer"><template shadowrootmode="open"><footer><p>Footer text</p></footer></template></c-footer>',
    '</c-portfolio-theme-layout>'
  ].join('');
}

const ROUTES = {
  'index.html': ['Home heading', 'The home page says something plain.'],
  'resume.html': ['Resume heading', 'The resume says this &amp; that.'],
  'skills.html': ['Skills heading', 'Skills are listed here.']
};

function build() {
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'prerender-text-'));
  for (const [file, [heading, body]] of Object.entries(ROUTES)) {
    const html = page(heading);
    fs.writeFileSync(path.join(dist, file), injectText(html, textBlock(rendered(heading, body))));
  }
  return dist;
}

const BLOCK = new RegExp(`<div ${TEXT_BLOCK_ATTR} hidden>([\\s\\S]*?)</div>`);

test('every prerendered route of a fixture build has the block, ahead of the summary', () => {
  const dist = build();
  for (const file of Object.keys(ROUTES)) {
    const html = fs.readFileSync(path.join(dist, file), 'utf8');
    assert.equal(html.split(`<div ${TEXT_BLOCK_ATTR} hidden>`).length - 1, 1, `${file} has one block`);
    assert.ok(html.includes(`<div id="site-root"><div ${TEXT_BLOCK_ATTR} hidden>`), `${file} has the block first in site-root`);
    assert.ok(html.indexOf(TEXT_BLOCK_ATTR) < html.indexOf('id="static-summary"'), `${file} has the block before the summary`);
  }
});

test('the block holds the headings and the text of the sections and the components around them', () => {
  const dist = build();
  for (const [file, [heading]] of Object.entries(ROUTES)) {
    const block = BLOCK.exec(fs.readFileSync(path.join(dist, file), 'utf8'))[1];
    assert.ok(block.includes(`<h1>${heading}</h1>`), `${file} keeps its heading`);
    assert.ok(block.includes('Footer text'), 'the footer shows through its slot');
    assert.ok(block.includes('<li>One &amp; two</li>'), 'text is escaped');
    assert.ok(!block.includes('Hidden button') && !block.includes('drawing') && !block.includes('var x'), 'hidden content, drawings and scripts stay out');
  }
});

test('the block has no style, link, script or template element, no shadow root and no attribute but href', () => {
  const dist = build();
  for (const file of Object.keys(ROUTES)) {
    const block = BLOCK.exec(fs.readFileSync(path.join(dist, file), 'utf8'))[1];
    assert.doesNotMatch(block, /<(style|link|script|template|svg|slot|button|input|noscript)\b/i, file);
    assert.doesNotMatch(block, /shadowroot/i, file);
    assert.doesNotMatch(block, /\s(id|class|style|onclick|slot)=/i, file);
    assert.doesNotMatch(block, /javascript:/i, file);
    const attrs = [...block.matchAll(/<[a-z][a-z0-9]*\s+([^>]*)>/gi)].map((match) => match[1]);
    attrs.forEach((attr) => assert.match(attr, /^href="[^"]*"$/, `${file}: ${attr}`));
  }
});

test('every link in the block keeps its href, and an unsafe target loses its link', () => {
  const block = textBlock(rendered('H', 'B'));
  assert.ok(block.includes('<a href="/">Home</a>'));
  assert.ok(block.includes('<a href="https://example.com/a?b=1&amp;c=2">Outside</a>'));
  assert.ok(!block.includes('javascript:'));
  assert.ok(block.includes('Bad'), 'the text of an unsafe link stays');
});

test('the text goes out escaped, so markup in a rendered value cannot become markup', () => {
  const block = textBlock('<c-x><template shadowrootmode="open"><p>&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;q&quot;</p></template></c-x>');
  assert.equal(block, '<p>&lt;script&gt;alert(1)&lt;/script&gt; &amp; "q"</p>');
});

test('slotted content shows where the slot sits, and a slot with nothing shows its fallback', () => {
  const block = textBlock(
    '<c-card><template shadowrootmode="open"><p>Before</p><slot></slot><slot name="x">fallback</slot><p>After</p></template><p>Given</p></c-card>'
  );
  assert.equal(block, '<p>Before</p><p>Given</p> fallback <p>After</p>');
});

test('a page without the mode has no block, and the page the mode writes differs only by the block', () => {
  const plain = page('Plain');
  assert.ok(!plain.includes(TEXT_BLOCK_ATTR));
  const withBlock = injectText(plain, '<p>Hello</p>');
  assert.equal(withBlock.replace(`<div ${TEXT_BLOCK_ATTR} hidden><p>Hello</p></div>`, ''), plain);
  assert.equal(injectText(withBlock, '<p>Hello</p>'), withBlock, 'a second run replaces the block, never adds one');
});

test('a dollar sign in the text is kept as written', () => {
  assert.ok(injectText(page('x'), '<p>$& costs $1</p>').includes('<p>$& costs $1</p>'));
});

test('a page with no site-root block fails the step', () => {
  assert.throws(() => injectText('<body></body>', '<p>x</p>'), /no site-root block/);
});

test('words are counted without the tags', () => {
  assert.equal(countWords('<h1>Two words</h1><p>and <a href="/x">three</a> more</p>'), 5);
  assert.equal(countWords(''), 0);
});

test('the reader copes with comments, quoted greater than signs and unclosed void elements', () => {
  const tree = parseMarkup('<!-- note --><p title="a > b">Text<br>more<img src="x"></p>');
  assert.equal(tree.children.length, 1);
  assert.equal(tree.children[0].attrs.title, 'a > b');
  assert.equal(textBlock('<!-- note --><p title="a > b">Text<br>more<img src="x"></p>'), '<p>Text more</p>');
});

const row = (cells, tag = 'td') => `<tr>${cells.map((cell) => `<${tag}>${cell}</${tag}>`).join('')}</tr>`;
const words = (count) => Array.from({ length: count }, (_, i) => `w${i}`).join(' ');

test('a table within the limit is kept whole', () => {
  const table = `<table><thead>${row(['A', 'B'], 'th')}</thead><tbody>${row([words(40), words(40)])}</tbody></table>`;
  assert.equal(trimTable(table), table);
});

test('a long table keeps its header row and the first rows that fit, and drops the rest', () => {
  const rows = [row([words(60), words(60)]), row([words(60), words(60)]), row([words(60), words(60)])];
  const head = `<thead>${row(['Option', 'Cost'], 'th')}</thead>`;
  const cut = trimTable(`<table>${head}<tbody>${rows.join('')}</tbody></table>`);
  assert.equal(cut, `<table>${head}<tbody>${rows[0]}</tbody></table>`);
  assert.ok(countWords(cut) <= TABLE_WORD_LIMIT);
});

test('a first row longer than the limit is still kept, and an emptied section is removed', () => {
  const big = row([words(TABLE_WORD_LIMIT + 50)]);
  assert.equal(trimTable(`<table><tbody>${big}${row(['x'])}</tbody></table>`), `<table><tbody>${big}</tbody></table>`);
  assert.equal(trimTable(`<table><thead>${big}</thead><tbody>${row(['x'])}</tbody></table>`), `<table><thead>${big}</thead></table>`);
});

test('the limit applies to every table the page text holds, whatever the page', () => {
  const html = `<c-x><template shadowrootmode="open"><h2>Matrix</h2><table>${row(['H'], 'th')}${row([words(150)])}${row([words(150)])}</table><p>After the table.</p></template></c-x>`;
  const block = textBlock(html);
  assert.ok(block.includes('<h2>Matrix</h2>') && block.includes('<p>After the table.</p>'), 'headings and paragraphs around it stay');
  assert.equal(block.match(/<tr>/g).length, 2, 'the header row and one body row');
});

test('the leak scan reads the text block as page text and does not skip it', () => {
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'prerender-leak-'));
  fs.writeFileSync(path.join(dist, 'index.html'), injectText(page('Home'), '<p>Worked with Zebracorp on the project.</p>'));
  const clean = scan(dist, { fixture: false, denylist: 'othername' });
  assert.deepEqual(clean.problems, []);
  const caught = scan(dist, { fixture: false, denylist: 'zebracorp' });
  assert.ok(caught.problems.some((problem) => /denylisted term in its page text/.test(problem)), caught.problems.join('; '));
  // A term inside an entity still counts once the entity is decoded.
  fs.writeFileSync(path.join(dist, 'index.html'), injectText(page('Home'), '<p>Zebra&#99;orp</p>'));
  assert.ok(scan(dist, { fixture: false, denylist: 'zebracorp' }).problems.length > 0);
});

test('the hydration code removes every text block node when the live page is ready', () => {
  const source = fs.readFileSync(new URL('../src/shims/mount.js', import.meta.url), 'utf8');
  const selector = /const TEXT_BLOCK = "([^"]+)"/.exec(source);
  assert.equal(selector[1], `[${TEXT_BLOCK_ATTR}]`, 'the selector is the attribute the build writes');
  const fn = /function dropPrerenderText\(\) \{[\s\S]*?\n\}/.exec(source)[0];
  const removed = [];
  const document = {
    querySelectorAll(query) {
      assert.equal(query, selector[1]);
      return [{ remove: () => removed.push('a') }, { remove: () => removed.push('b') }];
    }
  };
  new Function('document', 'TEXT_BLOCK', `${fn}; dropPrerenderText();`)(document, selector[1]);
  assert.deepEqual(removed, ['a', 'b']);
  const ready = /function markReady\(root\) \{([\s\S]*?)\n\}/.exec(source)[1];
  assert.ok(ready.indexOf('dropPrerenderText()') !== -1 && ready.indexOf('dropPrerenderText()') < ready.indexOf('data-ready'), 'the block goes before the page is marked ready');
});

test('a page built without the mode mounts as before: the prerendered branch is still keyed on data-prerendered', () => {
  const source = fs.readFileSync(new URL('../src/shims/mount.js', import.meta.url), 'utf8');
  assert.match(source, /root\.hasAttribute\("data-prerendered"\)/);
  assert.match(source, /root\.replaceChildren\(layout\)/);
});

test('every site build in the workflow prerenders and names a Chrome', () => {
  const workflow = fs.readFileSync(new URL('../../.github/workflows/site.yml', import.meta.url), 'utf8');
  const steps = workflow.split(/\n(?= {6}- name: )/).filter((step) => /node build\/build\.mjs/.test(step.replace(/^\s*#.*$/gm, '')));
  const builds = steps.flatMap((step) => step.split('\n').filter((line) => /node build\/build\.mjs/.test(line)));
  assert.equal(builds.length, 4, 'production, the pull request check and both kinds of preview');
  for (const line of builds) assert.match(line, / --prerender\b/, line.trim());
  for (const step of steps) assert.match(step, /CHROME_PATH="\$\(command -v google-chrome\)"/, step.split('\n')[0].trim());
});

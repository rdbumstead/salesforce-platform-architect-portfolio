import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { resourceIndex } from '../build/resources.mjs';
import { siteStylesheet } from '../build/pages.mjs';
import { CORE_RANGE, REST_RANGE, SMALL_FONT_DIR, copySmallFonts, splitInterFaces } from '../build/small-fonts.mjs';

const FULL_FONT_DIR = resourceIndex().get('Portfolio_Fonts').source;
const WEIGHTS = ['400', '500', '600', '700'];
/** Table tags a woff2 file stores as a number. Only the ones up to loca matter here. */
const KNOWN_TAGS = ['cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca'];

/** The characters a woff2 file holds, read from its cmap table (format 4 or 12). */
function charactersIn(file) {
  const bytes = fs.readFileSync(file);
  assert.equal(bytes.toString('latin1', 0, 4), 'wOF2', file);
  const count = bytes.readUInt16BE(12);
  let at = 48;
  const number = () => {
    let value = 0;
    for (;;) {
      const byte = bytes[at++];
      value = value * 128 + (byte & 127);
      if (!(byte & 128)) return value;
    }
  };
  let offset = 0;
  let cmap = null;
  for (let i = 0; i < count; i += 1) {
    const flags = bytes[at++];
    let tag = KNOWN_TAGS[flags & 63] || `known ${flags & 63}`;
    if ((flags & 63) === 63) {
      tag = bytes.toString('latin1', at, at + 4);
      at += 4;
    }
    const original = number();
    const glyphs = tag === 'glyf' || tag === 'loca';
    const changed = glyphs ? flags >> 6 !== 3 : flags >> 6 !== 0;
    const length = changed ? number() : original;
    if (tag === 'cmap') cmap = { offset, length };
    offset += length;
  }
  const data = zlib.brotliDecompressSync(bytes.subarray(at, at + bytes.readUInt32BE(20)));
  const table = data.subarray(cmap.offset, cmap.offset + cmap.length);
  const found = new Set();
  for (let i = 0; i < table.readUInt16BE(2); i += 1) {
    const sub = table.subarray(table.readUInt32BE(4 + i * 8 + 4));
    const format = sub.readUInt16BE(0);
    if (format === 12) {
      for (let g = 0; g < sub.readUInt32BE(12); g += 1) {
        for (let c = sub.readUInt32BE(16 + g * 12); c <= sub.readUInt32BE(20 + g * 12); c += 1) found.add(c);
      }
    } else if (format === 4) {
      const twice = sub.readUInt16BE(6);
      for (let s = 0; s < twice; s += 2) {
        const end = sub.readUInt16BE(14 + s);
        const start = sub.readUInt16BE(16 + twice + s);
        for (let c = start; c <= end && c !== 0xffff; c += 1) found.add(c);
      }
    } else {
      assert.fail(`${file} has a cmap in format ${format}, which this test cannot read`);
    }
  }
  return found;
}

function charactersOf(range) {
  const all = new Set();
  range.split(',').forEach((part) => {
    const [, from, to = from] = part.trim().match(/^U\+([0-9A-F]+)(?:-([0-9A-F]+))?$/);
    for (let c = parseInt(from, 16); c <= parseInt(to, 16); c += 1) all.add(c);
  });
  return all;
}

const sorted = (set) => [...set].sort((a, b) => a - b).map((c) => `U+${c.toString(16).toUpperCase()}`);

test('the two character lists match what the font files hold, for every weight', () => {
  const core = charactersOf(CORE_RANGE);
  const rest = charactersOf(REST_RANGE);
  WEIGHTS.forEach((weight) => {
    const small = charactersIn(path.join(SMALL_FONT_DIR, `inter-core-${weight}-normal.woff2`));
    const full = charactersIn(path.join(FULL_FONT_DIR, `inter-latin-${weight}-normal.woff2`));
    assert.deepEqual(sorted(small), sorted(core), `the small Inter ${weight} file and CORE_RANGE`);
    // The full files also map U+0, which a page cannot show, so it is in neither list.
    assert.deepEqual(sorted([...full].filter((c) => c !== 0 && !core.has(c))), sorted(rest), `the full Inter ${weight} file and REST_RANGE`);
  });
});

test('each small file is little more than half its full file', () => {
  WEIGHTS.forEach((weight) => {
    const small = fs.statSync(path.join(SMALL_FONT_DIR, `inter-core-${weight}-normal.woff2`)).size;
    const full = fs.statSync(path.join(FULL_FONT_DIR, `inter-latin-${weight}-normal.woff2`)).size;
    assert.ok(small < full * 0.6, `Inter ${weight} is ${small} of ${full} bytes`);
  });
});

test('every Inter face in the site stylesheet gets a small twin and keeps its full file', () => {
  const distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'small-fonts-'));
  try {
    const urls = copySmallFonts(distDir);
    assert.deepEqual([...urls.keys()], WEIGHTS);
    const css = splitInterFaces(siteStylesheet(), urls);
    const faces = css.match(/@font-face\s*\{[^}]*\}/g).filter((face) => /"Inter"/.test(face));
    assert.equal(faces.length, WEIGHTS.length * 2);
    WEIGHTS.forEach((weight) => {
      const own = faces.filter((face) => face.includes(`font-weight: ${weight};`));
      const small = own.find((face) => face.includes(urls.get(weight)));
      const full = own.find((face) => face.includes(`/sr/Portfolio_Fonts/inter-latin-${weight}-normal.woff2`));
      assert.ok(small.includes(`unicode-range: ${CORE_RANGE};`));
      assert.ok(full.includes(`unicode-range: ${REST_RANGE};`));
      own.forEach((face) => assert.match(face, /font-display: swap;/));
      assert.ok(fs.existsSync(path.join(distDir, urls.get(weight))));
    });
    assert.equal(css.match(/"Fira Code";/g).length, siteStylesheet().match(/"Fira Code";/g).length, 'the code font is left alone');
  } finally {
    fs.rmSync(distDir, { recursive: true, force: true });
  }
});

test('an Inter weight with no small file fails the build', () => {
  assert.throws(() => splitInterFaces(siteStylesheet(), new Map([['400', '/assets/a.woff2']])), /Inter 500 has no small file/);
});

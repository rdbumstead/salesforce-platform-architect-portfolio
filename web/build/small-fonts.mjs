/**
 * Small Inter files for everyday text (SPAP-246).
 *
 * The full Latin files hold 230 characters and about 24 KB each, and home needs three of them
 * before its main text. The files in web/src/fonts hold plain English text and its usual marks,
 * at about 12 KB each. The full files stay on the page for every other character, and a browser
 * only fetches one when the page really shows such a character.
 *
 * Both lists below must match the files. A character listed for a file that does not hold it
 * would show in another font, or make the browser fetch the full file for nothing. That is why
 * REST_RANGE names each character and does not just say "everything else": some pages show
 * arrows that no Inter file here has. The test in small-fonts.test.mjs reads the files and
 * checks both lists.
 *
 * web/src/fonts/README.md has the command that makes the small files.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { WEB_DIR } from './site-plugin.mjs';

export const SMALL_FONT_DIR = path.join(WEB_DIR, 'src/fonts');

/** What the small files hold: ASCII, then the marks that English text uses. */
export const CORE_RANGE =
  'U+20-7E, U+A0, U+A7, U+A9, U+B7, U+2013-2014, U+2018-2019, U+201C-201D, U+2022, U+2026, U+2212';

/** What only the full files hold. */
export const REST_RANGE =
  'U+A1-A6, U+A8, U+AA-AC, U+AE-B6, U+B8-FF, U+131, U+152-153, U+2BB-2BC, U+2C6, U+2DA, U+2DC, ' +
  'U+300-301, U+303-304, U+308-309, U+323, U+2002, U+2009, U+200B, U+201A, U+201E, U+2032-2033, ' +
  'U+2039-203A, U+2044, U+20AC, U+2122, U+2191, U+2193, U+FEFF';

const INTER_FACE = /@font-face\s*\{[^}]*\/inter-latin-(\d+)-normal\.woff2[^}]*\}/g;

function withRange(face, range) {
  return face.replace(/\s*\}$/, `\n  unicode-range: ${range};\n}`);
}

/**
 * Copies the small files into dist/assets under a name that carries their hash, so they can be
 * cached for a year like the scripts.
 * @returns {Map<string, string>} font weight to served address
 */
export function copySmallFonts(distDir, sourceDir = SMALL_FONT_DIR) {
  const urls = new Map();
  fs.mkdirSync(path.join(distDir, 'assets'), { recursive: true });
  for (const name of fs.readdirSync(sourceDir).sort()) {
    const weight = (name.match(/^inter-core-(\d+)-normal\.woff2$/) || [])[1];
    if (!weight) continue;
    const bytes = fs.readFileSync(path.join(sourceDir, name));
    const digest = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 10);
    const url = `/assets/inter-core-${weight}-${digest}.woff2`;
    fs.writeFileSync(path.join(distDir, url), bytes);
    urls.set(weight, url);
  }
  return urls;
}

/**
 * Gives every Inter face in a stylesheet a small twin for everyday text and keeps the full face
 * for the rest. A weight with no small file fails the build, so it cannot go back to the full
 * file unnoticed.
 */
export function splitInterFaces(css, urls) {
  return css.replace(INTER_FACE, (face, weight) => {
    const url = urls.get(weight);
    if (!url) throw new Error(`Inter ${weight} has no small file in web/src/fonts. The README there says how to make one.`);
    const small = face.replace(/url\([^)]*\)/, `url("${url}")`);
    return `${withRange(small, CORE_RANGE)}\n${withRange(face, REST_RANGE)}`;
  });
}

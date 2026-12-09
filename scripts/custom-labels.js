// Reads a CustomLabels metadata file into a map of API name to value. It is the one reader
// for the package's custom labels: the static site build loads it to fill in
// @salesforce/label imports, and a Jest test loads it to mock the same import with the real
// text. It has no dependencies, so CommonJS and ES modules can both load it.
//
// It reads the file the way an XML parser would, for the small part of XML a labels file
// uses. Comments are skipped, CDATA is unwrapped, and named and numeric character
// references are decoded. Line endings become \n. A value's outer white space is trimmed, so
// padding in the file can never make the static text differ from the server's.
//
// It refuses a file it cannot read safely, with an error that names the label: a name given
// twice, a name that is not a valid API name, a label with no name or no value, an unclosed
// comment or CDATA section, and an & that starts no known reference.

const fs = require("fs");

const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]*$/;
// The CDATA marker uses NUL on purpose, because XML text can never hold it.
// eslint-disable-next-line no-control-regex
const PLACEHOLDER = /\u0000(\d+)\u0000/g;

/**
 * Takes every comment out of the text and puts every CDATA section aside, leaving a marker
 * in its place, so neither can be mistaken for a tag. Whichever starts first wins, as in XML.
 * A NUL character cannot appear in XML, so the marker cannot clash with real text.
 * @param {string} xml the file text
 * @param {string} source the file name, for errors
 * @returns {{text: string, cdata: string[]}} the text with markers, and each CDATA body
 */
function protect(xml, source) {
  const cdata = [];
  let text = "";
  let at = 0;
  for (;;) {
    const comment = xml.indexOf("<!--", at);
    const section = xml.indexOf("<![CDATA[", at);
    if (comment < 0 && section < 0) {
      return { text: text + xml.slice(at), cdata };
    }
    if (section < 0 || (comment >= 0 && comment < section)) {
      const end = xml.indexOf("-->", comment + 4);
      if (end < 0) {
        throw new Error(`${source} has a comment that is never closed.`);
      }
      text += xml.slice(at, comment);
      at = end + 3;
    } else {
      const end = xml.indexOf("]]>", section + 9);
      if (end < 0) {
        throw new Error(`${source} has a CDATA section that is never closed.`);
      }
      text += `${xml.slice(at, section)}\u0000${cdata.length}\u0000`;
      cdata.push(xml.slice(section + 9, end));
      at = end + 3;
    }
  }
}

/**
 * The text content of an element body: references decoded, CDATA put back as written.
 * @param {string} body the body with CDATA markers
 * @param {string[]} cdata the CDATA bodies
 * @param {string} where the label and field, for errors
 * @returns {string} the decoded text
 */
function decode(body, cdata, where) {
  if (body.replace(PLACEHOLDER, "").includes("<")) {
    throw new Error(`${where} holds markup where text belongs.`);
  }
  return body
    .split(PLACEHOLDER)
    .map((part, index) => {
      if (index % 2 === 1) return cdata[Number(part)];
      return part.replace(/&([^;\s&]*);?/g, (match, ref) => {
        if (!match.endsWith(";")) {
          throw new Error(`${where} has an & that starts no reference.`);
        }
        if (Object.prototype.hasOwnProperty.call(NAMED, ref)) {
          return NAMED[ref];
        }
        const numeric = /^#(?:x([0-9A-Fa-f]+)|([0-9]+))$/.exec(ref);
        const code = numeric
          ? parseInt(numeric[1] || numeric[2], numeric[1] ? 16 : 10)
          : NaN;
        if (
          !(code > 0 && code <= 0x10ffff) ||
          (code >= 0xd800 && code <= 0xdfff)
        ) {
          throw new Error(`${where} has an unknown reference ${match}.`);
        }
        return String.fromCodePoint(code);
      });
    })
    .join("");
}

/**
 * Every child element with this tag in a label block, as raw bodies. A self closing element
 * gives an empty body.
 */
function children(block, tag) {
  const pattern = new RegExp(
    `<${tag}(?:\\s[^>]*)?(?:/>|>([\\s\\S]*?)</${tag}\\s*>)`,
    "g"
  );
  return [...block.matchAll(pattern)].map((match) => match[1] || "");
}

/**
 * Each label in a CustomLabels file, in file order.
 * @param {string} xml the file text
 * @param {string} [source] the file name, for errors
 * @returns {{name: string, value: string, untrimmed: string}[]} untrimmed is the decoded
 *   value before its outer white space is trimmed
 */
function parseCustomLabelEntries(xml, source = "the labels file") {
  const { text, cdata } = protect(String(xml).replace(/\r\n?/g, "\n"), source);
  const entries = [];
  const seen = new Set();
  const blocks = text.matchAll(/<labels(?:\s[^>]*)?>([\s\S]*?)<\/labels\s*>/g);
  for (const [, block] of blocks) {
    const names = children(block, "fullName");
    if (names.length !== 1) {
      throw new Error(
        `${source} has a label with ${names.length} fullName elements.`
      );
    }
    const name = decode(names[0], cdata, `A fullName in ${source}`).trim();
    if (!NAME_PATTERN.test(name)) {
      throw new Error(
        `${source} has a label named ${JSON.stringify(name)}, which is not a valid API name.`
      );
    }
    if (seen.has(name)) {
      throw new Error(`${source} holds the label ${name} twice. Keep one.`);
    }
    seen.add(name);
    const values = children(block, "value");
    if (values.length !== 1) {
      throw new Error(
        `The label ${name} in ${source} has ${values.length} value elements.`
      );
    }
    const untrimmed = decode(
      values[0],
      cdata,
      `The label ${name} in ${source}`
    );
    const value = untrimmed.trim();
    if (!value) {
      throw new Error(`The label ${name} in ${source} has an empty value.`);
    }
    entries.push({ name, value, untrimmed });
  }
  return entries;
}

/**
 * Every label in a CustomLabels file text, by API name.
 * @param {string} xml the file text
 * @param {string} [source] the file name, for errors
 * @returns {Map<string, string>} API name to value
 */
function parseCustomLabels(xml, source) {
  return new Map(
    parseCustomLabelEntries(xml, source).map((entry) => [
      entry.name,
      entry.value
    ])
  );
}

/**
 * Every label in a CustomLabels file, by API name. A missing file holds no labels.
 * @param {string} file the labels metadata file
 * @returns {Map<string, string>} API name to value
 */
function readCustomLabels(file) {
  if (!fs.existsSync(file)) return new Map();
  return parseCustomLabels(fs.readFileSync(file, "utf8"), file);
}

module.exports = {
  parseCustomLabelEntries,
  parseCustomLabels,
  readCustomLabels
};

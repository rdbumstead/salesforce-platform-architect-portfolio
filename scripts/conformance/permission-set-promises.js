/**
 * Flags a permission set whose description promises access that its body does not grant.
 *
 * I added this after finding View_Unapproved_Testimonials_PS, which I have since deleted. Its
 * description said holders bypass the guest restriction rule on testimonials. Its body held a
 * label and an activation flag and nothing else, so assigning it granted nothing at all. Only
 * Portfolio_Admin grants the custom permission the restriction rule tests.
 *
 * The check treats any child of the PermissionSet root that is not plain metadata as a grant,
 * so a grant type added by a future API version is counted without changing this file. It
 * ignores the managed and internal sets, whose contents are not mine to answer for.
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..", "..");
const DIR = "packages/portfolio-site/main/default/permissionsets";

/** Children of PermissionSet that describe the set rather than grant anything. */
const METADATA_ONLY = new Set([
  "fullName",
  "label",
  "description",
  "hasActivationRequired",
  "license",
  "userLicense"
]);

/** Sets installed or managed by the platform, not written here. */
const NOT_MINE = /^(sfdcInternalInt__|sfdc_)/;

/** Words that make a description read as a promise of access. */
const PROMISE =
  /\b(bypass|grant|grants|granted|access|read|create|edit|delete|manage|view|publish|assign)\b/i;

/**
 * Collects the names of the root element's direct children, tracking depth so that a nested
 * tag such as the <object> inside <objectPermissions> is not mistaken for a child of the root.
 * A comment or processing instruction is matched whole and skipped, so a tag inside one never
 * counts.
 */
function rootChildren(xml) {
  const tag =
    /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<(\/)?([A-Za-z_][\w.\-]*)([^>]*?)(\/)?>/g;
  const children = [];
  let depth = 0;
  let match;

  while ((match = tag.exec(xml)) !== null) {
    const name = match[2];
    if (!name) {
      continue;
    }
    const closing = Boolean(match[1]);
    const selfClosing = Boolean(match[4]);

    if (selfClosing) {
      if (depth === 1) {
        children.push(name);
      }
      continue;
    }
    if (closing) {
      depth -= 1;
      continue;
    }
    if (depth === 1) {
      children.push(name);
    }
    depth += 1;
  }

  return children;
}

function describe(xml) {
  const match = xml.match(/<description[^>]*>([\s\S]*?)<\/description>/);
  if (!match) {
    return null;
  }
  return match[1].replace(/\s+/g, " ").trim();
}

function run() {
  const findings = [];
  const notes = [];
  const dir = path.join(ROOT, DIR);

  if (!fs.existsSync(dir)) {
    return {
      findings,
      notes: [`${DIR} does not exist, so nothing was checked.`]
    };
  }

  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".permissionset-meta.xml"))
    .sort();

  let checked = 0;

  for (const file of files) {
    const name = file.replace(".permissionset-meta.xml", "");
    if (NOT_MINE.test(name)) {
      continue;
    }
    checked += 1;

    const xml = fs.readFileSync(path.join(dir, file), "utf8");
    const grants = rootChildren(xml).filter((c) => !METADATA_ONLY.has(c));
    const description = describe(xml);

    if (grants.length > 0) {
      continue;
    }
    if (!description) {
      notes.push(
        `${name} grants nothing and carries no description, so it promises nothing. Probably dead rather than broken.`
      );
      continue;
    }

    findings.push({
      id: `empty-permission-set-${name}`,
      what: `${name} grants nothing but its description says it does`,
      severity: PROMISE.test(description) ? "functional" : "cosmetic",
      declared: `${DIR}/${file} description reads "${description}"`,
      actual:
        "The body holds only plain metadata. Assigning this set grants nothing.",
      why: "Anyone relying on this set to carry access does not have it. It fails closed, so it is a confusion rather than an exposure."
    });
  }

  notes.push(
    `Checked ${checked} permission sets of my own and skipped ${files.length - checked} managed or internal ones.`
  );

  return { findings, notes };
}

module.exports = {
  id: "permission-set-promises",
  title: "Permission sets that promise access and grant none",
  run,
  // Exported for the gate's own tests.
  rootChildren,
  METADATA_ONLY
};

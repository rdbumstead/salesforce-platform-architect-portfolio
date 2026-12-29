/**
 * Compares a default declared in an API spec against the constant the Apex actually uses.
 *
 * I added this after finding the PAPI spec declaring v2 as the default for X-API-Version
 * while ApiRequestContext served v1 when the header was absent. The spec's own prose said
 * v1, so the two halves of one parameter block disagreed and the machine readable half was
 * the wrong one. A client generated from that spec believes it is on v2 and gets v1.
 *
 * Each binding below names a parameter by its "name" field rather than by its component key,
 * so renaming a component does not silently skip the check. Where the effective value comes
 * from org settings, the binding records that, because a file can only prove what the code
 * falls back to and never what the org is set to today.
 */
const fs = require("fs");
const path = require("path");
const yaml = require("js-yaml");

const ROOT = path.resolve(__dirname, "..", "..");

const SAPI = "packages/integration-api/specs/salesforce-sapi-v2.yaml";
const PAPI = "packages/integration-api/specs/portfolio-papi-v2.yaml";
const CONTEXT =
  "packages/integration-api/main/default/classes/ApiRequestContext.cls";

const BINDINGS = [
  {
    id: "papi-api-version-default",
    what: "X-API-Version declared default",
    spec: PAPI,
    param: "X-API-Version",
    code: CONTEXT,
    constant: "SUPPORTED_VERSION",
    severity: "functional",
    why: "The version served when a caller sends no header."
  },
  {
    id: "sapi-api-version-default",
    what: "X-API-Version declared default",
    spec: SAPI,
    param: "X-API-Version",
    code: CONTEXT,
    constant: "SUPPORTED_VERSION",
    severity: "functional",
    why: "The version served when a caller sends no header."
  },
  {
    id: "sapi-limit-default",
    what: "limit declared default",
    spec: SAPI,
    param: "limit",
    code: CONTEXT,
    constant: "DEFAULT_LIMIT",
    orgSetting: "Api_Default_Page_Size",
    severity: "cosmetic",
    why: "The page size a caller gets when it sends no limit."
  },
  {
    id: "papi-limit-default",
    what: "limit declared default",
    spec: PAPI,
    param: "limit",
    code: CONTEXT,
    constant: "DEFAULT_LIMIT",
    orgSetting: "Api_Default_Page_Size",
    severity: "cosmetic",
    why: "The page size a caller gets when it sends no limit."
  }
];

/** Loads and parses one spec, cached so each file is read once. */
const specCache = new Map();
function loadSpec(rel) {
  if (!specCache.has(rel)) {
    const full = path.join(ROOT, rel);
    specCache.set(rel, yaml.load(fs.readFileSync(full, "utf8")));
  }
  return specCache.get(rel);
}

/**
 * Finds a parameter by its "name" field anywhere in components.parameters.
 * Returns the component key as well, so a finding can point at something a reader can grep.
 */
function findParam(spec, name) {
  const params = (spec && spec.components && spec.components.parameters) || {};
  for (const [key, value] of Object.entries(params)) {
    if (value && value.name === name) {
      return { key, value };
    }
  }
  return null;
}

/** Reads a `public static final` constant out of an Apex class by name. */
function apexConstant(rel, name) {
  const source = fs.readFileSync(path.join(ROOT, rel), "utf8");
  const pattern = new RegExp(
    "public\\s+static\\s+final\\s+(String|Integer|Decimal|Long)\\s+" +
      name +
      "\\s*=\\s*('([^']*)'|[0-9.]+)\\s*;"
  );
  const match = source.match(pattern);
  if (!match) {
    return null;
  }
  const raw = match[3] !== undefined ? match[3] : match[2];
  return { type: match[1], value: raw, line: lineOf(source, match.index) };
}

function lineOf(source, index) {
  return source.slice(0, index).split("\n").length;
}

/** Normalizes both sides to strings so 50 and "50" compare equal. */
function same(a, b) {
  return String(a) === String(b);
}

function run() {
  const findings = [];
  const notes = [];

  for (const binding of BINDINGS) {
    const spec = loadSpec(binding.spec);
    const found = findParam(spec, binding.param);

    if (!found) {
      notes.push(
        `${binding.id}: ${binding.spec} declares no parameter named ${binding.param}, so there is nothing to compare.`
      );
      continue;
    }

    const declared = found.value.schema && found.value.schema.default;
    if (declared === undefined) {
      notes.push(
        `${binding.id}: ${found.key} declares no default, so a client has nothing to rely on. Nothing to compare.`
      );
      continue;
    }

    const constant = apexConstant(binding.code, binding.constant);
    if (!constant) {
      notes.push(
        `${binding.id}: ${binding.constant} is not a literal constant in ${binding.code}. This binding needs rewriting or removing.`
      );
      continue;
    }

    if (same(declared, constant.value)) {
      notes.push(
        `${binding.id}: declared ${JSON.stringify(declared)} matches ${binding.constant}.` +
          (binding.orgSetting
            ? ` The effective value can still be overridden by ${binding.orgSetting}, which a file cannot settle.`
            : "")
      );
      continue;
    }

    findings.push({
      id: binding.id,
      what: binding.what,
      severity: binding.severity,
      declared: `${binding.spec} parameter ${found.key} declares default ${JSON.stringify(declared)}`,
      actual: `${binding.code}:${constant.line} has ${binding.constant} = ${JSON.stringify(constant.value)}`,
      why: binding.why,
      orgSetting: binding.orgSetting || null
    });
  }

  return { findings, notes };
}

module.exports = {
  id: "spec-defaults",
  title: "Declared spec defaults against the constants the code uses",
  run,
  // Exported for the gate's own tests.
  apexConstant,
  findParam,
  loadSpec,
  BINDINGS
};

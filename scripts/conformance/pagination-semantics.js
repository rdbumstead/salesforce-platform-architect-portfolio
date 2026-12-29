/**
 * Guards one defect in how X-Has-More is computed.
 *
 * The spec says the header means more records exist beyond the current offset. The code used
 * to set it from whether the page came back full, so a last page that was exactly the page
 * size reported that more records exist. A client then asked for the next page and got an
 * empty array. It now compares offset plus returned against the total.
 *
 * This is a narrow check rather than a general one. It exists so the defect cannot come back
 * quietly, and it reads the spec's own wording rather than a copy of it, so a change to the
 * contract shows up here instead of being assumed.
 */
const fs = require("fs");
const path = require("path");
const yaml = require("js-yaml");

const ROOT = path.resolve(__dirname, "..", "..");
const CONTEXT =
  "packages/integration-api/main/default/classes/ApiRequestContext.cls";
const SAPI = "packages/integration-api/specs/salesforce-sapi-v2.yaml";

/** Pulls one method body out of an Apex class by matching braces from its signature. */
function methodBody(source, signature) {
  const start = source.indexOf(signature);
  if (start === -1) {
    return null;
  }
  const open = source.indexOf("{", start);
  if (open === -1) {
    return null;
  }
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") {
      depth += 1;
    } else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) {
        return {
          text: source.slice(open, i + 1),
          line: source.slice(0, open).split("\n").length
        };
      }
    }
  }
  return null;
}

/** Reads what the spec says X-Has-More means, so the finding carries both sides. */
function specWording() {
  const spec = yaml.load(fs.readFileSync(path.join(ROOT, SAPI), "utf8"));
  const headers = (spec && spec.components && spec.components.headers) || {};
  for (const [key, value] of Object.entries(headers)) {
    if (/hasmore/i.test(key) && value && value.description) {
      return {
        key,
        description: value.description.replace(/\s+/g, " ").trim()
      };
    }
  }
  return null;
}

/**
 * Says which form the expression takes: "fullness" is the known defect, "remaining" is the
 * corrected form that sees the total and where the page started, and "unknown" is neither.
 */
function classify(expression) {
  if (/returnedCount\s*==\s*pageLimit/.test(expression)) {
    return "fullness";
  }
  return /totalCount/.test(expression) && /offset/i.test(expression)
    ? "remaining"
    : "unknown";
}

/** The whole statement that sets the header on one line, however the formatter split it. */
function headerStatement(text) {
  const at = text.indexOf("X-Has-More");
  if (at === -1) {
    return null;
  }
  const from = Math.max(text.lastIndexOf(";", at), text.lastIndexOf("{", at));
  const to = text.indexOf(";", at);
  return {
    expression: text
      .slice(from + 1, to === -1 ? text.length : to + 1)
      .replace(/\s+/g, " ")
      .trim(),
    lineOffset: text.slice(0, at).split("\n").length - 1
  };
}

function run() {
  const findings = [];
  const notes = [];

  const source = fs.readFileSync(path.join(ROOT, CONTEXT), "utf8");
  const body = methodBody(source, "public void paginate(");

  if (!body) {
    return {
      findings,
      notes: [
        `paginate was not found in ${CONTEXT}. This check needs rewriting against whatever replaced it.`
      ]
    };
  }

  const statement = headerStatement(body.text);

  if (!statement) {
    return {
      findings,
      notes: [
        `paginate no longer sets X-Has-More. This check needs rewriting against whatever replaced it.`
      ]
    };
  }

  const { expression } = statement;
  const lineNumber = body.line + statement.lineOffset;
  const wording = specWording();
  const declared = wording
    ? `${SAPI} header ${wording.key} says "${wording.description}"`
    : `${SAPI} declares no X-Has-More header description, so the contract is only in prose`;

  if (!wording) {
    notes.push(
      "The spec carries no description for X-Has-More, so the intended meaning rests on prose elsewhere."
    );
  }

  const form = classify(expression);

  if (form === "fullness") {
    findings.push({
      id: "has-more-from-page-fullness",
      what: "X-Has-More is true on a last page that is exactly full",
      severity: "functional",
      declared,
      actual: `${CONTEXT}:${lineNumber} sets it with ${expression}`,
      why: "A caller whose final page is exactly the page size is told more records exist, asks again and gets an empty array."
    });
  } else if (form === "remaining") {
    notes.push(
      `X-Has-More is computed from the total and the offset, which matches the contract. Expression: ${expression}`
    );
  } else {
    findings.push({
      id: "has-more-expression-unrecognised",
      what: "X-Has-More is computed in a way this check does not recognise",
      severity: "cosmetic",
      declared,
      actual: `${CONTEXT}:${lineNumber} sets it with ${expression}`,
      why: "The expression is neither the known defect nor the corrected form, so somebody should read it and then update this check."
    });
  }

  return { findings, notes };
}

module.exports = {
  id: "pagination-semantics",
  title: "How X-Has-More is computed against what the spec says it means",
  run,
  // Exported for the gate's own tests.
  classify,
  headerStatement
};

/**
 * Guards one defect in how X-Has-More is computed.
 *
 * The spec says the header means more records exist beyond the current offset. The code sets
 * it from whether the page came back full, so a last page that happens to be exactly the page
 * size reports that more records exist. A client then asks for the next page and gets an
 * empty array. The fix is to compare offset plus returned against the total.
 *
 * This is a narrow check rather than a general one. It exists so the defect cannot come back
 * quietly once it is fixed, and it reads the spec's own wording rather than a copy of it, so
 * a change to the contract shows up here instead of being assumed.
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

  const lines = body.text.split("\n");
  const index = lines.findIndex((l) => l.includes("X-Has-More"));

  if (index === -1) {
    return {
      findings,
      notes: [
        `paginate no longer sets X-Has-More. This check needs rewriting against whatever replaced it.`
      ]
    };
  }

  const expression = lines[index].trim();
  const lineNumber = body.line + index;
  const wording = specWording();
  const declared = wording
    ? `${SAPI} header ${wording.key} says "${wording.description}"`
    : `${SAPI} declares no X-Has-More header description, so the contract is only in prose`;

  if (!wording) {
    notes.push(
      "The spec carries no description for X-Has-More, so the intended meaning rests on prose elsewhere."
    );
  }

  // The known defect: the header is set from page fullness alone.
  const fromFullness = /returnedCount\s*==\s*pageLimit/.test(expression);
  // The corrected form has to see the total and where this page started.
  const seesOffsetAndTotal =
    /totalCount/.test(expression) && /offset/i.test(expression);

  if (fromFullness) {
    findings.push({
      id: "has-more-from-page-fullness",
      what: "X-Has-More is true on a last page that is exactly full",
      severity: "functional",
      declared,
      actual: `${CONTEXT}:${lineNumber} sets it with ${expression}`,
      why: "A caller whose final page is exactly the page size is told more records exist, asks again and gets an empty array."
    });
  } else if (seesOffsetAndTotal) {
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
  run
};

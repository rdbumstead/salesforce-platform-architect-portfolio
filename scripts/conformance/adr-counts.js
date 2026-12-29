/**
 * Compares a number stated in a decision record against the number the repository holds today.
 *
 * Decision records go stale in a way code does not, because nothing consumes them. A record
 * saying there are twenty three handler classes stays wrong forever, while a comment beside
 * the code gets read by whoever edits it next. This is the smallest useful way to give those
 * numbers a reader.
 *
 * Each binding carries a pattern that has to match the claim in the record and capture its
 * number, plus a counter that works the number out from files. When the pattern stops
 * matching, that is reported rather than passed over, because a reworded claim needs a human
 * to look at it and not a silent skip. Each counter also says in words exactly what it counted,
 * so a mismatch can be read without opening this file.
 *
 * Adding a claim is deliberately manual. There is no general way to turn prose into a count,
 * and pretending otherwise is how a check like this starts reporting things that are not true.
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..", "..");
const ADR_DIR = "docs/adr";
const SITE = "packages/portfolio-site/main/default";
const API = "packages/integration-api/main/default";

const WORDS = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20
};

/** Walks a directory tree and returns every file path relative to the repository root. */
function filesUnder(rel) {
  const base = path.join(ROOT, rel);
  if (!fs.existsSync(base)) {
    return [];
  }
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else {
        out.push(path.relative(ROOT, full).split(path.sep).join("/"));
      }
    }
  };
  walk(base);
  return out;
}

const COUNTERS = {
  restHandlerClasses() {
    // The routers carry a urlMapping too, and they dispatch rather than handle. Counting them
    // as handlers is how this counter first came out one too high in each direction.
    const matches = filesUnder(`${API}/classes`)
      .filter((f) => f.endsWith(".cls"))
      .filter((f) => !/Router\.cls$/.test(f))
      .filter((f) =>
        /urlMapping\s*=\s*'\/(sapi|papi)\//i.test(
          fs.readFileSync(path.join(ROOT, f), "utf8")
        )
      );
    return {
      value: matches.length,
      counted:
        "Apex classes under the integration package whose urlMapping starts /sapi/ or /papi/, not counting the two routers",
      evidence: matches.map((f) => f.split("/").pop()).sort()
    };
  },

  schemaVisualizerHideRows() {
    const matches = filesUnder(`${SITE}/customMetadata`).filter((f) =>
      /\/Schema_Visualizer_Object\.Hide_[^/]*\.md-meta\.xml$/.test(f)
    );
    return {
      value: matches.length,
      counted: "Schema_Visualizer_Object records whose name begins Hide_",
      evidence: matches.map((f) => f.split("/").pop()).sort()
    };
  },

  objectsCarryingPublicKey() {
    const matches = filesUnder(`${SITE}/objects`).filter((f) =>
      /\/fields\/Public_Key__c\.field-meta\.xml$/.test(f)
    );
    return {
      value: matches.length,
      counted: "objects with a Public_Key__c field file",
      evidence: matches.map((f) => f.split("/")[5]).sort()
    };
  }
};

const BINDINGS = [
  {
    id: "adr-040-handler-classes",
    adr: "040-versionless-api-urls.md",
    claim: /the\s+(\d+|[a-z]+)\s+handler\s+classes/i,
    counter: "restHandlerClasses",
    severity: "cosmetic",
    why: "The record leans on this count three times when arguing the change was safe."
  },
  {
    id: "adr-029-hidden-objects",
    adr: "029-schema-visualizer-scope-discovery-and-caching.md",
    claim: /(\d+|[a-z]+)\s+shipped\s+rows\s+hide\s+the\s+internal\s+objects/i,
    counter: "schemaVisualizerHideRows",
    severity: "cosmetic",
    why: "A reader uses this to know how much of the schema the visualizer hides."
  },
  {
    id: "adr-038-public-key-objects",
    adr: "038-stable-public-keys-in-the-api.md",
    claim: /(\d+|[a-z]+)\s+objects\s+carry\s+`?Public_Key__c`?/i,
    counter: "objectsCarryingPublicKey",
    severity: "cosmetic",
    why: "This is the surface of the stable key contract, so a reader needs it to be right."
  }
];

function toNumber(token) {
  if (/^\d+$/.test(token)) {
    return Number(token);
  }
  const word = WORDS[token.toLowerCase()];
  return word === undefined ? null : word;
}

function run() {
  const findings = [];
  const notes = [];

  for (const binding of BINDINGS) {
    const rel = `${ADR_DIR}/${binding.adr}`;
    const full = path.join(ROOT, rel);

    if (!fs.existsSync(full)) {
      notes.push(
        `${binding.id}: ${rel} does not exist. This binding names a record that has been renamed or removed.`
      );
      continue;
    }

    const text = fs.readFileSync(full, "utf8");
    const match = text.match(binding.claim);

    if (!match) {
      notes.push(
        `${binding.id}: the claim this binding watches is no longer worded the same way in ${rel}. Somebody should read it and update the pattern.`
      );
      continue;
    }

    const stated = toNumber(match[1]);
    if (stated === null) {
      notes.push(
        `${binding.id}: matched "${match[0].trim()}" in ${rel} but could not read "${match[1]}" as a number.`
      );
      continue;
    }

    const actual = COUNTERS[binding.counter]();
    const line = text.slice(0, match.index).split("\n").length;

    if (stated === actual.value) {
      notes.push(
        `${binding.id}: ${rel} says ${stated} and I count ${actual.value} ${actual.counted}.`
      );
      continue;
    }

    findings.push({
      id: binding.id,
      what: `${binding.adr} states a count that no longer matches the repository`,
      severity: binding.severity,
      declared: `${rel}:${line} says "${match[0].trim()}"`,
      actual: `I count ${actual.value} ${actual.counted}: ${actual.evidence.join(", ")}`,
      why: binding.why
    });
  }

  return { findings, notes };
}

module.exports = {
  id: "adr-counts",
  title: "Counts stated in decision records against the repository",
  run,
  // Exported for the gate's own tests.
  toNumber,
  BINDINGS,
  COUNTERS
};

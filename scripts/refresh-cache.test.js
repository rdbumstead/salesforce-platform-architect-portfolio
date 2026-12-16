// Tests for scripts/refresh-cache.js. Run: node --test scripts/refresh-cache.test.js
// No network and no sf: the sf runner is a fake that answers by command and query. The last
// tests read prod.yaml and deploy.yml, because the operations PERMIT binds the run text exactly.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { EXIT, parseArgs, jsonFrom, main } = require("./refresh-cache.js");

const JOB_ID = "707fj00000AbCdEAAA";
const NOW = new Date("2026-12-06T18:30:00.456Z");
const STARTED = "2026-12-06T18:30:00Z";
const LOGS = `62.0 APEX_CODE,DEBUG\n18:30:01.2 (5)|USER_DEBUG|[12]|ERROR|REFRESH_JOB_ID=${JOB_ID}\n`;

const ok = (result) => JSON.stringify({ status: 0, result });

/**
 * A fake sf. apex is the apex run answer, statuses the job statuses in poll order (the last
 * repeats), files the Source_File__mdt rows, fresh the 200 count and expiry the org's trial
 * expiry date. Every call is kept.
 */
function fakeSf({
  apex = ok({ success: true, compiled: true, logs: LOGS }),
  statuses = ["Queued", "Processing", "Completed"],
  files = [{ Path__c: "docs/a.md" }, { Path__c: "docs/b.md" }],
  fresh = 2,
  expiry = null,
  failQuery = null
} = {}) {
  const calls = [];
  let poll = 0;
  const run = (args) => {
    calls.push(args);
    if (args[0] === "apex") return { status: 0, stdout: apex, stderr: "" };
    const soql = args[args.indexOf("--query") + 1];
    if (failQuery && soql.includes(failQuery))
      return {
        status: 1,
        stdout: JSON.stringify({ status: 1, message: "INVALID_FIELD" }),
        stderr: ""
      };
    if (soql.startsWith("SELECT Status FROM AsyncApexJob")) {
      const status = statuses[Math.min(poll, statuses.length - 1)];
      poll += 1;
      return { status: 0, stdout: ok({ records: [{ Status: status }] }) };
    }
    if (soql.startsWith("SELECT TrialExpirationDate"))
      return {
        status: 0,
        stdout: ok({ records: [{ TrialExpirationDate: expiry }] })
      };
    if (soql.includes("FROM Source_File__mdt"))
      return {
        status: 0,
        stdout: ok({ totalSize: files.length, records: files })
      };
    if (soql.startsWith("SELECT COUNT() FROM Source_Cache__c"))
      return { status: 0, stdout: ok({ totalSize: fresh, records: [] }) };
    throw new Error(`Unexpected query ${soql}`);
  };
  return { run, calls };
}

function runMain(argv, sf = fakeSf(), env = { SF_TARGET_ORG: "glassops" }) {
  const lines = [];
  const waits = [];
  const code = main(argv, {
    env,
    run: sf.run,
    sleep: (ms) => waits.push(ms),
    log: (l) => lines.push(l),
    now: () => NOW
  });
  return { code, lines, waits, calls: sf.calls };
}

const queries = (calls) =>
  calls
    .filter((args) => args[0] === "data")
    .map((args) => args[args.indexOf("--query") + 1]);

test("parseArgs needs a kind, takes SF_TARGET_ORG and lets --target-org win", () => {
  assert.deepStrictEqual(
    parseArgs(["--kind", "docs"], { SF_TARGET_ORG: "a" }),
    {
      kind: "docs",
      targetOrg: "a",
      rehearsal: false
    }
  );
  assert.strictEqual(
    parseArgs(["--kind", "code", "--target-org", "b"], { SF_TARGET_ORG: "a" })
      .targetOrg,
    "b"
  );
  assert.strictEqual(
    parseArgs(["--kind", "code"], {
      SF_TARGET_ORG: "a",
      REFRESH_CACHE_REHEARSAL: "1"
    }).rehearsal,
    true
  );
  assert.strictEqual(
    parseArgs(["--kind", "code"], {
      SF_TARGET_ORG: "a",
      REFRESH_CACHE_REHEARSAL: "yes"
    }).rehearsal,
    false
  );
  for (const argv of [
    [],
    ["--kind"],
    ["--kind", "all"],
    ["--kind", "docs", "--extra"],
    ["--kind", "docs", "--target-org", "a b"]
  ])
    assert.throws(
      () => parseArgs(argv, { SF_TARGET_ORG: "a" }),
      argv.join(" ")
    );
  assert.throws(() => parseArgs(["--kind", "docs"], {}), /No org/);
});

test("a docs refresh runs its Apex script, waits for the job and passes on a full count", () => {
  const { code, lines, waits, calls } = runMain(["--kind", "docs"]);
  assert.strictEqual(code, EXIT.OK);
  assert.deepStrictEqual(calls[0], [
    "apex",
    "run",
    "--target-org",
    "glassops",
    "--file",
    "scripts/refresh-docs-cache.apex",
    "--json"
  ]);
  assert.deepStrictEqual(waits, [10000, 10000, 10000]);
  const soql = queries(calls);
  assert.strictEqual(
    soql[0],
    `SELECT Status FROM AsyncApexJob WHERE Id = '${JOB_ID}'`
  );
  assert.ok(
    soql.includes(
      "SELECT Id FROM Source_File__mdt WHERE Source_Key__c = 'docs'"
    )
  );
  assert.ok(
    soql.includes(
      `SELECT COUNT() FROM Source_Cache__c WHERE Path__c LIKE 'docs/%' AND (NOT Path__c LIKE '%#part-%') AND Last_Status__c = '200' AND Checked_At__c >= ${STARTED}`
    )
  );
  assert.ok(lines.some((l) => l.includes(`queued job ${JOB_ID}`)));
  assert.ok(lines.some((l) => l.includes(`since ${STARTED}: 2 of 2`)));
  // A run that is not a rehearsal never asks whether the org is a scratch org.
  assert.ok(!soql.some((q) => q.includes("TrialExpirationDate")));
});

test("a code refresh counts distinct trimmed paths and fails when one was not read fresh", () => {
  const files = [
    { Path__c: "packages/a.cls" },
    { Path__c: " packages/a.cls " },
    { Path__c: "packages/b.cls" }
  ];
  const pass = runMain(["--kind", "code"], fakeSf({ files, fresh: 2 }));
  assert.strictEqual(pass.code, EXIT.OK);
  assert.strictEqual(pass.calls[0][5], "scripts/refresh-code-cache.apex");
  assert.ok(
    queries(pass.calls).includes(
      `SELECT COUNT() FROM Source_Cache__c WHERE (NOT Path__c LIKE 'docs/%') AND (NOT Path__c LIKE '%#part-%') AND Last_Status__c = '200' AND Checked_At__c >= ${STARTED}`
    )
  );
  const fail = runMain(["--kind", "code"], fakeSf({ files, fresh: 1 }));
  assert.strictEqual(fail.code, EXIT.FAILED);
  assert.ok(fail.lines.some((l) => l.includes("1 of 2")));
  assert.ok(
    fail.lines.some((l) => l.includes("Not every code file was refreshed"))
  );
});

test("a failed Apex script or one that prints no job Id exits 2 before any wait", () => {
  const failed = runMain(
    ["--kind", "docs"],
    fakeSf({
      apex: JSON.stringify({
        status: 1,
        result: {
          success: false,
          exceptionMessage: "No docs path is configured"
        }
      })
    })
  );
  assert.strictEqual(failed.code, EXIT.FAILED);
  assert.ok(failed.lines.some((l) => l.includes("No docs path is configured")));
  assert.deepStrictEqual(failed.waits, []);

  const noId = runMain(
    ["--kind", "docs"],
    fakeSf({ apex: ok({ success: true, logs: "nothing here" }) })
  );
  assert.strictEqual(noId.code, EXIT.FAILED);
  assert.ok(noId.lines.some((l) => l.includes("printed no job Id")));
  assert.deepStrictEqual(noId.waits, []);
});

test("a failed job, or one that never ends in 30 polls, exits 2 without counting", () => {
  const failed = runMain(["--kind", "docs"], fakeSf({ statuses: ["Failed"] }));
  assert.strictEqual(failed.code, EXIT.FAILED);
  assert.strictEqual(failed.waits.length, 1);
  assert.ok(!queries(failed.calls).some((q) => q.includes("Source_Cache__c")));

  const stuck = runMain(
    ["--kind", "docs"],
    fakeSf({ statuses: ["Processing"] })
  );
  assert.strictEqual(stuck.code, EXIT.FAILED);
  assert.strictEqual(stuck.waits.length, 30);
  assert.ok(stuck.lines.some((l) => l.includes("did not complete")));
});

test("a query that fails exits 2 with its message", () => {
  const { code, lines } = runMain(
    ["--kind", "docs"],
    fakeSf({ failQuery: "FROM Source_File__mdt" })
  );
  assert.strictEqual(code, EXIT.FAILED);
  assert.ok(lines.some((l) => l.includes("INVALID_FIELD")));
});

test("a rehearsal on a scratch org runs the job, reads the expected count and stops", () => {
  const { code, lines, calls } = runMain(
    ["--kind", "docs"],
    fakeSf({ fresh: 0, expiry: "2026-12-07" }),
    { SF_TARGET_ORG: "glassops", REFRESH_CACHE_REHEARSAL: "1" }
  );
  assert.strictEqual(code, EXIT.OK);
  assert.ok(
    lines.some((l) => l.includes("a rehearsal, 2 docs files configured"))
  );
  const soql = queries(calls);
  assert.strictEqual(soql[0], "SELECT TrialExpirationDate FROM Organization");
  assert.ok(calls.some((args) => args[0] === "apex"));
  assert.ok(soql.some((q) => q.startsWith("SELECT Status FROM AsyncApexJob")));
  // A scratch admin cannot read the cache fields, so the fresh count is never queried.
  assert.ok(!soql.some((q) => q.includes("Source_Cache__c")));
});

test("a rehearsal is refused on an org with no trial expiry date, and nothing runs", () => {
  const { code, lines, calls } = runMain(
    ["--kind", "docs"],
    fakeSf({ fresh: 0, expiry: null }),
    { SF_TARGET_ORG: "glassops", REFRESH_CACHE_REHEARSAL: "1" }
  );
  assert.strictEqual(code, EXIT.USAGE);
  assert.ok(lines.some((l) => l.includes("not a scratch org")));
  assert.ok(!calls.some((args) => args[0] === "apex"));
});

test("reads the JSON after a notice sf prints first", () => {
  assert.deepStrictEqual(jsonFrom('Warning: update\n{"status":0}', "x"), {
    status: 0
  });
  assert.throws(() => jsonFrom("no json", "x"), /printed no JSON/);
});

// The operations PERMIT binds the SHA-256 of the operation's run text, and deploy.yml names the
// operation in gate --ops and op, so the names and the text must match.
const ROOT = path.join(__dirname, "..");
const read = (file) =>
  fs.readFileSync(path.join(ROOT, file), "utf8").replace(/\r\n/g, "\n");

const OPERATIONS = [
  { job: "docs-cache", operation: "refresh-docs-cache", kind: "docs" },
  { job: "code-cache", operation: "refresh-code-cache", kind: "code" }
];

test("prod.yaml declares both refreshes as scheduled-ok writes on prod with this script", () => {
  const prod = read(".github/glassops/prod.yaml");
  for (const { operation, kind } of OPERATIONS) {
    const block = prod.match(
      new RegExp(`\\n {2}${operation}:\\n((?: {4}.+\\n)+)`)
    );
    assert.ok(block, `prod.yaml declares operations.${operation}`);
    const fields = Object.fromEntries(
      block[1]
        .trim()
        .split("\n")
        .map((line) => line.trim().split(/:\s+/))
    );
    assert.deepStrictEqual(fields, {
      target: "prod",
      run: `node scripts/refresh-cache.js --kind ${kind}`,
      writes: "true",
      schedule_ok: "true"
    });
    assert.ok(
      fs.existsSync(path.join(ROOT, `scripts/refresh-${kind}-cache.apex`)),
      `scripts/refresh-${kind}-cache.apex exists`
    );
  }
});

test("deploy.yml gates and runs each refresh in its own job, with no runner login", () => {
  const deploy = read(".github/workflows/deploy.yml");
  for (const { job: name, operation } of OPERATIONS) {
    const start = deploy.indexOf(`\n  ${name}:\n`);
    assert.ok(start > 0, `deploy.yml has a ${name} job`);
    const next = deploy.slice(start + 1).search(/\n {2}[a-z_-]+:\n/);
    const job = deploy.slice(start, next < 0 ? undefined : start + 1 + next);
    assert.match(job, new RegExp(`OPERATION: ${operation}\\n`));
    assert.match(job, /gate --ops "\$OPERATION" --config "\$GLASSOPS_CONFIG"/);
    assert.match(
      job,
      /"\$\{G\[@\]\}" op "\$OPERATION" --config "\$GLASSOPS_CONFIG"/
    );
    assert.match(job, /id-token: write/);
    // The 60 second wait for GitHub's cache comes before the gate, so the PERMIT is fresh.
    assert.ok(job.indexOf("sleep 60") < job.indexOf("gate --ops"));
    assert.doesNotMatch(job, /sf (apex|data) /);
  }
  // No job in deploy.yml signs in with the setup action any more.
  assert.doesNotMatch(deploy, /setup-salesforce-action/);
});

/**
 * What stops a decision record from showing on the docs page. Every file in docs/adr needs a
 * Source_File docs record with the same path and a sort order equal to its number, because the
 * docs list and the document reader are built from those records alone. Returns one line per
 * problem, empty when the files and records agree.
 */
function adrRecordProblems(adrFiles, records, headings = {}) {
  const problems = [];
  // A label is its file's first heading without the "# ADR-nnn: " prefix. Two differences are
  // allowed because the label is plain text: a spaced en dash reads as a colon, and the XML
  // escapes in the record are undone before comparing.
  const plain = (text) =>
    text
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&")
      .replace(/ – /g, ": ")
      .trim();
  const expectedLabel = (heading) =>
    plain(heading.replace(/^#\s*ADR-\d+:\s*/, ""));
  const byNumber = new Map();
  for (const record of records) {
    const match = /^docs_adr_(\d{3})$/.exec(record.name);
    if (!match) {
      problems.push(`${record.name} is not named docs_adr_<three digits>`);
      continue;
    }
    byNumber.set(match[1], record);
  }
  const numbers = new Set();
  for (const file of adrFiles) {
    const number = /^(\d{3})-/.exec(file)?.[1];
    if (!number) {
      problems.push(
        `docs/adr/${file} does not start with a three digit number`
      );
      continue;
    }
    numbers.add(number);
    const record = byNumber.get(number);
    if (!record) {
      problems.push(
        `ADR-${number} has no Source_File.docs_adr_${number} record`
      );
      continue;
    }
    if (record.path !== `docs/adr/${file}`) {
      problems.push(
        `ADR-${number} record points at ${record.path}, not docs/adr/${file}`
      );
    }
    if (record.sortOrder !== Number(number)) {
      problems.push(`ADR-${number} record has sort order ${record.sortOrder}`);
    }
    if (!record.label) {
      problems.push(`ADR-${number} record has no label`);
    } else if (
      headings[file] !== undefined &&
      plain(record.label) !== expectedLabel(headings[file])
    ) {
      problems.push(
        `ADR-${number} label "${record.label}" differs from its heading "${headings[file]}"`
      );
    }
  }
  for (const number of byNumber.keys()) {
    if (!numbers.has(number)) {
      problems.push(`docs_adr_${number} has no file in docs/adr`);
    }
  }
  return problems;
}

/** The docs_adr_* Source_File records, read from the metadata folder. */
function adrRecords() {
  const dir = path.join(
    ROOT,
    "packages/portfolio-site/main/default/customMetadata"
  );
  const field = (xml, name) =>
    new RegExp(`<field>${name}</field>\\s*<value[^>]*>([^<]*)</value>`)
      .exec(xml)?.[1]
      ?.trim();
  return fs
    .readdirSync(dir)
    .filter((name) => /^Source_File\.docs_adr_.*\.md-meta\.xml$/.test(name))
    .map((name) => {
      const xml = fs.readFileSync(path.join(dir, name), "utf8");
      return {
        name: name.replace(/^Source_File\./, "").replace(/\.md-meta\.xml$/, ""),
        path: field(xml, "Path__c"),
        label: field(xml, "Label__c"),
        sortOrder: Number(field(xml, "Sort_Order__c"))
      };
    });
}

test("every decision record in docs/adr has a Source_File record, so it lists and opens on the docs page", () => {
  const adrFiles = fs
    .readdirSync(path.join(ROOT, "docs/adr"))
    .filter((name) => name.endsWith(".md"));
  assert.ok(adrFiles.length >= 45, "docs/adr holds the decision records");
  const headings = Object.fromEntries(
    adrFiles.map((name) => [
      name,
      fs
        .readFileSync(path.join(ROOT, "docs/adr", name), "utf8")
        .split(/\r?\n/)[0]
    ])
  );
  assert.deepStrictEqual(
    adrRecordProblems(adrFiles, adrRecords(), headings),
    []
  );
});

test("the decision record check names a missing, stray, mispointed and mis-sorted record", () => {
  const files = ["001-a.md", "002-b.md"];
  const good = [
    {
      name: "docs_adr_001",
      path: "docs/adr/001-a.md",
      label: "A",
      sortOrder: 1
    },
    {
      name: "docs_adr_002",
      path: "docs/adr/002-b.md",
      label: "B",
      sortOrder: 2
    }
  ];
  assert.deepStrictEqual(adrRecordProblems(files, good), []);
  const headings = { "001-a.md": "# ADR-001: A", "002-b.md": "# ADR-002: B" };
  assert.deepStrictEqual(adrRecordProblems(files, good, headings), []);
  assert.match(
    adrRecordProblems(
      files,
      [good[0], { ...good[1], label: "Shortened" }],
      headings
    )[0],
    /ADR-002 label "Shortened" differs from its heading/
  );
  assert.deepStrictEqual(
    adrRecordProblems(files, [good[0], { ...good[1], label: "X & Y: Z" }], {
      ...headings,
      "002-b.md": "# ADR-002: X &amp; Y – Z"
    }),
    []
  );
  assert.deepStrictEqual(adrRecordProblems(files, [good[0]]), [
    "ADR-002 has no Source_File.docs_adr_002 record"
  ]);
  assert.deepStrictEqual(
    adrRecordProblems(files, [
      ...good,
      {
        name: "docs_adr_003",
        path: "docs/adr/003-c.md",
        label: "C",
        sortOrder: 3
      }
    ]),
    ["docs_adr_003 has no file in docs/adr"]
  );
  assert.match(
    adrRecordProblems(files, [
      { ...good[0], path: "docs/adr/009-x.md" },
      good[1]
    ])[0],
    /ADR-001 record points at docs\/adr\/009-x\.md/
  );
  assert.match(
    adrRecordProblems(files, [good[0], { ...good[1], sortOrder: 7 }])[0],
    /ADR-002 record has sort order 7/
  );
  assert.match(
    adrRecordProblems(files, [good[0], { ...good[1], label: "" }])[0],
    /ADR-002 record has no label/
  );
});

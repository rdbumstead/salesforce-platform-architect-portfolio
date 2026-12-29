import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { place } from "../build/main-data.mjs";

// The main site build takes its data from a signed read of main. These tests pin that the read
// must be for main, this run, commit and event, from this attempt or an earlier one, that only
// plain files are read, that the results have the agreed keys and only public, verified items,
// and that a refusal writes nothing.

const COMMIT = "a".repeat(40);
const OLDER = "b".repeat(40);
const ENV = {
  GITHUB_RUN_ID: "345",
  GITHUB_RUN_ATTEMPT: "2",
  GITHUB_SHA: COMMIT,
  GITHUB_EVENT_NAME: "push"
};
const READ_AT = "2026-12-27T10:00:00.000Z";
const SCRIPT = fileURLToPath(
  new URL("../build/main-data.mjs", import.meta.url)
);

const SNAPSHOT = {
  version: 1,
  generatedAt: READ_AT,
  owner: { name: "Sample Person", currentEmployer: "Sample Co" },
  roles: [
    {
      id: "r1",
      employer: "Sample Co",
      title: "Architect",
      start: "2020-01-01",
      end: null,
      current: true
    }
  ],
  items: [
    {
      id: "s1",
      type: "skill",
      text: "Apex",
      tags: [],
      priority: 1,
      verified: true,
      visibility: "public"
    }
  ]
};

const statementFor = (changes = {}) => ({
  schema: "glassops.op-results/v2",
  default_branch: { name: "main", commit: COMMIT, event: "push" },
  run: { ci: "github", repository: "owner/repo", id: "345", attempt: "1" },
  ...changes
});

const resultsFor = (changes = {}) => ({
  version: 1,
  orgId: "00D000000000001",
  readAt: READ_AT,
  results: { "A.b": { value: 1 }, "C.d": [] },
  snapshot: SNAPSHOT,
  ...changes
});

function setUp(t, { statement = statementFor(), results = resultsFor() } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "main-data-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const read = path.join(dir, "read");
  const web = path.join(dir, "web");
  fs.mkdirSync(path.join(read, "op.site-export.out"), { recursive: true });
  fs.mkdirSync(web);
  const text = (value) =>
    typeof value === "string" ? value : JSON.stringify(value);
  fs.writeFileSync(
    path.join(read, "op.site-export.results.json"),
    text(statement)
  );
  fs.writeFileSync(
    path.join(read, "op.site-export.out/results.json"),
    text(results)
  );
  return { dir, read, web };
}

/** The refusal names the check, and the web folder stays as empty as it started. */
function refused({ read, web }, check, env = ENV) {
  assert.throws(
    () => place({ read, web, env }),
    (error) =>
      error.check === check && error.message.includes(`the ${check} check`)
  );
  assert.deepEqual(fs.readdirSync(web), []);
}

const json = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

test("a read of main for this run is placed with the manifest the export writes", (t) => {
  const { read, web } = setUp(t);
  assert.deepEqual(place({ read, web, env: ENV }), {
    reads: 2,
    commit: COMMIT
  });
  assert.deepEqual(
    json(path.join(web, ".data/reads.json")),
    resultsFor().results
  );
  assert.deepEqual(json(path.join(web, ".data/manifest.json")), {
    builtAt: READ_AT,
    orgId: "00D000000000001",
    commit: COMMIT,
    fixture: false,
    reads: 2
  });
  assert.deepEqual(
    json(path.join(web, "functions/_generated/resume-snapshot.json")),
    SNAPSHOT
  );
});

test("a build of an older commit of main keeps the run commit on the statement and BUILD_SHA on the manifest", (t) => {
  const { read, web } = setUp(t);
  assert.equal(
    place({ read, web, env: { ...ENV, BUILD_SHA: OLDER } }).commit,
    OLDER
  );
  assert.equal(json(path.join(web, ".data/manifest.json")).commit, OLDER);
});

/** SNAPSHOT as a newer commit of main reads it, with keys the commit being built does not know. */
const NEWER_SNAPSHOT = {
  ...SNAPSHOT,
  owner: { ...SNAPSHOT.owner, laterKey: "later owner" },
  roles: SNAPSHOT.roles.map((role) => ({ ...role, laterKey: "later role" })),
  items: SNAPSHOT.items.map((item) => ({ ...item, laterKey: "later item" }))
};

test("a build of an older commit drops the snapshot keys that commit does not know", (t) => {
  const { read, web } = setUp(t, {
    results: resultsFor({ snapshot: NEWER_SNAPSHOT })
  });
  place({ read, web, env: { ...ENV, BUILD_SHA: OLDER } });
  assert.deepEqual(
    json(path.join(web, "functions/_generated/resume-snapshot.json")),
    SNAPSHOT
  );
});

test("a build of the run's own commit still refuses a key the contract does not name", (t) => {
  for (const env of [ENV, { ...ENV, BUILD_SHA: COMMIT }]) {
    const files = setUp(t, {
      results: resultsFor({ snapshot: NEWER_SNAPSHOT })
    });
    refused(files, "snapshot", env);
  }
});

test("a build of an older commit still refuses items that are not public or break the contract", (t) => {
  const env = { ...ENV, BUILD_SHA: OLDER };
  for (const changes of [
    { visibility: "private" },
    { verified: false },
    { type: "later type" },
    { text: "" }
  ]) {
    const snapshot = {
      ...NEWER_SNAPSHOT,
      items: [{ ...NEWER_SNAPSHOT.items[0], ...changes }]
    };
    refused(setUp(t, { results: resultsFor({ snapshot }) }), "snapshot", env);
  }
});

test("a statement for the older commit being built is refused", (t) => {
  const older = statementFor({
    default_branch: { name: "main", commit: OLDER, event: "push" }
  });
  refused(setUp(t, { statement: older }), "commit", {
    ...ENV,
    BUILD_SHA: OLDER
  });
});

test("an earlier attempt of this run passes and a later one is refused", (t) => {
  const run = (attempt) => statementFor({ run: { id: 345, attempt } });
  const earlier = setUp(t, { statement: run(1) });
  assert.equal(
    place({
      read: earlier.read,
      web: earlier.web,
      env: { ...ENV, GITHUB_RUN_ATTEMPT: "3" }
    }).reads,
    2
  );
  const same = setUp(t, { statement: run("2") });
  assert.equal(place({ read: same.read, web: same.web, env: ENV }).reads, 2);
  refused(setUp(t, { statement: run(3) }), "run attempt");
  refused(setUp(t, { statement: run(0) }), "run attempt");
});

test("a statement that is not for a default branch read of this run is refused", (t) => {
  const branch = (changes) => ({
    default_branch: { name: "main", commit: COMMIT, event: "push", ...changes }
  });
  const cases = [
    ["default branch", { schema: "glassops.op-results/v1" }],
    ["default branch", { pull_request: { number: 1 } }],
    ["default branch", { default_branch: undefined }],
    ["branch", branch({ name: "release" })],
    ["commit", branch({ commit: OLDER })],
    ["event", branch({ event: "schedule" })],
    ["run id", { run: { id: "346", attempt: "1" } }],
    ["run id", { run: undefined }]
  ];
  for (const [check, changes] of cases)
    refused(setUp(t, { statement: statementFor(changes) }), check);
  refused(setUp(t, { statement: "{" }), "statement");
});

test("a run that does not say what it is takes nothing", (t) => {
  const files = setUp(t);
  for (const name of Object.keys(ENV))
    refused(files, "environment", { ...ENV, [name]: "" });
});

test("results with other keys than the agreed ones are refused", (t) => {
  const missing = resultsFor();
  delete missing.orgId;
  for (const results of [
    resultsFor({ notServed: [] }),
    missing,
    resultsFor({ readAt: "today" }),
    resultsFor({ version: 2 }),
    "[]"
  ]) {
    refused(setUp(t, { results }), "results keys");
  }
});

test("a snapshot with an item that is not verified and public is refused", (t) => {
  for (const changes of [{ verified: false }, { visibility: "private" }]) {
    const snapshot = {
      ...SNAPSHOT,
      items: [...SNAPSHOT.items, { ...SNAPSHOT.items[0], id: "s2", ...changes }]
    };
    refused(setUp(t, { results: resultsFor({ snapshot }) }), "snapshot");
  }
  refused(
    setUp(t, { results: resultsFor({ snapshot: { ...SNAPSHOT, roles: [] } }) }),
    "snapshot"
  );
});

const PAST_ROLE = {
  id: "past-role",
  employer: "Old Co",
  title: "Developer",
  start: "2015-01-01",
  end: "2019-12-31",
  current: false
};

test("a past role that no item names is refused, and the error gives only a count", (t) => {
  const snapshot = { ...SNAPSHOT, roles: [...SNAPSHOT.roles, PAST_ROLE] };
  const files = setUp(t, { results: resultsFor({ snapshot }) });
  refused(files, "snapshot");
  assert.throws(
    () => place({ read: files.read, web: files.web, env: ENV }),
    (error) =>
      /holds 1 roles/.test(error.message) &&
      !/past-role|Old Co|Developer/.test(error.message)
  );
});

test("a current role with no bullet and a past role with one are accepted", (t) => {
  const bullet = {
    ...SNAPSHOT.items[0],
    id: "b1",
    type: "bullet",
    roleId: PAST_ROLE.id
  };
  const snapshot = {
    ...SNAPSHOT,
    roles: [...SNAPSHOT.roles, PAST_ROLE],
    items: [...SNAPSHOT.items, bullet]
  };
  assert.ok(snapshot.items.every((item) => item.roleId !== "r1"));
  const { read, web } = setUp(t, { results: resultsFor({ snapshot }) });
  assert.equal(place({ read, web, env: ENV }).reads, 2);
});

/** A refusal whose message gives the count and none of the words. */
function refusedQuietly(files, check, count, words) {
  refused(files, check);
  assert.throws(
    () => place({ read: files.read, web: files.web, env: ENV }),
    (error) => count.test(error.message) && !words.test(error.message)
  );
}

test("a key on owner or a role that the contract does not name is refused", (t) => {
  const snapshot = {
    ...SNAPSHOT,
    owner: { ...SNAPSHOT.owner, phone: "555-0100" },
    roles: [{ ...SNAPSHOT.roles[0], privateNote: "secret words" }]
  };
  refusedQuietly(
    setUp(t, { results: resultsFor({ snapshot }) }),
    "snapshot",
    /hold 2 keys/,
    /phone|555-0100|privateNote|secret/
  );
});

test("a role with no start or end date is accepted", (t) => {
  const role = { ...SNAPSHOT.roles[0], start: null };
  delete role.end;
  const snapshot = { ...SNAPSHOT, roles: [{ ...role, end: null }] };
  const { read, web } = setUp(t, { results: resultsFor({ snapshot }) });
  assert.equal(place({ read, web, env: ENV }).reads, 2);
});

test("an empty results object is refused", (t) => {
  refusedQuietly(
    setUp(t, { results: resultsFor({ results: {} }) }),
    "results keys",
    /holds 0 reads/,
    /00D000000000001/
  );
});

test("a readAt that is not a real date and time is refused", (t) => {
  for (const readAt of [
    "2026-02-30T00:00:00Z",
    "2026-13-01T00:00:00Z",
    "2027-02-29T00:00:00Z",
    "2026-12-27T24:00:00Z",
    "2026-12-27T10:60:00Z",
    "2026-12-27T10:00:00+24:00"
  ]) {
    refused(setUp(t, { results: resultsFor({ readAt }) }), "results keys");
  }
  const leap = setUp(t, {
    results: resultsFor({ readAt: "2028-02-29T23:59:59.5+05:30" })
  });
  assert.equal(place({ read: leap.read, web: leap.web, env: ENV }).reads, 2);
});

test("anything in the output folder besides the results file is refused", (t) => {
  for (const add of [
    (file) => fs.writeFileSync(file, "private words"),
    (file) => fs.mkdirSync(file)
  ]) {
    const files = setUp(t);
    add(path.join(files.read, "op.site-export.out/surprise.txt"));
    refusedQuietly(
      files,
      "output folder",
      /holds 1 entries/,
      /surprise|private/
    );
  }
});

const PLACED = [
  ".data/reads.json",
  ".data/manifest.json",
  "functions/_generated/resume-snapshot.json"
];

test("a refused read removes what an earlier place wrote, and nothing else", (t) => {
  const { read, web } = setUp(t);
  place({ read, web, env: ENV });
  fs.writeFileSync(path.join(web, ".data/other.json"), "{}");
  assert.throws(
    () => place({ read, web, env: { ...ENV, GITHUB_RUN_ID: "999" } }),
    { check: "run id" }
  );
  for (const relative of PLACED)
    assert.equal(fs.existsSync(path.join(web, relative)), false, relative);
  assert.equal(fs.existsSync(path.join(web, ".data/other.json")), true);
});

test("nothing is removed through a linked folder", (t) => {
  const { dir, read, web } = setUp(t);
  const elsewhere = path.join(dir, "elsewhere");
  fs.mkdirSync(elsewhere);
  fs.writeFileSync(path.join(elsewhere, "reads.json"), "kept");
  fs.symlinkSync(elsewhere, path.join(web, ".data"), "junction");
  assert.throws(() => place({ read, web, env: ENV }), { check: "destination" });
  assert.equal(
    fs.readFileSync(path.join(elsewhere, "reads.json"), "utf8"),
    "kept"
  );
});

test("a broken contract is reported as a count, with no id", (t) => {
  const snapshot = {
    ...SNAPSHOT,
    items: [...SNAPSHOT.items, { ...SNAPSHOT.items[0], id: "S1" }]
  };
  const { read, web } = setUp(t, { results: resultsFor({ snapshot }) });
  assert.throws(
    () => place({ read, web, env: ENV }),
    (error) => /in 1 places/.test(error.message) && !/S1/.test(error.message)
  );
});

test("a missing file, a second hard link or a linked folder is refused", (t) => {
  const missing = setUp(t);
  fs.rmSync(path.join(missing.read, "op.site-export.results.json"));
  refused(missing, "plain files");

  const hard = setUp(t);
  fs.linkSync(
    path.join(hard.read, "op.site-export.out/results.json"),
    path.join(hard.dir, "second")
  );
  refused(hard, "plain files");

  // A junction needs no special right on Windows, so this case runs everywhere.
  const inside = setUp(t);
  fs.rmSync(path.join(inside.read, "op.site-export.out/results.json"));
  fs.symlinkSync(
    inside.web,
    path.join(inside.read, "op.site-export.out/results.json"),
    "junction"
  );
  refused(inside, "plain files");

  const folder = setUp(t);
  fs.renameSync(
    path.join(folder.read, "op.site-export.out"),
    path.join(folder.dir, "real")
  );
  fs.symlinkSync(
    path.join(folder.dir, "real"),
    path.join(folder.read, "op.site-export.out"),
    "junction"
  );
  refused(folder, "plain files");
});

test("a destination behind a link is refused before anything is written", (t) => {
  const { dir, read, web } = setUp(t);
  const elsewhere = path.join(dir, "elsewhere");
  fs.mkdirSync(elsewhere);
  fs.symlinkSync(elsewhere, path.join(web, "functions"), "junction");
  assert.throws(() => place({ read, web, env: ENV }), { check: "destination" });
  assert.equal(fs.existsSync(path.join(web, ".data")), false);
  assert.deepEqual(fs.readdirSync(elsewhere), []);
});

test("the command exits 1 and names the check, and 2 on a wrong command line", (t) => {
  const { read } = setUp(t, {
    statement: statementFor({
      default_branch: { name: "release", commit: COMMIT, event: "push" }
    })
  });
  const failed = spawnSync(
    process.execPath,
    [SCRIPT, "place", "--read", read],
    { env: { ...process.env, ...ENV }, encoding: "utf8" }
  );
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /failed the branch check/);
  assert.equal(
    spawnSync(process.execPath, [SCRIPT, "place"], { encoding: "utf8" }).status,
    2
  );
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build, loadData, placedData } from "../build/build.mjs";
import { writeData } from "../build/export.mjs";
import { EVIDENCE_CALL } from "../build/governance-validate.mjs";

// build.mjs --read builds from the data a signed read left in web/.data and never from the
// fixtures. These tests pin that, and that --export, --fixtures and no flag take the same data
// as before.

const WEB = fileURLToPath(new URL("..", import.meta.url));
const run = { runId: "1", testsRun: 5, testsPassed: 5, coverage: 90 };
const reads = (from) => ({ from, [EVIDENCE_CALL]: { runs: [{ ...run }] } });

function setUp(t, { fixture = false, saved = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "build-main-data-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const paths = {
    data: path.join(dir, "data"),
    fixtures: path.join(dir, "fixtures"),
    snapshot: path.join(dir, "snapshot.json")
  };
  if (saved)
    writeData(
      reads("saved"),
      { builtAt: "2026-12-27T00:00:00.000Z", fixture },
      paths.data
    );
  writeData(
    reads("sample"),
    { builtAt: "2026-01-01T00:00:00.000Z" },
    paths.fixtures
  );
  return paths;
}

const load = (args, paths) => loadData(new Set(args), [], new Map(), paths);

/** Stands in for the public validation files, so no test reaches the network. */
function offline(t) {
  const calls = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    throw new Error("offline");
  };
  t.after(() => {
    globalThis.fetch = real;
  });
  return calls;
}

test("--read takes the placed data and applies the validation figures as --export does", async (t) => {
  const paths = setUp(t);
  offline(t);
  t.mock.method(console, "warn", () => {});
  const data = await load(["--read"], paths);
  assert.equal(data.reads.from, "saved");
  assert.equal(data.manifest.fixture, false);
  // applyToReads drops the unbacked figures and then asks for the validation file.
  assert.deepEqual(data.reads[EVIDENCE_CALL].runs, [{ runId: "1" }]);
  assert.equal(fs.existsSync(paths.snapshot), false);
});

test("--read fails when the data folder is missing", async (t) => {
  const paths = setUp(t, { saved: false });
  await assert.rejects(load(["--read"], paths), /found no data/);
  assert.equal(fs.existsSync(paths.snapshot), false);
});

test("--read fails on a manifest that says fixture, or does not say", async (t) => {
  for (const fixture of [true, undefined]) {
    const paths = setUp(t, { saved: false });
    writeData(
      reads("saved"),
      fixture === undefined ? {} : { fixture },
      paths.data
    );
    await assert.rejects(load(["--read"], paths), /says fixture/);
  }
});

test("--read is refused with --export or --fixtures", async (t) => {
  const paths = setUp(t);
  for (const other of ["--export", "--fixtures"]) {
    assert.throws(
      () => placedData(new Set(["--read", other]), paths.data),
      /cannot be used with/
    );
    await assert.rejects(
      build(new Set(["--read", other])),
      /cannot be used with/
    );
    const command = spawnSync(
      process.execPath,
      ["build/build.mjs", "--read", other],
      { cwd: WEB, encoding: "utf8" }
    );
    assert.equal(command.status, 1);
    assert.match(command.stderr, /cannot be used with/);
  }
});

test("no flag still takes saved data, else the fixtures, with the unbacked figures stripped", async (t) => {
  const calls = offline(t);
  t.mock.method(console, "log", () => {});
  const paths = setUp(t);
  const saved = await load([], paths);
  assert.equal(saved.reads.from, "saved");
  assert.deepEqual(saved.reads[EVIDENCE_CALL].runs, [{ runId: "1" }]);
  assert.equal(fs.existsSync(paths.snapshot), false);

  const bare = setUp(t, { saved: false });
  const sample = await load([], bare);
  assert.equal(sample.reads.from, "sample");
  assert.equal(sample.manifest.fixture, true);
  assert.equal(fs.existsSync(bare.snapshot), true);
  assert.deepEqual(calls, []);
});

test("--fixtures still ignores saved data and writes the sample snapshot", async (t) => {
  const calls = offline(t);
  t.mock.method(console, "log", () => {});
  const paths = setUp(t);
  const data = await load(["--fixtures"], paths);
  assert.equal(data.reads.from, "sample");
  assert.equal(data.manifest.fixture, true);
  assert.equal(fs.existsSync(paths.snapshot), true);
  assert.deepEqual(calls, []);
});

test("--export still reads Salesforce, whatever is saved", async (t) => {
  const paths = setUp(t);
  const org = process.env.SF_TARGET_ORG;
  delete process.env.SF_TARGET_ORG;
  t.after(() => {
    if (org !== undefined) process.env.SF_TARGET_ORG = org;
  });
  await assert.rejects(load(["--export"], paths), /Set SF_TARGET_ORG/);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { builtinModules } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  allowedCalls,
  checkMainRequest,
  runMain,
  unshownRoles
} from "../build/read-main.mjs";

// GlassOps runs read-main.mjs under a read PERMIT for the production build. These tests pin that
// it runs only allowlisted calls and queries, writes no unverified item to the file or the log,
// leaves no results file when anything fails, and needs no installed package.

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO = path.resolve(WEB, "..");
const CALLS = allowedCalls();
const QUERY =
  "query A { uiapi { query { Skill__c { edges { node { Id } } } } } }";
const SECRET = "UNVERIFIED-SECRET";

function item(id, verified, text) {
  return {
    id,
    type: "skill",
    text,
    tags: ["one"],
    priority: 1,
    verified,
    visibility: "public"
  };
}

function snapshot(items) {
  return {
    version: 1,
    generatedAt: "2026-12-01T00:00:00.000Z",
    owner: { name: "A Person", currentEmployer: "Acme" },
    roles: [{ id: "r1", employer: "Acme", title: "Architect", current: true }],
    items
  };
}

const GOOD = () =>
  snapshot([
    item("a1", true, "Verified text"),
    item("a2", false, `${SECRET} text`)
  ]);

function fakeApi({
  docs = [{ key: "sas" }],
  fail = [],
  notServed = [],
  snap = GOOD(),
  header = { headline: "Architect at Acme" }
} = {}) {
  return {
    async exportCall(connection, call, params) {
      if (fail.includes(call))
        throw new Error(`Export of ${call} failed (HTTP 500)`);
      if (notServed.includes(call))
        throw new Error("NOT_ALLOWED: Unknown call.");
      if (call === "SourceController.getDocs") return docs;
      if (call === "ResumeSnapshotService.getSnapshot") return snap;
      if (call === "ResumeController.getHeader") return header;
      return { call, params };
    },
    async graphqlCall() {
      return {
        data: {
          uiapi: {
            query: {
              Skill__c: {
                edges: [{ node: { Id: "keep" } }, { node: { Id: "drop" } }]
              }
            }
          }
        },
        errors: []
      };
    },
    async unverifiedIds() {
      return new Set(["drop"]);
    }
  };
}

function setup(t, request) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "read-main-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const requestFile = path.join(dir, "request.json");
  fs.writeFileSync(
    requestFile,
    typeof request === "string" ? request : JSON.stringify(request)
  );
  const results = path.join(dir, "op.site-export.out", "results.json");
  const lines = [];
  const log = {
    log: (line) => lines.push(line),
    error: (line) => lines.push(line)
  };
  const run = (api, orgId = "00D000000000001") =>
    runMain([requestFile, results], {
      signIn: () => ({ orgId }),
      api,
      calls: CALLS,
      log
    });
  return { dir, requestFile, results, lines, run, log };
}

const REQUEST = {
  version: 1,
  expandDocs: true,
  reads: [
    { call: "ResumeController.getHeader" },
    { call: "SourceController.getDocs" },
    { call: "graphql", query: QUERY }
  ]
};

test("every read and document is in the results, and no unverified item or row is", async (t) => {
  const { results, lines, run } = setup(t, REQUEST);
  assert.equal(await run(fakeApi()), 0);
  const text = fs.readFileSync(results, "utf8");
  const output = JSON.parse(text);
  assert.deepEqual(Object.keys(output), [
    "version",
    "orgId",
    "readAt",
    "results",
    "snapshot"
  ]);
  assert.equal(output.orgId, "00D000000000001");
  assert.ok(!Number.isNaN(Date.parse(output.readAt)));
  const keys = Object.keys(output.results);
  assert.equal(keys.length, 4);
  for (const key of [
    "ResumeController.getHeader",
    "SourceController.getDocs",
    'SourceController.getDoc|{"docKey":"sas"}'
  ]) {
    assert.ok(keys.includes(key), key);
  }
  const graphql =
    output.results[keys.find((key) => key.startsWith("graphql|"))];
  assert.deepEqual(graphql.data.uiapi.query.Skill__c.edges, [
    { node: { Id: "keep" } }
  ]);
  assert.deepEqual(
    output.snapshot.items.map((entry) => entry.id),
    ["a1"]
  );
  assert.ok(!text.includes(SECRET));
  assert.ok(!lines.join("\n").includes(SECRET));
  assert.ok(!lines.join("\n").includes("Verified text"));
  assert.match(
    lines[0],
    /4 read, 1 of them documents\. Resume snapshot: 1 items kept, 1 dropped, 0 roles dropped\./
  );
});

test("a role with only unverified bullets is dropped, and the current role stays", async (t) => {
  const hidden = {
    id: "HIDDEN-ROLE-ID",
    employer: "HIDDEN-EMPLOYER",
    title: "HIDDEN-TITLE",
    start: "2019-01-01",
    end: "2020-01-01",
    current: false
  };
  const snap = snapshot([
    item("a1", true, "Verified text"),
    {
      ...item("a2", false, `${SECRET} text`),
      type: "bullet",
      roleId: hidden.id
    }
  ]);
  snap.roles.push(hidden);
  const { results, lines, run } = setup(t, REQUEST);
  assert.equal(await run(fakeApi({ snap })), 0);
  const text = fs.readFileSync(results, "utf8");
  const said = lines.join("\n");
  for (const value of [SECRET, hidden.id, hidden.employer, hidden.title]) {
    assert.ok(!text.includes(value), value);
    assert.ok(!said.includes(value), value);
  }
  // The current role has no kept bullet and stays.
  assert.deepEqual(
    JSON.parse(text).snapshot.roles.map((role) => role.id),
    ["r1"]
  );
  assert.match(said, /1 items kept, 1 dropped, 1 roles dropped\./);
});

test("a failed, unserved or unreadable read leaves no results file, not even an old one", async (t) => {
  const failures = [
    fakeApi({ fail: ["ResumeController.getHeader"] }),
    fakeApi({ fail: ["SourceController.getDoc"] }),
    fakeApi({ notServed: ["ResumeController.getHeader"] }),
    fakeApi({ fail: ["ResumeSnapshotService.getSnapshot"] }),
    fakeApi({ docs: [{ key: "../x" }] }),
    fakeApi({ snap: snapshot([item("a2", false, `${SECRET} text`)]) })
  ];
  for (const api of failures) {
    const { results, lines, run } = setup(t, REQUEST);
    fs.mkdirSync(path.dirname(results), { recursive: true });
    fs.writeFileSync(results, "old");
    assert.equal(await run(api), 1, lines.join("\n"));
    assert.equal(fs.existsSync(results), false);
    assert.ok(!lines.join("\n").includes(SECRET));
  }
});

test("a role is shown when its title and employer occur in some string value", () => {
  const role = { title: 'The "Lead" Architect', employer: "Acme" };
  const results = {
    a: { list: [{ text: 'Was The "Lead" Architect for years' }] },
    b: ["At Acme"]
  };
  assert.deepEqual(unshownRoles([role], results), []);
  assert.deepEqual(unshownRoles([{ ...role, employer: null }], results), []);
  const elsewhere = { ...role, employer: "Other Employer" };
  assert.deepEqual(unshownRoles([role, elsewhere], results), [elsewhere]);
  // A key is not something a page shows.
  assert.deepEqual(unshownRoles([role], { [role.title]: "Acme" }), [role]);
});

test("a kept role the public reads do not show fails the run and is not named", async (t) => {
  const snap = snapshot([item("a1", true, "Verified text")]);
  snap.roles.push({
    id: "QUIET-ROLE-ID",
    employer: "QUIET-EMPLOYER",
    title: "Architect",
    current: true
  });
  const { results, lines, run } = setup(t, REQUEST);
  assert.equal(await run(fakeApi({ snap })), 1);
  assert.equal(fs.existsSync(results), false);
  assert.deepEqual(lines, [
    "1 resume snapshot roles are not shown by the public reads."
  ]);
  for (const value of ["QUIET", "Architect", "Acme"]) {
    assert.ok(!lines[0].includes(value), value);
  }
});

test("a snapshot that breaks its contract says nothing about its items", async (t) => {
  const broken = snapshot([
    item(SECRET, false, `${SECRET} one`),
    item(SECRET, false, `${SECRET} two`)
  ]);
  const { results, lines, run } = setup(t, REQUEST);
  assert.equal(await run(fakeApi({ snap: broken })), 1);
  assert.deepEqual(lines, ["The resume snapshot does not match its contract."]);
  assert.equal(fs.existsSync(results), false);
});

test("an unknown org Id fails the run", async (t) => {
  const { results, run } = setup(t, REQUEST);
  assert.equal(await run(fakeApi(), ""), 1);
  assert.equal(fs.existsSync(results), false);
});

test("a request with a call off the allowlist, a mutation or a left out list is refused before sign in", async (t) => {
  const bad = [
    { version: 1, expandDocs: false, reads: [{ call: "Other.call" }] },
    {
      version: 1,
      expandDocs: false,
      reads: [{ call: "ResumeSnapshotService.getSnapshot" }]
    },
    {
      version: 1,
      expandDocs: false,
      reads: [{ call: "ContactFormController.submitContact" }]
    },
    {
      version: 1,
      expandDocs: false,
      reads: [{ call: "graphql", query: "mutation M { uiapi { x } }" }]
    },
    { version: 1, expandDocs: false, reads: [], leftOut: [] },
    { version: 2, expandDocs: false, reads: [] },
    "not json"
  ];
  for (const request of bad) {
    const { requestFile, results, log } = setup(t, request);
    const signIn = () => assert.fail("signed in for a refused request");
    assert.equal(
      await runMain([requestFile, results], { signIn, calls: CALLS, log }),
      2,
      JSON.stringify(request)
    );
    assert.equal(fs.existsSync(results), false);
  }
});

test("a key main fixtures do not hold is still read", () => {
  const { problems } = checkMainRequest(
    {
      version: 1,
      expandDocs: false,
      reads: [
        { call: "ResumeController.getResume", params: { persona: "Someone" } }
      ]
    },
    CALLS
  );
  assert.deepEqual(problems, []);
});

test("the results path rule of the preview read holds here", async (t) => {
  const { dir, requestFile, log } = setup(t, REQUEST);
  for (const results of [
    path.join(dir, "results.json"),
    path.join(dir, "op.site-export.out", "other.json"),
    undefined
  ]) {
    assert.equal(
      await runMain([requestFile, results], { calls: CALLS, log }),
      2
    );
  }
});

/** Every file the command imports, and every specifier that is neither a file nor built in. */
function importChain(entry) {
  const files = new Set();
  const packages = [];
  const queue = [entry];
  // A static import or a re-export, then require and a dynamic import with a literal name.
  const specifiers =
    /^(?:import\s*|(?:import|export)\b[^'";=()]*?\bfrom\s*)['"]([^'"]+)['"]|\b(?:require|import)\(\s*['"]([^'"]+)['"]/gm;
  while (queue.length) {
    const file = queue.pop();
    if (files.has(file)) continue;
    files.add(file);
    for (const match of fs.readFileSync(file, "utf8").matchAll(specifiers)) {
      const specifier = match[1] || match[2];
      if (specifier.startsWith("."))
        queue.push(path.resolve(path.dirname(file), specifier));
      else if (
        !specifier.startsWith("node:") &&
        !builtinModules.includes(specifier)
      )
        packages.push(`${file}: ${specifier}`);
    }
  }
  return { files: [...files], packages };
}

test("the read needs no installed package", (t) => {
  const { files, packages } = importChain(
    path.join(WEB, "build/read-main.mjs")
  );
  assert.deepEqual(packages, []);
  // And it loads from a copy of those files alone, with no node_modules anywhere above them.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "read-main-chain-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const file of [
    ...files,
    path.join(REPO, "package.json"),
    path.join(WEB, "package.json")
  ]) {
    const target = path.join(dir, path.relative(REPO, file));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(file, target);
  }
  const entry = pathToFileURL(path.join(dir, "web/build/read-main.mjs")).href;
  execFileSync(process.execPath, [
    "--input-type=module",
    "-e",
    `await import(${JSON.stringify(entry)})`
  ]);
});

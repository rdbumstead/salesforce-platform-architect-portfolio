import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  MAX_PLAN_BYTES,
  planMainRequest,
  writeMainRequest
} from "../build/main-read-plan.mjs";

// The production build writes its read request with no login. These tests pin that it holds
// every read the routes plan, matches the contract's shape, and writes nothing when the plan
// has a problem or the file would be larger than the read takes.

const DOC = "\0site:apex:SourceController.getDoc";
const ROUTES = [{ key: "home" }, { key: "docs" }];
const REACHABLE = new Map([
  ["home", new Set()],
  ["docs", new Set([DOC])]
]);
const QUIET = { log() {}, error() {} };

const fakePlan = (byRoute) => (route) =>
  byRoute[route.key] || { reads: [], problems: [] };

const PLAN = fakePlan({
  home: {
    reads: [
      { call: "ZController.getB", params: {} },
      { call: "NewController.getNew", params: {} }
    ],
    problems: []
  },
  docs: {
    reads: [
      { call: "ZController.getB", params: {} },
      {
        call: "graphql",
        query:
          "query A { uiapi { query { Skill__c { edges { node { Id } } } } } }"
      }
    ],
    problems: []
  }
});

function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "main-read-plan-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("every planned read is sent once, with no left out list", () => {
  const { text, request, problems } = planMainRequest(ROUTES, REACHABLE, PLAN);
  assert.deepEqual(problems, []);
  assert.deepEqual(Object.keys(request), ["version", "expandDocs", "reads"]);
  assert.equal(request.expandDocs, true);
  assert.deepEqual(request.reads.map((read) => read.call).sort(), [
    "NewController.getNew",
    "ZController.getB",
    "graphql"
  ]);
  assert.equal(text, `${JSON.stringify(request)}\n`);
});

test("the request is written when the plan holds", (t) => {
  const out = path.join(folder(t), "sub", "request.json");
  assert.equal(
    writeMainRequest(out, ROUTES, REACHABLE, { plan: PLAN, log: QUIET }),
    0
  );
  assert.equal(JSON.parse(fs.readFileSync(out, "utf8")).reads.length, 3);
});

test("a plan problem, a forbidden call or a file too large writes nothing", (t) => {
  const out = path.join(folder(t), "request.json");
  const bad = [
    {
      plan: fakePlan({
        home: { reads: [], problems: ["home: no View source key was found"] }
      })
    },
    {
      plan: fakePlan({
        home: {
          reads: [{ call: "ResumeSnapshotService.getSnapshot", params: {} }],
          problems: []
        }
      })
    },
    { plan: PLAN, maxBytes: 10 }
  ];
  for (const options of bad) {
    assert.equal(
      writeMainRequest(out, ROUTES, REACHABLE, { ...options, log: QUIET }),
      1
    );
    assert.equal(fs.existsSync(out), false);
  }
  assert.equal(MAX_PLAN_BYTES, 262144);
});

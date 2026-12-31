import { test } from "node:test";
import assert from "node:assert/strict";
import { exportCall } from "../build/export.mjs";

// The export serves many reads in one request, stops early to stay inside its limits, and an
// older org does not know the list at all. These tests pin that no read is lost or mixed up in
// any of those cases, and that one failed read fails only its own caller.

const HOST = "https://org.example.com";

/** An org behind fetch. It answers lists `most` at a time, or not at all when it is older. */
function fakeOrg(
  t,
  { most = Infinity, lists = true, answer, status = 200 } = {}
) {
  const asked = [];
  const reply =
    answer || (({ call, params }) => ({ call, result: { call, params } }));
  t.mock.method(globalThis, "fetch", async (address) => {
    const url = new URL(address);
    const send = (code, body) => ({
      status: code,
      text: async () => JSON.stringify(body)
    });
    if (url.pathname.endsWith("/limits")) return send(200, {});
    if (status !== 200) return send(status, [{ errorCode: "ANY" }]);
    const list = url.searchParams.get("calls");
    const call = url.searchParams.get("call");
    if (list) asked.push({ list: JSON.parse(list), length: address.length });
    else asked.push({ call });
    if (list && lists)
      return send(200, { results: JSON.parse(list).slice(0, most).map(reply) });
    if (!call) return send(200, { calls: { "A.one": [] } });
    const params = url.searchParams.get("params");
    const body = reply({ call, ...(params && { params: JSON.parse(params) }) });
    return send(body.error ? 400 : 200, body);
  });
  return { asked, connection: { instanceUrl: HOST, token: "t" } };
}

const docs = (count) =>
  Array.from({ length: count }, (_, index) => ({ docKey: `doc-${index}` }));
const readDocs = (connection, all) =>
  Promise.all(all.map((params) => exportCall(connection, "A.doc", params)));

test("reads started together share one request, and each gets its own result", async (t) => {
  const { asked, connection } = fakeOrg(t);
  const all = docs(20);
  const results = await readDocs(connection, all);
  assert.deepEqual(
    results,
    all.map((params) => ({ call: "A.doc", params }))
  );
  assert.equal(asked.length, 1);
  // The probe of the token counts too, because the org counts it.
  assert.equal(connection.requests, 2);
});

test("a read on its own still uses the single form", async (t) => {
  const { asked, connection } = fakeOrg(t);
  assert.deepEqual(await exportCall(connection, "A.one"), { call: "A.one" });
  assert.deepEqual(asked, [{ call: "A.one" }]);
});

test("the reads an early stop leaves out are asked for again", async (t) => {
  const { asked, connection } = fakeOrg(t, { most: 3 });
  const all = docs(8);
  const results = await readDocs(connection, all);
  assert.deepEqual(
    results.map((result) => result.params),
    all
  );
  assert.deepEqual(
    asked.map(({ list }) => list.length),
    [8, 5, 2]
  );
});

test("a long list is split so the address stays short", async (t) => {
  const { asked, connection } = fakeOrg(t);
  const all = docs(200);
  const results = await readDocs(connection, all);
  assert.deepEqual(
    results.map((result) => result.params),
    all
  );
  assert.ok(asked.length > 1);
  asked.forEach(({ length }) => assert.ok(length < 6200, String(length)));
});

test("an org without the list is read one call at a time, and is asked for a list once", async (t) => {
  const { asked, connection } = fakeOrg(t, { lists: false });
  const all = docs(6);
  for (let round = 0; round < 2; round += 1) {
    const results = await readDocs(connection, all);
    assert.deepEqual(
      results.map((result) => result.params),
      all
    );
  }
  assert.equal(asked.filter(({ list }) => list).length, 1);
  assert.equal(asked.filter(({ call }) => call).length, 12);
});

test("one failed read fails its own caller with its own reason", async (t) => {
  const { connection } = fakeOrg(t, {
    answer: ({ call }) =>
      call === "A.bad"
        ? { call, error: "NOT_ALLOWED", message: "Unknown call." }
        : { call, result: null }
  });
  const [good, bad] = await Promise.allSettled([
    exportCall(connection, "A.one"),
    exportCall(connection, "A.bad")
  ]);
  assert.deepEqual(good, { status: "fulfilled", value: null });
  assert.match(
    bad.reason.message,
    /^Export of A\.bad \{\} failed \(NOT_ALLOWED: Unknown call\.\)$/
  );
});

test("a refused or broken list fails every read in it", async (t) => {
  const cases = [
    [{ status: 401 }, /failed \(HTTP 401\)$/],
    [{ most: 0 }, /failed \(HTTP 200\)$/],
    // An answer under another call's name is never taken as this read's.
    [{ answer: () => ({ call: "A.other", result: 1 }) }, /failed \(HTTP 200\)$/]
  ];
  for (const [options, reason] of cases) {
    const { connection } = fakeOrg(t, options);
    // A token the probe refuses would send the reads through the CLI instead.
    connection.viaCli = false;
    const settled = await Promise.allSettled([
      exportCall(connection, "A.one"),
      exportCall(connection, "A.two")
    ]);
    settled.forEach((each) => assert.match(each.reason.message, reason));
    t.mock.restoreAll();
  }
});

test("a lost connection fails every read and keeps its code", async (t) => {
  t.mock.method(globalThis, "fetch", async () => {
    throw Object.assign(new Error("fetch failed"), {
      cause: { code: "ECONNRESET" }
    });
  });
  const connection = { instanceUrl: HOST, token: "t", viaCli: false };
  const settled = await Promise.allSettled([
    exportCall(connection, "A.one"),
    exportCall(connection, "A.two")
  ]);
  settled.forEach((each) => assert.equal(each.reason.cause.code, "ECONNRESET"));
});

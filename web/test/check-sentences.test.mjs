import test from "node:test";
import assert from "node:assert/strict";
import {
  findRunTogether,
  skipReason,
  formatReport,
  collectBlocks
} from "../build/check-sentences.mjs";

test("a full stop straight into a capital is a hit", () => {
  const hits = findRunTogether("I kept the first option.Its cost was low.");
  assert.equal(hits.length, 1);
  assert.match(hits[0].snippet, /option\.Its/);
});

test("a stop with a space after it is not a hit", () => {
  assert.deepEqual(
    findRunTogether("I kept the first option. Its cost was low."),
    []
  );
});

test("each sentence end character is a hit", () => {
  for (const stop of [".", "!", "?", ":"]) {
    assert.equal(
      findRunTogether(`It works${stop}Then it ships`).length,
      1,
      stop
    );
  }
});

test("a digit, a closing bracket and a percent sign before the stop are hits", () => {
  assert.equal(findRunTogether("since 2021.Based on my work").length, 1);
  assert.equal(
    findRunTogether("the second one (the cheaper).Next step").length,
    1
  );
  assert.equal(findRunTogether("a 40%.Next step").length, 1);
});

test("a capital before the stop is not a hit", () => {
  assert.deepEqual(findRunTogether("It ran on SFDX.Then it stopped"), []);
});

test("a capital with no lowercase letter after it is not a hit", () => {
  assert.deepEqual(findRunTogether("done.NEXT"), []);
  assert.deepEqual(findRunTogether("done.N"), []);
});

test("a lowercase letter after the stop is not a hit", () => {
  assert.deepEqual(findRunTogether("see node.js and index.html"), []);
});

test("line breaks and tabs count as spaces", () => {
  assert.deepEqual(findRunTogether("done.\n  Next"), []);
});

test("skip rule: a URL is left alone", () => {
  assert.equal(skipReason("see https://x.test/a.Bc ok", 19), "address");
  assert.deepEqual(findRunTogether("see https://x.test/a.Bcd ok"), []);
});

test("skip rule: an email address is left alone", () => {
  assert.deepEqual(findRunTogether("write to me@site.Test now"), []);
});

test("skip rule: a www name is left alone", () => {
  assert.deepEqual(findRunTogether("go to www.Example now"), []);
});

test("skip rule: a dotted identifier with a capital is left alone", () => {
  assert.equal(skipReason("read Account.Name now", 11), "identifier");
  assert.deepEqual(
    findRunTogether("read Contact.Name and sObject.Field now"),
    []
  );
  assert.deepEqual(findRunTogether("read (Account).Name now"), []);
});

test("skip rule: a file name is left alone", () => {
  assert.equal(skipReason("open notes.Md now", 9), "file name");
  assert.deepEqual(findRunTogether("open notes.Md and config.Json now"), []);
});

test("a real run together next to an identifier is still a hit", () => {
  const hits = findRunTogether("I read Account.Name then stopped.Next I tried");
  assert.equal(hits.length, 1);
  assert.match(hits[0].snippet, /stopped\.Next/);
});

test("the snippet carries context from both sides", () => {
  const hits = findRunTogether("a".repeat(100) + "b.Cd" + "e".repeat(100));
  assert.equal(hits[0].snippet.length, 80);
});

test("the report names the route, width, block and text, or says nothing was found", () => {
  assert.equal(formatReport([]), "No run together sentences found.");
  assert.equal(
    formatReport([
      { route: "/api-lab", width: 390, block: "li.option", snippet: "a.Bc" }
    ]),
    '/api-lab  390px  li.option  "a.Bc"'
  );
});

test("the page collector is a plain function so Playwright can serialise it", () => {
  assert.equal(typeof collectBlocks, "function");
  assert.doesNotMatch(collectBlocks.toString(), /\bimport\b|\brequire\(/);
});

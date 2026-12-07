import test from "node:test";
import assert from "node:assert/strict";
import {
  compareInventories,
  formatComparison,
  linkKey,
  normalise,
  numbersIn,
  recordOf,
  steady
} from "../build/text-inventory.mjs";

test("figures keep their commas, decimals and percent, and drop a trailing stop", () => {
  assert.deepEqual(
    numbersIn("1,771 Apex tests, 99% coverage, 5.2 yrs since 2017."),
    ["1,771", "99%", "5.2", "2017"]
  );
  assert.deepEqual(numbersIn("no figures here"), []);
});

test("whitespace from the markup does not count", () => {
  assert.equal(
    normalise("  Governed\n   deploys \t 33 "),
    "Governed deploys 33"
  );
});

test("the build time is not content", () => {
  assert.equal(
    steady("built Dec 6, 2026, 2:47 AM EST 100 Production deploys recorded"),
    "[time] 100 Production deploys recorded"
  );
  assert.equal(steady("read at 2026-12-06T14:00:00Z"), "read at [time]");
  assert.equal(steady("Analytics events (5)"), "Analytics events (n)");
});

test("this site's origin comes off a link and other origins stay", () => {
  assert.equal(
    linkKey("http://127.0.0.1:5000/docs?doc=sas", "http://127.0.0.1:5000"),
    "/docs?doc=sas"
  );
  assert.equal(linkKey("http://127.0.0.1:5000", "http://127.0.0.1:5000"), "/");
  assert.equal(
    linkKey("https://github.com/x", "http://127.0.0.1:5000"),
    "https://github.com/x"
  );
  assert.equal(linkKey("javascript:void(0)", ""), "");
});

test("a route's record is the sorted union of its reads", () => {
  const record = recordOf(
    [
      {
        units: ["Deploys  33", "Drills 3"],
        links: ["http://h/governance"],
        labels: []
      },
      {
        units: ["Drills 3", "Folded text 12"],
        links: ["https://github.com/a"],
        labels: ["Chart of 5 steps"]
      }
    ],
    "http://h"
  );
  assert.deepEqual(record.units, ["Deploys 33", "Drills 3", "Folded text 12"]);
  assert.deepEqual(record.numbers, ["12", "3", "33", "5"]);
  assert.deepEqual(record.links, ["/governance", "https://github.com/a"]);
  assert.deepEqual(record.labels, ["Chart of 5 steps"]);
});

const inventory = (routes) => ({ widths: [390], routes });
const route = (units, numbers = [], links = [], labels = []) => ({
  units,
  numbers,
  links,
  labels
});

test("a reworded passage is listed for review and does not fail", () => {
  const result = compareInventories(
    inventory({ "/": route(["I ran discovery for 10 staff"], ["10"]) }),
    inventory({ "/": route(["Discovery for 10 staff"], ["10"]) })
  );
  assert.equal(result.strict, 0);
  assert.equal(result.review, 1);
  assert.deepEqual(result.routes[0].unitsGone, [
    "I ran discovery for 10 staff"
  ]);
  assert.deepEqual(result.routes[0].unitsNew, ["Discovery for 10 staff"]);
});

test("a lost figure, link, label or route fails", () => {
  const result = compareInventories(
    inventory({
      "/": route(["a"], ["17"], ["/docs"], ["Data model"]),
      "/skills": route(["b"])
    }),
    inventory({ "/": route(["a"], [], [], []) })
  );
  assert.equal(result.strict, 4);
  const text = formatComparison(result);
  assert.match(text, /LOST number 17/);
  assert.match(text, /LOST link \/docs/);
  assert.match(text, /LOST label "Data model"/);
  assert.match(text, /\/skills: ROUTE GONE/);
});

test("identical inventories report nothing to do", () => {
  const same = inventory({ "/": route(["a"], ["1"], ["/x"], ["y"]) });
  const result = compareInventories(same, same);
  assert.equal(result.strict, 0);
  assert.equal(result.review, 0);
  assert.match(formatComparison(result), /1 routes compared\. 0 lost/);
});

test("a new route is named and does not fail", () => {
  const result = compareInventories(
    inventory({ "/": route(["a"]) }),
    inventory({ "/": route(["a"]), "/work": route(["b"]) })
  );
  assert.equal(result.strict, 0);
  assert.deepEqual(result.newRoutes, ["/work"]);
});

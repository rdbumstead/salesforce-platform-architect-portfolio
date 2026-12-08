// Tests for scripts/cert-expiry.js. Run: node --test scripts/cert-expiry.test.js
const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const { spawnSync } = require("child_process");
const {
  DEFAULT_WARN_DAYS,
  parseDay,
  daysLeft,
  check
} = require("./cert-expiry.js");

const SCRIPT = path.join(__dirname, "cert-expiry.js");

function run(env) {
  return spawnSync(process.execPath, [SCRIPT], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, ...env }
  });
}

test("parseDay reads a real day and refuses anything else", () => {
  assert.strictEqual(
    parseDay("2028-01-05").toISOString(),
    "2028-01-05T00:00:00.000Z"
  );
  assert.strictEqual(parseDay("2028-02-30"), null);
  assert.strictEqual(parseDay("2028-1-5"), null);
  assert.strictEqual(parseDay("January 5, 2028"), null);
  assert.strictEqual(parseDay(""), null);
  assert.strictEqual(parseDay(undefined), null);
});

test("daysLeft counts whole days, 0 on the last day and negative after it", () => {
  assert.strictEqual(
    daysLeft(parseDay("2028-01-05"), parseDay("2028-01-04")),
    1
  );
  assert.strictEqual(
    daysLeft(parseDay("2028-01-05"), parseDay("2028-01-05")),
    0
  );
  assert.strictEqual(
    daysLeft(parseDay("2028-01-05"), parseDay("2028-01-06")),
    -1
  );
  assert.strictEqual(
    daysLeft(parseDay("2028-01-05"), parseDay("2026-12-07")),
    394
  );
});

test("it passes while more than the window is left", () => {
  const verdict = check({ expires: "2028-01-05", today: "2026-12-07" });
  assert.strictEqual(verdict.code, 0);
  assert.match(verdict.message, /valid until 2028-01-05, 394 days from now/);
  assert.match(verdict.message, new RegExp(`${DEFAULT_WARN_DAYS} days ahead`));
});

test("it passes one day outside the window and fails on its first day", () => {
  assert.strictEqual(
    check({ expires: "2028-01-05", today: "2027-11-05" }).code,
    0
  );
  const first = check({ expires: "2028-01-05", today: "2027-11-06" });
  assert.strictEqual(first.code, 1);
  assert.match(first.message, /expires on 2028-01-05, in 60 days/);
});

test("it fails on the last day and after it", () => {
  assert.strictEqual(
    check({ expires: "2028-01-05", today: "2028-01-05" }).code,
    1
  );
  const late = check({ expires: "2028-01-05", today: "2028-01-08" });
  assert.strictEqual(late.code, 1);
  assert.match(late.message, /expired on 2028-01-05, 3 days ago/);
});

test("the window can be set, and a bad window is an error, not a pass", () => {
  assert.strictEqual(
    check({ expires: "2028-01-05", warnDays: "90", today: "2027-10-07" }).code,
    1
  );
  assert.strictEqual(
    check({ expires: "2028-01-05", warnDays: "90", today: "2027-10-06" }).code,
    0
  );
  assert.strictEqual(
    check({ expires: "2028-01-05", warnDays: "soon", today: "2026-12-07" })
      .code,
    2
  );
  assert.strictEqual(
    check({ expires: "2028-01-05", warnDays: "0", today: "2026-12-07" }).code,
    2
  );
});

test("a missing or unreadable date is an error, not a pass", () => {
  assert.strictEqual(
    check({ expires: undefined, today: "2026-12-07" }).code,
    2
  );
  assert.strictEqual(
    check({ expires: "2028-13-01", today: "2026-12-07" }).code,
    2
  );
  assert.strictEqual(
    check({ expires: "2028-01-05", today: "yesterday" }).code,
    2
  );
});

test("the command prints one line and exits with the verdict", () => {
  const ok = run({
    CI_CERT_EXPIRES: "2028-01-05",
    CI_CERT_TODAY: "2026-12-07"
  });
  assert.strictEqual(ok.status, 0);
  assert.match(ok.stdout, /^The CI certificate is valid until 2028-01-05/);

  const near = run({
    CI_CERT_EXPIRES: "2028-01-05",
    CI_CERT_TODAY: "2027-12-20",
    GITHUB_ACTIONS: "true"
  });
  assert.strictEqual(near.status, 1);
  assert.match(
    near.stdout,
    /^::error::The CI certificate expires on 2028-01-05, in 16 days/
  );

  const unset = run({});
  assert.strictEqual(unset.status, 2);
  assert.match(unset.stdout, /CI_CERT_EXPIRES must be a real day/);
});

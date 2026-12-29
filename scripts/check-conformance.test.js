/**
 * Tests for the conformance checks.
 *
 * These assert what each check promises, not what it currently finds. A test that asserted
 * today's findings would start failing the moment somebody fixed one, which trains people to
 * ignore it. So the findings themselves are only checked for shape, and the parsing that each
 * check depends on is tested directly.
 *
 *   node --test scripts/check-conformance.test.js
 */
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const specDefaults = require("./conformance/spec-defaults");
const permissionSets = require("./conformance/permission-set-promises");
const pagination = require("./conformance/pagination-semantics");
const adrCounts = require("./conformance/adr-counts");

const ROOT = path.resolve(__dirname, "..");
const CHECKS = [specDefaults, permissionSets, pagination, adrCounts];
const SEVERITIES = new Set(["security", "functional", "cosmetic"]);
const FINDING_KEYS = ["id", "what", "severity", "declared", "actual", "why"];

test("every check exports the shape the runner expects", () => {
  for (const check of CHECKS) {
    assert.ok(check.id, "a check needs an id");
    assert.ok(check.title, `${check.id} needs a title`);
    assert.strictEqual(typeof check.run, "function", `${check.id} needs run()`);
  }
});

test("every check returns findings and notes, and every finding is complete", () => {
  for (const check of CHECKS) {
    const result = check.run();
    assert.ok(
      Array.isArray(result.findings),
      `${check.id} findings must be an array`
    );
    assert.ok(
      Array.isArray(result.notes),
      `${check.id} notes must be an array`
    );

    for (const finding of result.findings) {
      for (const key of FINDING_KEYS) {
        assert.ok(
          finding[key],
          `${check.id} finding is missing ${key}: ${JSON.stringify(finding)}`
        );
      }
      assert.ok(
        SEVERITIES.has(finding.severity),
        `${check.id} finding has an unknown severity: ${finding.severity}`
      );
    }
  }
});

test("a check says something either way, so silence is never ambiguous", () => {
  for (const check of CHECKS) {
    const result = check.run();
    assert.ok(
      result.findings.length + result.notes.length > 0,
      `${check.id} returned nothing at all, so a reader cannot tell whether it ran`
    );
  }
});

test("the permission set scan counts root children and ignores nested tags", () => {
  const xml = `<?xml version="1.0" encoding="UTF-8" ?>
<PermissionSet xmlns="http://soap.sforce.com/2006/04/metadata">
    <label>Example</label>
    <objectPermissions>
        <allowRead>true</allowRead>
        <object>Thing__c</object>
    </objectPermissions>
    <hasActivationRequired>false</hasActivationRequired>
</PermissionSet>`;
  const children = permissionSets.rootChildren(xml);
  assert.deepStrictEqual(children, [
    "label",
    "objectPermissions",
    "hasActivationRequired"
  ]);
  const grants = children.filter((c) => !permissionSets.METADATA_ONLY.has(c));
  assert.deepStrictEqual(grants, ["objectPermissions"]);
});

test("the permission set scan reads a description split across lines by the formatter", () => {
  // Prettier breaks a long description onto its own line, which an ordinary tag regex misses.
  const xml = `<PermissionSet xmlns="http://soap.sforce.com/2006/04/metadata">
    <description
  >Grants nothing at all.</description>
    <label>Example</label>
</PermissionSet>`;
  assert.deepStrictEqual(permissionSets.rootChildren(xml), [
    "description",
    "label"
  ]);
});

test("a self closing tag counts once and does not unbalance the depth", () => {
  const xml = `<PermissionSet>
    <label>Example</label>
    <customPermissions />
    <classAccesses>
        <apexClass>Thing</apexClass>
    </classAccesses>
</PermissionSet>`;
  assert.deepStrictEqual(permissionSets.rootChildren(xml), [
    "label",
    "customPermissions",
    "classAccesses"
  ]);
});

test("the X-Has-More statement is read whole when the formatter splits it", () => {
  const split = `{
    header('X-Total-Count', String.valueOf(totalCount));
    header(
      'X-Has-More',
      String.valueOf(pageOffset + returnedCount < totalCount)
    );
  }`;
  const statement = pagination.headerStatement(split);
  assert.strictEqual(
    statement.expression,
    "header( 'X-Has-More', String.valueOf(pageOffset + returnedCount < totalCount) );"
  );
  assert.strictEqual(statement.lineOffset, 3);
  assert.strictEqual(pagination.classify(statement.expression), "remaining");
  assert.strictEqual(pagination.headerStatement("{ }"), null);
});

test("X-Has-More set from a full page is still recognised as the defect", () => {
  assert.strictEqual(
    pagination.classify(
      "header('X-Has-More', String.valueOf(returnedCount == pageLimit));"
    ),
    "fullness"
  );
  assert.strictEqual(
    pagination.classify("header('X-Has-More', 'true');"),
    "unknown"
  );
});

test("a grant inside a comment does not count as a grant", () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!-- <PermissionSet> as it was before -->
<PermissionSet>
    <label>Example</label>
    <!--
    <customPermissions>
        <name>Thing</name>
    </customPermissions>
    -->
    <hasActivationRequired>false</hasActivationRequired>
</PermissionSet>`;
  assert.deepStrictEqual(permissionSets.rootChildren(xml), [
    "label",
    "hasActivationRequired"
  ]);
});

test("stated counts are read as digits and as words", () => {
  assert.strictEqual(adrCounts.toNumber("23"), 23);
  assert.strictEqual(adrCounts.toNumber("Four"), 4);
  assert.strictEqual(adrCounts.toNumber("thirteen"), 13);
  assert.strictEqual(adrCounts.toNumber("several"), null);
});

test("every binding names files that exist, so a rename is caught here", () => {
  for (const binding of adrCounts.BINDINGS) {
    const full = path.join(ROOT, "docs/adr", binding.adr);
    assert.ok(
      fs.existsSync(full),
      `${binding.id} names a record that is gone: ${binding.adr}`
    );
    assert.strictEqual(
      typeof adrCounts.COUNTERS[binding.counter],
      "function",
      `${binding.id} names a counter that does not exist: ${binding.counter}`
    );
  }

  for (const binding of specDefaults.BINDINGS) {
    assert.ok(
      fs.existsSync(path.join(ROOT, binding.spec)),
      `${binding.id} spec is gone`
    );
    assert.ok(
      fs.existsSync(path.join(ROOT, binding.code)),
      `${binding.id} class is gone`
    );
  }
});

test("every counter reports a number and says what it counted", () => {
  for (const [name, counter] of Object.entries(adrCounts.COUNTERS)) {
    const result = counter();
    assert.strictEqual(
      typeof result.value,
      "number",
      `${name} must return a number`
    );
    assert.ok(result.value >= 0, `${name} returned a negative count`);
    assert.ok(result.counted, `${name} must say what it counted`);
    assert.ok(Array.isArray(result.evidence), `${name} must list its evidence`);
    assert.strictEqual(
      result.evidence.length,
      result.value,
      `${name} counted ${result.value} but listed ${result.evidence.length} items`
    );
  }
});

test("an Apex constant is read by name and a missing one reports absent", () => {
  const found = specDefaults.apexConstant(
    "packages/integration-api/main/default/classes/ApiRequestContext.cls",
    "SUPPORTED_VERSION"
  );
  assert.ok(found, "SUPPORTED_VERSION should be readable");
  assert.strictEqual(found.type, "String");
  assert.ok(found.line > 0, "a finding needs a line a reader can open");

  const missing = specDefaults.apexConstant(
    "packages/integration-api/main/default/classes/ApiRequestContext.cls",
    "NO_SUCH_CONSTANT_EXISTS"
  );
  assert.strictEqual(
    missing,
    null,
    "a missing constant must report absent, never a guess"
  );
});

test("a parameter is found by its name rather than by its component key", () => {
  const spec = specDefaults.loadSpec(
    "packages/integration-api/specs/portfolio-papi-v2.yaml"
  );
  const found = specDefaults.findParam(spec, "X-API-Version");
  assert.ok(found, "the version header should be findable by name");
  assert.strictEqual(found.value.name, "X-API-Version");
  assert.ok(
    found.key,
    "the component key is reported so a reader can grep for it"
  );

  assert.strictEqual(specDefaults.findParam(spec, "X-Not-A-Real-Header"), null);
});

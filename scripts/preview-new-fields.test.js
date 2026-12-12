// Tests for scripts/preview-new-fields.js. Run: node --test scripts/preview-new-fields.test.js
// No git and no network: the diff is text, and git is a fake.
const test = require("node:test");
const assert = require("node:assert");
const { EXIT, newFields, parseArgs, main } = require("./preview-new-fields.js");

const FIELD_DIR =
  "packages/portfolio-site/main/default/objects/Project__c/fields";
const PERMISSION_FILE =
  "packages/portfolio-site/main/default/permissionsets/Site_Build.permissionset-meta.xml";

const DIFF = [
  `diff --git a/${FIELD_DIR}/Start_Date__c.field-meta.xml b/${FIELD_DIR}/Start_Date__c.field-meta.xml`,
  "new file mode 100644",
  "index 0000000..1111111",
  `--- /dev/null`,
  `+++ b/${FIELD_DIR}/Start_Date__c.field-meta.xml`,
  "@@ -0,0 +1,3 @@",
  "+<CustomField>",
  "+    <fullName>Start_Date__c</fullName>",
  "+</CustomField>",
  `diff --git a/${FIELD_DIR}/Old__c.field-meta.xml b/${FIELD_DIR}/Old__c.field-meta.xml`,
  "index 2222222..3333333 100644",
  `--- a/${FIELD_DIR}/Old__c.field-meta.xml`,
  `+++ b/${FIELD_DIR}/Old__c.field-meta.xml`,
  "@@ -2 +2 @@",
  "-    <label>Old</label>",
  "+    <label>Older</label>",
  `diff --git a/${PERMISSION_FILE} b/${PERMISSION_FILE}`,
  "index 4444444..5555555 100644",
  `--- a/${PERMISSION_FILE}`,
  `+++ b/${PERMISSION_FILE}`,
  "@@ -10,0 +11,5 @@",
  "+    <fieldPermissions>",
  "+        <editable>false</editable>",
  "+        <field>Project__c.Date_Completed__c</field>",
  "+        <readable>true</readable>",
  "+    </fieldPermissions>",
  "diff --git a/packages/portfolio-site/main/default/classes/Other.cls b/packages/portfolio-site/main/default/classes/Other.cls",
  "index 6666666..7777777 100644",
  "@@ -1 +1 @@",
  "-    <field>Not__c.Counted__c</field>",
  "+    <field>Not__c.Counted__c</field>"
].join("\n");

test("it names a new field file and a field a permission set now grants", () => {
  assert.deepStrictEqual(newFields(DIFF), [
    "Project__c.Date_Completed__c",
    "Project__c.Start_Date__c"
  ]);
});

test("an edit to an existing field file names nothing", () => {
  const edit = [
    `diff --git a/${FIELD_DIR}/Old__c.field-meta.xml b/${FIELD_DIR}/Old__c.field-meta.xml`,
    "index 2222222..3333333 100644",
    "@@ -2 +2 @@",
    "-    <label>Old</label>",
    "+    <label>Older</label>"
  ].join("\n");
  assert.deepStrictEqual(newFields(edit), []);
});

test("a field line in a file that is not a permission set names nothing", () => {
  assert.ok(!newFields(DIFF).includes("Not__c.Counted__c"));
});

test("an empty diff names nothing", () => {
  assert.deepStrictEqual(newFields(""), []);
});

test("main writes the list to GITHUB_OUTPUT and says it plainly", () => {
  const written = [];
  const lines = [];
  const code = main(["--base", "origin/main"], {
    env: { GITHUB_OUTPUT: "out" },
    log: (line) => lines.push(line),
    run: (file, args) => {
      assert.strictEqual(file, "git");
      assert.ok(args.includes("origin/main...HEAD"));
      return { status: 0, stdout: DIFF };
    },
    appendFile: (file, text) => written.push(text)
  });
  assert.strictEqual(code, EXIT.OK);
  assert.deepStrictEqual(written, [
    "fields=Project__c.Date_Completed__c,Project__c.Start_Date__c\n"
  ]);
  assert.match(
    lines[0],
    /Preview new fields: Project__c\.Date_Completed__c, Project__c\.Start_Date__c\./
  );
});

test("when git cannot be read the list is empty, so no read may use sample data", () => {
  const written = [];
  const code = main([], {
    env: { GITHUB_OUTPUT: "out" },
    log: () => {},
    run: () => ({ status: 128, stderr: "bad revision" }),
    appendFile: (file, text) => written.push(text)
  });
  assert.strictEqual(code, EXIT.READ_FAILED);
  assert.deepStrictEqual(written, ["fields=\n"]);
});

test("a diff file can stand in for git", () => {
  const written = [];
  const code = main(["--diff", "some.diff"], {
    env: { GITHUB_OUTPUT: "out" },
    log: () => {},
    readFile: () => DIFF,
    appendFile: (file, text) => written.push(text)
  });
  assert.strictEqual(code, EXIT.OK);
  assert.match(written[0], /Start_Date__c/);
});

test("an unknown argument is refused", () => {
  assert.throws(() => parseArgs(["--nope", "x"]), /Unknown/);
  assert.strictEqual(main(["--nope", "x"], { log: () => {} }), EXIT.USAGE);
});

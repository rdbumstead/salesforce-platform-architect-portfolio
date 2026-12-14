#!/usr/bin/env node
/* eslint-disable no-console */

// Names the fields a pull request adds to Salesforce, or opens up to the site build user, so a
// preview build knows which "field is undefined" answers it may expect.
//
//   node scripts/preview-new-fields.js [--base origin/main] [--diff <file>]
//
//   --base <ref>   compare HEAD with this ref, as git diff <ref>...HEAD. Default origin/main
//   --diff <file>  read a unified diff from this file instead of git. A dash reads standard input
//
// A preview build reads production. When a pull request adds a custom field that a GraphQL
// read asks for, production does not have it yet, and a field the build user has no access to
// reads the same way, so the read fails with FieldUndefined. The build may then use that
// read's sample data, but only for the fields this script names, so a misspelled field in a
// pull request still fails the preview.
//
// What it names, as Object.Field:
//   a new file under objects/<Object>/fields/<Field>.field-meta.xml
//   a field line added to a permission set, <field>Object.Field</field>
//
// It prints one plain line, and writes fields=Object.Field,Object.Field to GITHUB_OUTPUT when
// that is set. The list is empty when nothing matches or when the diff cannot be read, and an
// empty list lets no read fall back. Exit 0 either way, 3 when the diff could not be read,
// 4 on a bad argument.

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const EXIT = Object.freeze({ OK: 0, READ_FAILED: 3, USAGE: 4 });
const NEW_FIELD_FILE =
  /\/objects\/([A-Za-z0-9_]+)\/fields\/([A-Za-z0-9_]+)\.field-meta\.xml$/;
const PERMISSION_SET_FILE = /\/permissionsets\/[^/]+\.permissionset-meta\.xml$/;
const GRANTED_FIELD =
  /^\+\s*<field>([A-Za-z0-9_]+\.[A-Za-z0-9_]+)<\/field>\s*$/;

/** The Object.Field names a unified diff adds or opens up, sorted, with no repeats. */
function newFields(diffText) {
  const found = new Set();
  let file = "";
  let isNew = false;
  for (const line of String(diffText).split(/\r?\n/)) {
    const header = /^diff --git a\/(.+) b\/(.+)$/.exec(line);
    if (header) {
      file = header[2];
      isNew = false;
      continue;
    }
    if (line.startsWith("new file mode")) {
      isNew = true;
      const match = NEW_FIELD_FILE.exec(`/${file}`);
      if (match) found.add(`${match[1]}.${match[2]}`);
      continue;
    }
    if (isNew || !PERMISSION_SET_FILE.test(`/${file}`)) continue;
    const grant = GRANTED_FIELD.exec(line);
    if (grant) found.add(grant[1]);
  }
  return [...found].sort();
}

function parseArgs(argv) {
  const options = { base: "origin/main", diff: null };
  for (let index = 0; index < argv.length; index += 2) {
    const arg = argv[index];
    const next = argv[index + 1];
    if ((arg === "--base" || arg === "--diff") && next !== undefined) {
      options[arg.slice(2)] = next;
    } else {
      throw new Error(`Unknown or incomplete argument ${arg}.`);
    }
  }
  return options;
}

function gitDiff(base, run) {
  const outcome = run("git", [
    "diff",
    "--unified=0",
    "--no-renames",
    `${base}...HEAD`,
    "--",
    "packages/"
  ]);
  if (outcome.status !== 0) {
    throw new Error(
      `git diff against ${base} failed (${String(outcome.stderr || "")
        .trim()
        .slice(0, 200)})`
    );
  }
  return String(outcome.stdout || "");
}

function defaultRun(file, args) {
  return spawnSync(file, args, {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024
  });
}

function main(argv, deps = {}) {
  const env = deps.env || process.env;
  const log = deps.log || console.log;
  const run = deps.run || defaultRun;
  const readFile = deps.readFile || ((file) => fs.readFileSync(file, "utf8"));
  const appendFile = deps.appendFile || fs.appendFileSync;
  const write = (fields) => {
    if (env.GITHUB_OUTPUT)
      appendFile(env.GITHUB_OUTPUT, `fields=${fields.join(",")}\n`);
  };

  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    log(`Preview fields not decided: ${error.message}`);
    return EXIT.USAGE;
  }
  let fields;
  try {
    const text = options.diff
      ? readFile(options.diff === "-" ? 0 : options.diff)
      : gitDiff(options.base, run);
    fields = newFields(text);
  } catch (error) {
    log(
      `Preview fields not decided, so no read may use sample data: ${error.message}`
    );
    write([]);
    return EXIT.READ_FAILED;
  }
  log(
    fields.length
      ? `Preview new fields: ${fields.join(", ")}.`
      : "Preview new fields: none, so every read must come from production."
  );
  write(fields);
  return EXIT.OK;
}

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}

module.exports = { EXIT, newFields, parseArgs, main };

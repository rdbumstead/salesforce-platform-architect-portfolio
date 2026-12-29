/**
 * Runs every conformance check in scripts/conformance and prints what it found.
 *
 *   node scripts/check-conformance.js           prints the report, always exits 0
 *   node scripts/check-conformance.js --check   exits 1 when anything was found
 *
 * Each check compares a statement I wrote down somewhere against what the repository actually
 * holds. They are deliberately narrow and deterministic. Every one of them reads both sides
 * from files and prints where each side came from, so a finding can be checked without
 * trusting this script.
 *
 * The plain run exits 0 on purpose. Known findings should be fixed before --check goes into
 * a pipeline, so that a red result always means something new.
 */
const CHECKS = [
  require("./conformance/spec-defaults"),
  require("./conformance/permission-set-promises"),
  require("./conformance/pagination-semantics"),
  require("./conformance/adr-counts")
];

const RANK = { security: 0, functional: 1, cosmetic: 2 };

function main() {
  const strict = process.argv.includes("--check");
  const verbose = process.argv.includes("--notes");
  const all = [];
  let failed = 0;

  for (const check of CHECKS) {
    let result;
    try {
      result = check.run();
    } catch (error) {
      failed += 1;
      console.log(`\n## ${check.title}`);
      console.log(`  The check itself broke: ${error.message}`);
      console.log(
        "  A broken check is not a pass. Fix it before trusting this run."
      );
      continue;
    }

    const findings = result.findings || [];
    const notes = result.notes || [];
    all.push(...findings);

    console.log(`\n## ${check.title}`);
    if (findings.length === 0) {
      console.log("  Nothing found.");
    }

    findings
      .slice()
      .sort((a, b) => (RANK[a.severity] ?? 9) - (RANK[b.severity] ?? 9))
      .forEach((f) => {
        console.log(`\n  [${f.severity}] ${f.what}`);
        console.log(`    says:  ${f.declared}`);
        console.log(`    is:    ${f.actual}`);
        console.log(`    why:   ${f.why}`);
        if (f.orgSetting) {
          console.log(
            `    note:  the live value can be overridden by ${f.orgSetting}, which no file can settle`
          );
        }
      });

    if (verbose && notes.length > 0) {
      console.log("");
      notes.forEach((n) => console.log(`  - ${n}`));
    }
  }

  const bySeverity = all.reduce((acc, f) => {
    acc[f.severity] = (acc[f.severity] || 0) + 1;
    return acc;
  }, {});

  console.log("\n## Summary");
  console.log(
    `  ${CHECKS.length} checks, ${failed} broke, ${all.length} findings.`
  );
  Object.keys(RANK)
    .filter((s) => bySeverity[s])
    .forEach((s) => console.log(`  ${s}: ${bySeverity[s]}`));
  if (!verbose) {
    console.log("  Run with --notes to see what each check confirmed as well.");
  }

  if (strict && (all.length > 0 || failed > 0)) {
    process.exitCode = 1;
  }
}

main();

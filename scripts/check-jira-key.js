#!/usr/bin/env node
// The Jira key check. Every pull request to main names the SPAP story it delivers, so the
// GitHub for Jira app links it when the branch is pushed and when the pull request opens.
// Keys added later, by editing a title, do not always link, so the key has to be there from
// the first push.
//
// Two modes:
//   node scripts/check-jira-key.js            checks a pull request from PR_BRANCH, PR_TITLE
//                                             and PR_LABELS (a JSON array of label names).
//                                             The Jira Key workflow runs this.
//   node scripts/check-jira-key.js --pre-push reads the refs git passes to the pre-push hook
//                                             on stdin and refuses a branch with no key.
//
// A pull request with no story passes with the no-jira label. A branch with no story passes
// when its name starts with no-jira/. Dependabot branches always pass.

const KEY = /\bSPAP-\d+\b/;
const SKIP_LABEL = "no-jira";
const SKIP_PREFIX = "no-jira/";

function hasKey(text) {
  return KEY.test(String(text || ""));
}

function isExemptBranch(branch) {
  const name = String(branch || "");
  return (
    name === "main" ||
    name === "HEAD" ||
    name.startsWith(SKIP_PREFIX) ||
    name.startsWith("dependabot/")
  );
}

function checkPullRequest({ branch, title, labels }) {
  const names = (labels || []).map((label) =>
    typeof label === "string" ? label : label && label.name
  );
  if (names.includes(SKIP_LABEL)) {
    return { ok: true, reason: `the pull request has the ${SKIP_LABEL} label` };
  }
  if (hasKey(branch)) {
    return {
      ok: true,
      reason: `the branch name carries ${branch.match(KEY)[0]}`
    };
  }
  if (hasKey(title)) {
    return { ok: true, reason: `the title carries ${title.match(KEY)[0]}` };
  }
  if (String(branch || "").startsWith("dependabot/")) {
    return { ok: true, reason: "Dependabot opened it" };
  }
  return {
    ok: false,
    reason:
      `Neither the branch "${branch}" nor the title names an SPAP story. ` +
      `Put the key in the branch name and the title, for example feat/SPAP-125-short-name ` +
      `and "... (SPAP-125)". A pull request with no story gets the ${SKIP_LABEL} label.`
  };
}

function checkBranch(branch) {
  if (isExemptBranch(branch) || hasKey(branch)) {
    return { ok: true };
  }
  return {
    ok: false,
    reason:
      `The branch "${branch}" names no SPAP story, so Jira will not link it. ` +
      `Rename it with "git branch -m <name>", for example to feat/SPAP-125-short-name, ` +
      `or start the name with ${SKIP_PREFIX} when the work has no story.`
  };
}

// Each stdin line is "<local ref> <local sha> <remote ref> <remote sha>". A push that only
// deletes a remote branch sends a local sha of zeros, which needs no check.
function branchesFromPrePush(input) {
  const branches = [];
  for (const line of String(input || "").split(/\r?\n/)) {
    const [, localSha, remoteRef] = line.trim().split(/\s+/);
    if (!remoteRef || !remoteRef.startsWith("refs/heads/")) continue;
    if (/^0+$/.test(localSha)) continue;
    branches.push(remoteRef.slice("refs/heads/".length));
  }
  return branches;
}

function readStdin() {
  try {
    return require("fs").readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

function main(argv, env) {
  if (argv.includes("--pre-push")) {
    const failures = branchesFromPrePush(readStdin())
      .map(checkBranch)
      .filter((result) => !result.ok);
    for (const failure of failures) console.error(`[ERROR] ${failure.reason}`);
    return failures.length ? 1 : 0;
  }

  let labels = [];
  try {
    labels = JSON.parse(env.PR_LABELS || "[]");
  } catch {
    console.error("[ERROR] PR_LABELS is not a JSON array.");
    return 1;
  }
  const result = checkPullRequest({
    branch: env.PR_BRANCH || "",
    title: env.PR_TITLE || "",
    labels
  });
  if (result.ok) {
    console.log(`[OK] Jira key check passed: ${result.reason}.`);
    return 0;
  }
  console.error(`[ERROR] ${result.reason}`);
  return 1;
}

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2), process.env);
}

module.exports = {
  KEY,
  SKIP_LABEL,
  SKIP_PREFIX,
  hasKey,
  isExemptBranch,
  checkPullRequest,
  checkBranch,
  branchesFromPrePush,
  main
};

#!/usr/bin/env node
/* eslint-disable no-console */

// Pushes a deployed tag, glassops/deployed/prod or agent/deployed/prod, to GitHub after a
// deploy or an agent release in deploy.yml.
//
//   node scripts/push-tag.js <tag>
//
//   TAG_PUSH_KEY       the private half of the repository's write deploy key, kept as a secret
//                      on the glassops-deploy environment, so only a job I approved can read it.
//                      When it is set, the tag goes over SSH with that key, which the Deployed
//                      tags ruleset lets through. When it is empty, the tag goes with the job's
//                      own token, as before the key existed. The ruleset refuses that push once
//                      it is active, so a missing key shows as a failed push, never a quiet one.
//   GITHUB_REPOSITORY  owner/name, set by GitHub Actions
//   RUNNER_TEMP        where the key file is written, set by GitHub Actions
//
// The key goes to a file only this user can read and is deleted when the push ends. Nothing
// here prints it. The SSH call trusts only GitHub's published host key, pinned below, so a
// changed host key stops the push instead of being accepted.
//
// It exits with git's exit code, or 2 when the tag or the repository is not one it pushes.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

// GitHub's ED25519 host key, as https://api.github.com/meta lists it.
const GITHUB_HOST_KEY =
  "github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl";

const TAG_PATTERN = /^(glassops|agent)\/deployed\/[A-Za-z0-9._-]+$/;
const REPO_PATTERN = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;

/**
 * What to run for one tag push.
 * @param {object} input the tag, whether a key is set, the repository and the key folder
 * @returns {{ok: boolean, message?: string, mode?: string, remote?: string, args?: string[],
 *   keyFile?: string, hostsFile?: string, sshCommand?: string}} the plan
 */
function planPush({ tag, hasKey, repo, folder }) {
  if (!TAG_PATTERN.test(tag || "")) {
    return {
      ok: false,
      message: `"${tag || ""}" is not a deployed tag this pushes.`
    };
  }
  const ref = `refs/tags/${tag}`;
  if (!hasKey) {
    return {
      ok: true,
      mode: "token",
      remote: "origin",
      args: ["push", "--force", "origin", ref]
    };
  }
  if (!REPO_PATTERN.test(repo || "")) {
    return {
      ok: false,
      message: "GITHUB_REPOSITORY must be owner/name to push with the key."
    };
  }
  const keyFile = path.join(folder, "tag-push-key");
  const hostsFile = path.join(folder, "tag-push-known-hosts");
  const remote = `git@github.com:${repo}.git`;
  const sshCommand = [
    "ssh",
    `-i "${keyFile}"`,
    "-o IdentitiesOnly=yes",
    "-o StrictHostKeyChecking=yes",
    `-o UserKnownHostsFile="${hostsFile}"`
  ].join(" ");
  return {
    ok: true,
    mode: "key",
    remote,
    args: ["push", "--force", remote, ref],
    keyFile,
    hostsFile,
    sshCommand
  };
}

/**
 * Pushes the tag.
 * @param {string[]} argv the arguments after the script name
 * @param {object} deps the environment, the process runner, the file system and the log
 * @returns {number} the exit code
 */
function main(
  argv,
  {
    env = process.env,
    run = spawnSync,
    files = fs,
    log = console.log,
    error = console.error
  } = {}
) {
  const tag = argv[0];
  const key = env.TAG_PUSH_KEY || "";
  const folder = env.RUNNER_TEMP
    ? files.mkdtempSync(path.join(env.RUNNER_TEMP, "tag-push-"))
    : files.mkdtempSync(path.join(os.tmpdir(), "tag-push-"));
  const plan = planPush({
    tag,
    hasKey: key.trim() !== "",
    repo: env.GITHUB_REPOSITORY,
    folder
  });
  if (!plan.ok) {
    error(`::error::${plan.message}`);
    files.rmSync(folder, { recursive: true, force: true });
    return 2;
  }
  const childEnv = { ...env };
  delete childEnv.TAG_PUSH_KEY;
  try {
    if (plan.mode === "key") {
      files.writeFileSync(plan.keyFile, key.endsWith("\n") ? key : `${key}\n`, {
        mode: 0o600
      });
      files.writeFileSync(plan.hostsFile, `${GITHUB_HOST_KEY}\n`, {
        mode: 0o600
      });
      childEnv.GIT_SSH_COMMAND = plan.sshCommand;
      log(`Pushing ${tag} with the deploy key`);
    } else {
      log(`Pushing ${tag} with the job token, because TAG_PUSH_KEY is not set`);
    }
    const result = run("git", plan.args, { env: childEnv, stdio: "inherit" });
    const code = typeof result.status === "number" ? result.status : 1;
    if (code !== 0) {
      error(`::error::The push of ${tag} failed with exit ${code}.`);
    }
    return code;
  } finally {
    files.rmSync(folder, { recursive: true, force: true });
  }
}

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}

module.exports = { planPush, main, GITHUB_HOST_KEY, TAG_PATTERN };

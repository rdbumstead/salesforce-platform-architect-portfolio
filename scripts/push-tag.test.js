const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { planPush, main, GITHUB_HOST_KEY } = require("./push-tag");

const KEY =
  "-----BEGIN OPENSSH PRIVATE KEY-----\nnot a real key\n-----END OPENSSH PRIVATE KEY-----";

function runner(status = 0) {
  const calls = [];
  const run = (cmd, args, opts) => {
    const seen = { cmd, args, env: opts.env, files: {} };
    const ssh = opts.env.GIT_SSH_COMMAND || "";
    for (const name of ["tag-push-key", "tag-push-known-hosts"]) {
      const match = ssh.match(new RegExp(`"([^"]*${name})"`));
      if (match) {
        seen.files[name] = {
          text: fs.readFileSync(match[1], "utf8"),
          mode: fs.statSync(match[1]).mode & 0o777,
          file: match[1]
        };
      }
    }
    calls.push(seen);
    return { status };
  };
  return { run, calls };
}

function capture() {
  const lines = [];
  return { lines, log: (l) => lines.push(l), error: (l) => lines.push(l) };
}

function tempRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "push-tag-test-"));
}

test("only the deployed tags are pushed", () => {
  for (const tag of ["glassops/deployed/prod", "agent/deployed/prod"]) {
    assert.strictEqual(planPush({ tag, hasKey: false }).ok, true, tag);
  }
  for (const tag of [
    "",
    "v1.0.0",
    "glassops/deployed/",
    "glassops/deployed/prod;rm",
    "other/deployed/prod",
    "refs/heads/main"
  ]) {
    assert.strictEqual(planPush({ tag, hasKey: false }).ok, false, tag);
  }
});

test("without a key the tag goes to origin with the job token", () => {
  const plan = planPush({ tag: "glassops/deployed/prod", hasKey: false });
  assert.deepStrictEqual(plan.args, [
    "push",
    "--force",
    "origin",
    "refs/tags/glassops/deployed/prod"
  ]);
  assert.strictEqual(plan.mode, "token");
});

test("with a key the tag goes over SSH with only GitHub's pinned host key", () => {
  const plan = planPush({
    tag: "agent/deployed/prod",
    hasKey: true,
    repo: "me/repo",
    folder: "/tmp/x"
  });
  assert.strictEqual(plan.remote, "git@github.com:me/repo.git");
  assert.deepStrictEqual(plan.args, [
    "push",
    "--force",
    "git@github.com:me/repo.git",
    "refs/tags/agent/deployed/prod"
  ]);
  assert.match(plan.sshCommand, /-o IdentitiesOnly=yes/);
  assert.match(plan.sshCommand, /-o StrictHostKeyChecking=yes/);
  assert.match(plan.sshCommand, /UserKnownHostsFile=/);
  assert.match(
    GITHUB_HOST_KEY,
    /^github\.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl$/
  );
});

test("a key with a bad repository name is refused", () => {
  assert.strictEqual(
    planPush({
      tag: "glassops/deployed/prod",
      hasKey: true,
      repo: "bad",
      folder: "/tmp"
    }).ok,
    false
  );
  assert.strictEqual(
    planPush({
      tag: "glassops/deployed/prod",
      hasKey: true,
      repo: "a/b c",
      folder: "/tmp"
    }).ok,
    false
  );
});

test("main writes the key privately, passes it to git and deletes it", () => {
  const root = tempRoot();
  const { run, calls } = runner(0);
  const out = capture();
  const code = main(["glassops/deployed/prod"], {
    env: {
      TAG_PUSH_KEY: KEY,
      GITHUB_REPOSITORY: "me/repo",
      RUNNER_TEMP: root,
      PATH: process.env.PATH
    },
    run,
    log: out.log,
    error: out.error
  });
  assert.strictEqual(code, 0);
  assert.strictEqual(calls.length, 1);
  const call = calls[0];
  assert.strictEqual(call.cmd, "git");
  assert.strictEqual(call.args[2], "git@github.com:me/repo.git");
  assert.strictEqual(call.files["tag-push-key"].text, `${KEY}\n`);
  assert.strictEqual(
    call.files["tag-push-known-hosts"].text,
    `${GITHUB_HOST_KEY}\n`
  );
  if (process.platform !== "win32") {
    assert.strictEqual(call.files["tag-push-key"].mode, 0o600);
  }
  assert.strictEqual(
    call.env.TAG_PUSH_KEY,
    undefined,
    "git never gets the key in its environment"
  );
  assert.strictEqual(
    fs.existsSync(call.files["tag-push-key"].file),
    false,
    "the key file is gone"
  );
  assert.deepStrictEqual(fs.readdirSync(root), [], "the temp folder is gone");
  assert.ok(
    out.lines.every((l) => !l.includes("not a real key")),
    "the key is never printed"
  );
  assert.ok(out.lines.some((l) => l.includes("with the deploy key")));
  fs.rmSync(root, { recursive: true, force: true });
});

test("main without a key pushes with the token and says so", () => {
  const root = tempRoot();
  const { run, calls } = runner(0);
  const out = capture();
  const code = main(["agent/deployed/prod"], {
    env: { RUNNER_TEMP: root, TAG_PUSH_KEY: "  " },
    run,
    log: out.log,
    error: out.error
  });
  assert.strictEqual(code, 0);
  assert.deepStrictEqual(calls[0].args, [
    "push",
    "--force",
    "origin",
    "refs/tags/agent/deployed/prod"
  ]);
  assert.strictEqual(calls[0].env.GIT_SSH_COMMAND, undefined);
  assert.ok(out.lines.some((l) => l.includes("TAG_PUSH_KEY is not set")));
  assert.deepStrictEqual(fs.readdirSync(root), []);
  fs.rmSync(root, { recursive: true, force: true });
});

test("a failed push returns git's code, reports it and still deletes the key", () => {
  const root = tempRoot();
  const { run, calls } = runner(1);
  const out = capture();
  const code = main(["glassops/deployed/prod"], {
    env: { TAG_PUSH_KEY: KEY, GITHUB_REPOSITORY: "me/repo", RUNNER_TEMP: root },
    run,
    log: out.log,
    error: out.error
  });
  assert.strictEqual(code, 1);
  assert.ok(
    out.lines.some((l) =>
      l.startsWith(
        "::error::The push of glassops/deployed/prod failed with exit 1."
      )
    )
  );
  assert.strictEqual(fs.existsSync(calls[0].files["tag-push-key"].file), false);
  assert.deepStrictEqual(fs.readdirSync(root), []);
  fs.rmSync(root, { recursive: true, force: true });
});

test("a tag it does not push exits 2 and runs nothing", () => {
  const root = tempRoot();
  const { run, calls } = runner(0);
  const out = capture();
  assert.strictEqual(
    main(["refs/heads/main"], {
      env: { RUNNER_TEMP: root },
      run,
      log: out.log,
      error: out.error
    }),
    2
  );
  assert.strictEqual(calls.length, 0);
  assert.deepStrictEqual(fs.readdirSync(root), []);
  fs.rmSync(root, { recursive: true, force: true });
});

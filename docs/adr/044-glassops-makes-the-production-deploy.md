# ADR-044: GlassOps Makes the Production Deploy

## Status

- **Decision:** Accepted.
- **Build:** [Live](../../.github/workflows/deploy.yml). Every production deploy with a metadata change has gone through GlassOps since November 18, 2026. Two kinds of deploy skip GlassOps and wait for the same approval: the diagram files, which deploy inside the approved GlassOps job, and the manual full and destructive modes. The config is [prod.yaml](../../.github/glassops/prod.yaml).

It supplements [ADR-006](006-jwt-bearer-flow-for-ci-cd.md). The JWT sign in stays as it is.

## Context

- **No recorded decision.** `deploy.yml` deployed each push to `main` with raw `sf` commands. The deploy was atomic, but nothing recorded why it was allowed.
- **A shadow run came first.** A GlassOps shadow gate ran after each deploy, validated the same change check only, and wrote a signed PERMIT. It blocked nothing and deployed nothing. Its first verified allow was run 44354892958.
- **One owner.** The author and the person who merges are the same, so a second reviewer cannot satisfy separation of duties. An approval on a GitHub environment can.

## Decision

**In delta mode GlassOps makes the production deploy. A merge that changes metadata waits for my approval, and a signed PERMIT is the record that the change was allowed.**

1. **Plan first, with no environment.** On a push to `main`, and on a hand run in delta mode, a plan job runs `glassops plan`. A push with no metadata change finds nothing to deploy and asks for no approval.
2. **One approved job does the rest.** The `glassops` job runs in the `glassops-deploy` environment and waits for my Approve click. It runs plan, validate (check only, `RunLocalTests`), gate, the API reserve check, deploy, verify and report. The `GLASSOPS_PERMIT_KEY` secret lives only in that environment. Since December 2026 the gate signs the PERMIT with Sigstore under the job's GitHub identity instead (`policy.permit` in `prod.yaml`), and the key stays so that going back to HMAC is a config change only.
3. **The gate.** Coverage must be 75% or more when the change includes Apex, and separation of duties is satisfied by the environment approval. The PERMIT is tied to the config file by its hash and is valid for two hours.
4. **Deploy and verify.** Deploy is a quick deploy of the validation when Salesforce allows it. Verify checks that production holds what the plan says. It also fails on any other real deploy to production inside the deploy window, because the `deploy-production` queue serialises production deploys.
5. **The deployed tag.** GlassOps moves the git tag `glassops/deployed/prod` to the deployed commit after a deploy, and the workflow pushes it, including after a deploy that verify then fails, because production changed. The next plan starts at the tag. When the tag is missing, it starts where `main` stood before the push.
6. **The image is pinned by digest.** The first GlassOps deploy ran on `v1.0.0-rc.3`, `v1.0.2` added the `validate_passed` gate check, so a failed validate of the plan for production is a signed deny, and the pin moved to `v1.5.0`, then to `v1.6.0`, which signs every operations PERMIT a deploy run needs before the deploy and guards a pull request preview's read login through its inspector, then to `v1.7.0`, which signs what a read op writes so the preview can check its results before it uses them, then briefly to the prerelease `v1.7.1-rc.1`, and then to `v1.7.1`. That release installs the Salesforce CLI from its lockfile again, so the API calls the publish steps make after a JWT login work as they did on `v1.6.0`. The prerelease went first because its digest passed every publish step in the scratch check, and the final release is a rebuild of the same code that passed the same check before I pinned it. The pin then moved to the prerelease `v1.8.0-rc.2`, so the final `v1.8.0` has a production run on its candidate behind it. That run passed on 2026-12-18, and the pin then moved to the final `v1.8.0`, which has the same code with a new version string and docs. On 2026-12-19 the pin moved to the prerelease `v1.9.0-rc.1`, which adds a policy PERMIT that moves the deployed tag for a change that touches only policy files, and a test level per run. I moved early so the final `v1.9.0` has a production run on its candidate behind it. Every workflow pins that one image. Since `v1.5.0` the evidence pack writes a Sigstore PERMIT's signed payload and bundle as separate files, which the deploy publishes beside the PERMIT so it can be checked with cosign. A new release is a deliberate change to the workflow. The pull request's check only validation against production runs on the same image (`pr.yml`).
7. **What runs inside and outside GlassOps.** Every login to production in the approved job is made by GlassOps. The API reserve check, the Mermaid drawings deploy and the site publish are GlassOps exec steps (`glassops run reserve`, `drawings` and `publish`). The gate binds each run text to the PERMIT with `--exec-command`, and GlassOps checks the PERMIT, the commit and a clean tree before it logs in, then revokes the session's token after the command. The reserve check runs between the gate and the deploy, the drawings after verify, and the publish after the drawings. The Apex tests after the deploy run through `glassops test`, which logs in with the prod target and needs no PERMIT because it never deploys. Since December 2026 the Governance event of each run is the `publish-event` operation in `prod.yaml`, which an `events` job runs under an operations PERMIT (`gate --ops`, then `op`), signed with Sigstore under the workflow's identity on `main`. The reviewed config is its approval, so it needs no second Approve click, and it records a failed or break glass run too. The docs and code cache refreshes after a push that changes `docs/**` or `packages/` are the `refresh-docs-cache` and `refresh-code-cache` operations, run the same way from the `docs-cache` and `code-cache` jobs. The daily heartbeat (`keep-alive.yml`) and the smoke test's Failure event (`smoke.yml`) run as operations too, each in a config of its own (`heartbeat.yaml`, `smoke-report.yaml`), because one config signs under one workflow's identity and a workflow called from `deploy.yml` signs as itself. The heartbeat config logs in as the integration user, because the gate always uses a target's default login. The Jest run, the smoke test itself and the static site stay plain workflow steps after the GlassOps job. The hand run `full` and `destructive` modes stay on raw `sf` with their own login as a break glass path, publish the site on that login, run in a `manual` job that waits in the same `glassops-deploy` environment, and do not move the tag.
8. **The shadow gate workflow is deleted.**

## Alternatives considered

- **Keep the shadow gate.** It proves the gate works but decides nothing. The deploy would still not depend on it.
- **Gate in the pull request only.** The pull request already validates check only against production. It cannot cover the state of production at merge time, and it leaves no PERMIT for the deploy.
- **Branch protection with a second reviewer.** There is no second person. It would only be a click that meant nothing.

## Implications

- **One Approve click per metadata merge.** An unapproved run holds the `deploy-production` queue. Later pushes wait behind it, in order, until it is approved or rejected.
- **Every GlassOps deploy runs every local test.** Validate uses `RunLocalTests` even when the change has no Apex, where Salesforce's default for such a change ran none before. A metadata only merge now takes the time of a full test run, and the run counts against the org's API use.
- **The API reserve can stop a deploy before production changes.** The job checks the daily API reserve for the public site between the gate and the deploy. When the reserve is reached, the deploy does not run, and I run Deploy to Production by hand in delta mode later.
- **The pull request check runs through GlassOps too.** `pr.yml` plans the pull request's delta and validates it check only against production with its own config, `.github/glassops/pr.yaml`, at `RunRelevantTests`. It has no gate and no PERMIT key, so nothing in a pull request can deploy.
- **A failed validate, gate or deploy leaves the tag where it was.** The next run plans the same change again. A deploy that verify fails has moved the tag, so the next run does not redeploy those components. I fix forward with a new commit or use full mode.
- **GlassOps is a dependency.** A GlassOps fault stops delta deploys. The break glass modes are the way round it, and the release stays pinned until I move it.

## Related

[ADR-006](006-jwt-bearer-flow-for-ci-cd.md), [ADR-019](019-executable-governance-platform-events-for-documentation-logic.md), [Maintenance Guide §3.13](../guides/05-Maintenance-Guide.md#313-operating-the-glassops-production-deploy).

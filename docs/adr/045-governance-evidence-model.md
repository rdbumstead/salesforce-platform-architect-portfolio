# ADR-045: The Governance Evidence Model

## Status

- **Decision:** Accepted.
- **Build:** [Live](../../packages/portfolio-site/main/default/classes/GovernanceController.cls) since 2026-11-22. The fields and read are in [GovernanceController.cls](../../packages/portfolio-site/main/default/classes/GovernanceController.cls), the drills are in [drill.yml](../../.github/workflows/drill.yml) and the page is the `/governance` route. What shipped and when is under [What shipped](#what-shipped).

It builds on [ADR-044](044-glassops-makes-the-production-deploy.md) and the event model in [ADR-019](019-executable-governance-platform-events-for-documentation-logic.md).

## Context

- **A permit id alone is thin.** [ADR-044](044-glassops-makes-the-production-deploy.md) made GlassOps the gate for every production deploy with a metadata change. The hand run full, destructive and agent modes skip the gate and wait for the same approval. The deploy event carries the PERMIT id. A visitor who wants to check one deploy needs more: who approved it, and which rules the gate ran.
- **The run log is the wrong place to keep it.** A GitHub run log shows that steps ran, and it ages out. The evidence should live with the deploy record in the org, where the site already reads its pipeline results.
- **Retention is short.** The event handler keeps only the newest 60 `Pipeline_Run__c` rows per workflow to protect the Developer Edition's data storage. A count taken from the rows would fall as old rows were pruned. Since December 5, 2026 governed deploy rows, the deploy rows with a permit id, are kept apart up to the newest 200, so the evidence behind a governed deploy outlasts the everyday trim.
- **A control is shown by what it blocks.** A page that lists only passing deploys proves little. The gate saying no is the evidence, and it needs a safe way to be produced and shown.
- **No certification.** I hold no audit report and no framework mapping, and the page must not suggest one.

## Decision

**Each governed deploy stores who approved it and which checks the gate ran. The gate's refusals are recorded as drill runs that never count as deploys. The `/governance` page reads all of it and claims no certification.**

1. **What is stored per deploy run.** `Pipeline_Run__c` and `Governance_Event__e` gain `Approver__c` (Text 39, a GitHub login) and `Gate_Checks__c` (Long Text 4000, a JSON array of at most 30 `{rule, outcome}` pairs, outcome `pass`, `fail`, `skipped`, `waived_by_config` or `satisfied_by_approval`). The permit id was already stored. `deploy.yml` sends the approver from the signed PERMIT, with the run's approvals as the fallback, and the checks from `.glassops/permit.json`, only when GlassOps deployed. The handler keeps an approver only when it is a valid GitHub login, and keeps the checks only as a whole valid list, else null. Together the three let a reader name the approval, the rules and the permit for one deploy, and open the run that proves it.
2. **The running total never falls.** The count of governed deploys is the `Glassops_Deploy` sum in `Usage_Counter__c`, the same figure the GlassOps card shows, incremented once per permit. Pruning old `Pipeline_Run__c` rows never lowers it. The page shows the newest 25 governed deploys beside the total, so the list is a sample and the total is the whole.
3. **Drills are Denied rows.** A drill is a rehearsal of the gate saying no, stored as workflow `drill` with status `Denied`. It keeps the signed deny id in `Permit_Id__c`, carries the failed checks in `Gate_Checks__c`, has no approver and is never counted as a governed deploy. The Delivery success rate and the production deploy count read `deploy` rows only. The read returns every drill row beside the 25 deploys.
4. **Drills run against scratch orgs, with `gate --no-connect` and a throwaway key.** A drill is run by hand from a short lived `drill/*` branch that carries one deliberate fault, and it deploys nothing anywhere. GlassOps treats a scratch org as ephemeral when `gate` logs in to it and allows it with no rule, so a drill would pass for the wrong reason. `gate --no-connect` skips that login, records the configured tier and runs every rule. The deny is signed with a key made inside the job and never stored, so a drill PERMIT can never pass the production deploy, which checks the real key. The production PERMIT key never enters the job. Two drills added in December 2026, `code-analysis` and `deleted-metadata`, create no org at all, because their rules read only the analyzer's counts or the plan. Their container gets no Salesforce secret, the PERMIT says the guard did not run, and the page says the drill needed no org.
5. **A drill passes only on the right deny.** The workflow requires gate exit 1 with a PERMIT whose `allow` is false, the rule under test among the failed checks, and no check whose rule starts with `evidence.`. An allow means the rule did not fire. Exit 2 is an error, not a deny. A missing fact, such as no commit or an API error, also denies, and that would put a false drill result on the page. Each of the five drills (`failing-test`, `low-coverage`, `no-approval`, `code-analysis`, `deleted-metadata`) turns on only the rule it tests, in `.github/glassops/drill-*.yaml`.
6. **Statuses and workflows.** Workflow is `deploy`, `heartbeat`, `smoke`, `site` or `drill`. Status is `Success`, `Failure` or `Denied`. The handler's other rules stay: a permit is kept only on a successful deploy run, and a replayed event writes nothing.
7. **The read.** `GovernanceController.getGovernanceEvidence()` is cacheable and on the static export allowlist. It returns `governedTotal` (null when it cannot be read) and the runs, newest first. Its two reads are `Query_Definition__mdt` records ([ADR-033](033-queries-in-custom-metadata.md)).
8. **No certification claim.** The page names what an IT auditor would test in change management and links the record, test or run that shows each control. It says I am the only person on the project, so the approval is a deliberate recorded step and not a second reviewer. It names no framework and claims no audit.
9. **The signed files are public.** The run artifact that holds the PERMIT, the gate result and the verify result needs a GitHub login and expires, so a visitor could not check a deploy past its run page. Since December 2, 2026 each governed deploy also copies its `permit`, `gate` and `verify` files, and each drill its deny and `gate` files, with `env-create` and `env-delete` when it made a scratch org, to one public GitHub release, `governance-evidence`, as `<run id>-<part>.json`. Earlier runs were copied from their artifacts. Each row on `/governance` links its files and the run's approval record on the GitHub API. Until December 2026 a deploy PERMIT was signed with HMAC by a key only the production deploy environment holds, so I could check the signature and a visitor could read the PERMIT and match it to the run, the commit and the page. Since then the gate signs it with Sigstore, keyless, under the GitHub identity of `deploy.yml` on `main`, and the signature is written to Sigstore's public transparency log. The PERMIT's `signature.alg` says which method signed it. Checking a Sigstore signature by hand takes the signed payload and the decoded bundle, which the release did not hold as separate files when I wrote this point. Since PR 255 on 2026-12-05 the release holds both for each governed deploy, as [What shipped](#what-shipped) says. A drill's deny is still signed with a throwaway key that is gone when the run ends, so its files show the decision and the scratch org target, not a signature anyone can check.
10. **Test figures come from a public file.** The tests and coverage on a deploy row used to come from the test run after the deploy, which no public record kept. Each governed deploy now also copies its `validate` file, the check only validation in production before the deploy with every local test, and the site build reads the row's tests run, tests failed and org wide coverage (covered lines over all lines) from that file. A row whose file cannot be read shows no figures. The validate files for the first 20 deploys were copied from their artifacts.

## Alternatives considered

- **Keep only the permit id.** The gate's PERMIT is signed, but a visitor cannot read it. Storing the approver and the checks makes each deploy checkable from the page.
- **Link the GitHub run log for the checks.** Logs age out and show steps, not rules. The stored pairs stay with the deploy.
- **Count deploys from the rows.** The count would fall each time the handler pruned. The counter keeps it.
- **Run drills against production.** A drill with a real fault must not touch the site, and a scratch org holds nothing a visitor reads.
- **Let `gate` connect to the scratch org.** The gate would treat it as ephemeral and allow it with no rule, so every drill would pass.
- **Drill on `main` or in a pull request.** A drill needs a deliberate fault that must never merge, so it runs only from a branch that is never merged.
- **Show only passing deploys.** It reads well and proves less. The denied drills are the evidence that the gate refuses.

## Implications

- **The first production deploy after this carries the new fields.** Earlier deploys have a permit id and no approver or checks, and the page shows each missing value as not recorded and never invents one.
- **A drill costs a scratch org.** A drill that needs an org takes one of the Dev Hub's daily scratch orgs. Every drill takes some of the production API reserve, so the workflow checks the reserve first and deletes the org on every exit.
- **Drill rows are pruned like any other.** They sit in the retention of their own workflow, and the page lists those still held.
- **The static site shows the list as of its last build,** and the page says so.
- **A GlassOps change can change the checks.** The rule names on the page are whatever the pinned release writes in the PERMIT.

## What shipped

Each pull request below is merged to `main`, and each date is its merge in UTC.

- **PR 221, 2026-11-22.** The Governance pillar: the approver and gate check fields, the read, the `/governance` page and the drill workflow. Its Deploy to Production run, 44971680225, deployed it through GlassOps. The live smoke after it failed. The next run, 44983332293 for PR 223, the same day, passed every job apart from the smoke's report-failure job, which was skipped because it runs only after a failure.
- **PR 222, 2026-11-22.** Each drill keeps its signed deny as evidence. The three drills, `failing-test`, `low-coverage` and `no-approval`, ran on 2026-11-22 UTC after it merged (runs 44977656725, 44978612499 and 44976681695), and each passed, which a drill does only on the right deny (point 5).
- **PR 234, 2026-12-02.** Each governed deploy and each drill copies its files to the public `governance-evidence` release, and each row on `/governance` links them (point 9).
- **PR 236, 2026-12-03.** The tests and coverage on each deploy row come from the public validate file (point 10).
- **PR 240, 2026-12-04.** The Salesforce site publish runs as a governed GlassOps operation (`ops.yml`). A publish is not a deploy, so it adds no row and does not change the total.
- **PR 252, 2026-12-05.** The gate signs the production PERMIT with Sigstore in place of HMAC (point 9).
- **PR 255, 2026-12-05.** Every GlassOps workflow moves to `v1.5.0`, and each governed deploy now also publishes `<run>-permit.payload.json` and `<run>-permit.sigstore.json`, the signed payload and its bundle, with `<run>-index.json`, where `<run>` is the run id with the attempt added from the second attempt on. That closes the gap point 9 names: a visitor can now check a Sigstore PERMIT with `cosign verify-blob`, as [Maintenance Guide §3.13](../guides/05-Maintenance-Guide.md#313-operating-the-glassops-production-deploy) sets out. Its Deploy to Production run, 47530986233, was the first to publish them. Runs from before `v1.5.0` have no payload or bundle file.
- **PR 329, 2026-12-22.** The gate also asks for 90% coverage of each changed Apex class, no Code Analyzer finding at severity 2 or worse and a label for a delete. Two more drills prove the last two, `code-analysis` and `deleted-metadata`.

## Related

[ADR-019](019-executable-governance-platform-events-for-documentation-logic.md), [ADR-033](033-queries-in-custom-metadata.md), [ADR-041](041-headless-static-front-end-on-cloudflare-pages.md), [ADR-044](044-glassops-makes-the-production-deploy.md), [Technical Guide §2.27](../guides/04-Technical-Guide.md#227-the-governance-page-cgovernancestory-and-cgovernanceevidence), [Maintenance Guide §3.15](../guides/05-Maintenance-Guide.md#315-running-a-governance-drill).

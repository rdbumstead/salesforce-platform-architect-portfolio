# Maintenance & Operations Guide

**Table of Contents**

- [1. Security Rotation Policy (CI/CD)](#1-security-rotation-policy-cicd)
  - [1.1 Rotation Procedure](#11-rotation-procedure)
  - [1.2 External Client App Secret Rotation](#12-external-client-app-secret-rotation)
- [2. Environment Hygiene (The "Clean Sweep")](#2-environment-hygiene-the-clean-sweep)
  - [2.1 Organization Rules](#21-organization-rules)
  - [2.2 Emergency Cleanup Protocol](#22-emergency-cleanup-protocol)
- [3. DevOps Architecture](#3-devops-architecture)
  - [3.1 Local Development Commands](#31-local-development-commands)
  - [3.2 Pipeline Triggers](#32-pipeline-triggers)
  - [3.3 Pipeline Strategy: Delta Deployment](#33-pipeline-strategy-delta-deployment)
  - [3.4 Org Persistence](#34-org-persistence)
  - [3.5 Changing an Operational Setting](#35-changing-an-operational-setting)
  - [3.6 Changing a Query Definition](#36-changing-a-query-definition)
  - [3.7 Site Content I Edit](#37-site-content-i-edit)
  - [3.8 Owner Emails and Testimonial Approvals](#38-owner-emails-and-testimonial-approvals)
  - [3.9 The Postman Collection and the Run in Postman Link](#39-the-postman-collection-and-the-run-in-postman-link)
  - [3.10 Setting the API v1 Dates and Retiring v1](#310-setting-the-api-v1-dates-and-retiring-v1)
  - [3.11 Retiring the Old /v1/ URLs](#311-retiring-the-old-v1-urls)
  - [3.12 The Static Site: Workflow, Secrets and Kill Switches](#312-the-static-site-workflow-secrets-and-kill-switches)
  - [3.13 Operating the GlassOps Production Deploy](#313-operating-the-glassops-production-deploy)
  - [3.14 Moving From Developer to Engineer and Retiring the Developer Value](#314-moving-from-developer-to-engineer-and-retiring-the-developer-value)
- [4. Disaster Recovery](#4-disaster-recovery)
  - [4.1 Scenario: Deployment Failure](#41-scenario-deployment-failure)
  - [4.2 Scenario: Security Misconfiguration (Guest User)](#42-scenario-security-misconfiguration-guest-user)
  - [4.3 Scenario: GitHub Rate Limit Exhaustion](#43-scenario-github-rate-limit-exhaustion)
  - [4.4 Scenario: Token Vending Abuse](#44-scenario-token-vending-abuse)
  - [4.5 Scenario: Contact Form Abuse](#45-scenario-contact-form-abuse)
- [5. Observability & Monitoring](#5-observability--monitoring)
  - [5.1 Quota Monitoring (Designed)](#51-quota-monitoring-designed)
  - [5.2 Logging](#52-logging)
  - [5.3 The Production API Budget](#53-the-production-api-budget)

---

Project: Salesforce Platform Architect Portfolio

Owner: Ryan Bumstead

Version: 1.0

Date: Live since October 2026

This document outlines the operational procedures required to maintain the security, stability, and "Green Build" status of the portfolio architecture.

## 1. Security Rotation Policy (CI/CD)

To demonstrate enterprise compliance standards, the JWT authentication keys used for GitHub Actions must be rotated annually.

- **Rotation Schedule:** Every 13 months (400-day certificate validity) with mandatory 30-day overlap window.
- **Execution window:** within 30 days of certificate expiry or during Q4 maintenance, whichever comes first
- **Key Strength:** 4096-bit RSA.
- **Rationale:** Eliminates calendar creep and guarantees zero risk of expired credentials

### 1.1 Rotation Procedure

**1. Generate New Keys**

Run the following OpenSSL commands in your terminal:

**OpenSSL commands**

```bash
# 1. Generate 4096-bit Private Key
openssl genrsa -des3 -passout pass:SomePassword -out portfolio.pass.key 4096

# 2. Strip Password (for CI/CD Server)
openssl rsa -passin pass:SomePassword -in portfolio.pass.key -out portfolio.key

# 3. Generate Certificate (Valid for ~13 Months)
openssl req -new -key portfolio.key -x509 -days 400 -out portfolio.crt
```

**2. Update Salesforce Connected App**

1. Log in to the Dev Hub Org.
2. Navigate to **App Manager** > **GitHub Actions CI** > **Manage**.
3. Click **Edit Policies**.
4. Under **Digital Signatures**, upload the _new_ portfolio.crt file.
5. **Save**. (Note: Updates can take 2-10 minutes to propagate).

**3. Update GitHub Secrets**

1. Navigate to Repo **Settings** > **Secrets and variables** > **Actions**.
2. Update `SFDX_JWT_KEY` with the content of the _new_ portfolio.key.

**4. Update the Certificate Check**

The CI Certificate Expiry workflow (`.github/workflows/cert-expiry.yml`) runs every Monday and fails once the certificate's last day is within 60 days, so GitHub emails me before every CI login stops at once. It reads the date from `CI_CERT_EXPIRES` in that file, not from the certificate.

1. Read the new certificate's last day with `openssl x509 -enddate -noout -in portfolio.crt`.
2. On a branch, set `CI_CERT_EXPIRES` in `cert-expiry.yml` to that day as `YYYY-MM-DD`, and merge it.
3. Run the workflow by hand once and check that it passes.

**3. Gemini API Key:** Rotate every 90 days. The key is not on the `Gemini_API` Named Credential. It is the `API_Key` authentication parameter of the `Gemini_Principal` principal on the `Gemini_Auth` External Credential, which the Named Credential sends as the `x-goog-api-key` header. Setup → **Named Credentials** → **External Credentials** → **Gemini_Auth** → principal **Gemini_Principal** → **Edit** → set `API_Key` to the new key → **Save**. Then generate one cover letter on the site and check the badge names Gemini, not the Local Template.

### 1.2 External Client App Secret Rotation

The portfolio APIs authenticate with OAuth 2.0 Client Credentials issued by the **Portfolio API** External Client App ([ADR-027](../adr/027-platform-native-api-authentication.md)). The consumer secret lives in the External Client App and in **two** External Credential principals:

- `Portfolio_API_Principal` of `Portfolio_API_Auth` (OAuth), used by the `Portfolio_API` Named Credential for the API Lab proxy and the `PAPIHealth` credential check;
- `Portfolio_API_Token_Principal` of `Portfolio_API_Token_Auth` (Custom), whose `Client_Id` and `Client_Secret` parameters `TokenExchangeService.exchangeToken` sends to the token endpoint to vend evaluator tokens ([ADR-028 amendment](../adr/028-evaluator-access-via-token-vending.md#amendment-2026-10-21)).

- **Rotation Schedule:** every 90 days, or immediately on suspected exposure.
- **Blast radius:** rotating the secret invalidates both principals until they are updated, and tokens already issued keep working until the shared session ends after 30 minutes without use.

**Procedure**

1. Setup → **External Client App Manager** → **Portfolio API** → **Settings** → **OAuth Settings** → **Consumer Key and Secret** → **Rotate** (or **Regenerate**). Copy the new secret once.
2. Setup → **Named Credentials** → **External Credentials** → **Portfolio_API_Auth** → principal **Portfolio_API_Principal** → **Edit** → paste the new secret → **Save**.
3. Setup → **Named Credentials** → **External Credentials** → **Portfolio_API_Token_Auth** → principal **Portfolio_API_Token_Principal** → **Edit** → set the `Client_Secret` parameter to the new secret (and `Client_Id`, if the consumer key changed) → **Save**.
4. Verify the outbound credential: call `GET /papi/health` with a Bearer token and check `dependencies.credential` is `UP`. `PAPIHealth.checkCredential` makes one GET through `Portfolio_API` to `/sapi/health` and reports `UP` only on HTTP 200. On failure `details.credential` says `answered HTTP <status>`, `could not connect` or `not set up`. It needs the caller to have principal access to `Portfolio_API_Auth-Portfolio_API_Principal` (granted to the integration user by `Integration_Access`). From the site's API Lab the check does not make that callout: the Lab's call already came through `Portfolio_API` and marks itself with `X-Portfolio-Caller: api-lab`, so `details.credential` reads `in use, this request came through it`. A second callout from inside that request would be the org calling itself in a loop, which Salesforce refuses, and used to show `credential DOWN` and an overall `DEGRADED` in the Lab though nothing was wrong.
5. Verify token vending: run `scripts/api-smoke.sh` with your own email; the token request must return 200.
6. Record the rotation date in `Portfolio_Config__mdt.Ryan_Bumstead.Last_Secret_Rotation__c`.

**Revocation (kill switch)**

- Setup → **External Client App Manager** → **Portfolio API** → **Deactivate**. Every outstanding Bearer token, including evaluator tokens issued by `POST /papi/auth/token` ([ADR-028](../adr/028-evaluator-access-via-token-vending.md)), stops working immediately. Reactivate after rotating.

## 2. Environment Hygiene (The "Clean Sweep")

The Developer Edition org shares space with Trailhead challenges and standard Salesforce metadata. To prevent "Pollution" from failing the CI/CD pipeline, strict separation is enforced.

### 2.1 Organization Rules

- **Authorized Code:** Only metadata present in `packages/` is authorized.
- **Standard Sites:** Authenticated users are out of scope, so no portfolio feature uses a login. The site template's own routes (`/login`, `/SelfRegister`, `/ForgotPassword`, `/news`) and their standard controllers (for example `LightningLoginFormController` and `CommunitiesSelfRegController`) are still in source and on the site. I chose to leave them in place (2026-10-23).

### 2.2 Emergency Cleanup Protocol

If standard Visualforce pages or Apex classes lock the deployment (Dependency Hell), use the **"Lobotomy Strategy"**:

1. **Decouple:** Overwrite the blocking Visualforce Page with empty code to remove Apex references:

```html
<apex:page>
  <h1>Feature Disabled</h1>
</apex:page>
```

2. **Deploy:** Push the empty page to break the dependency.
3. **Delete:** Run the `sf project delete source` command for the Apex Class.

## 3. DevOps Architecture

### 3.1 Local Development Commands

To prevent "Commit Shame" (failing pipelines after pushing), developers must execute validation scripts locally before pushing to GitHub. The project uses npm scripts to abstract complex CLI commands:

- **`npm run scan`**: Executes the Salesforce Code Analyzer (PMD/ESLint) and outputs a human-readable scan-results.html report (visualized in browser). _Success Criteria: no violation at severity 1 or 2 (`--severity-threshold 2`)_
- **`npm run delta`**: Generates the incremental package.xml in the `changed/` folder by comparing local changes against origin/main.
- **`npm run delta:validate -- --target-org <alias>`**: runs the delta generation and then a dry run deployment of the delta with `RunLocalTests` to the named org (`scripts/validate.js`). There is no `npm run validate` script.
  - _Note:_ `scripts/validate.js` exits cleanly when the delta is empty, and sets the manifest API version from `sfdx-project.json`. The org is required: the script never uses the CLI default.
- **`npm run sf:coverage -- --target-org <alias>`**: runs every local Apex test in the named org and fails on a failed test or org wide coverage under 90% (`scripts/coverage-gate.js`).
- **`npm run specs:sync`** and **`npm run specs:check`**: regenerate every copy of the API specs from `packages/integration-api/specs`, or fail when a copy differs (`scripts/sync-specs.js`). Edit the YAML there, never a copy. The pre-commit hook runs the sync, the API docs and the Postman collection for a staged spec and stages what they write (`scripts/regenerate-spec-outputs.js`, section 3.9).
- **`npm run docs:counts`**: fails when the ADR count in README or STATUS, or an ADR link in the indexes, disagrees with `docs/adr` (`scripts/check-doc-counts.js`).
- **`npm run refs:check`**: fails when a comment, metadata description or help text under `packages/`, or any text in `docs/`, `README.md` or `STATUS.md`, names a build process code. It scans the same paths as CI, and the pre-commit hook runs it on staged files there. It reads only prose and skips vendored bundles. Exceptions go in `scripts/internal-refs-allowlist.json` with a reason ([Technical Guide §3.1](./04-Technical-Guide.md#31-key-verification-items)).
- **`npm run ci:local`**: the "before you push" command. It runs on your machine every check the `quality-check` job in `pr.yml` runs, in the same order and with the same arguments (`scripts/ci-local.js`). The checks are the secret scan, Jest, the test group counts, the API docs check, internal references, build status words, smoke routes, the Postman collection, Mermaid diagrams, the Code Analyzer and the long file warning (`scripts/check-file-length.js`, which lists tracked source files over 1,000 lines and never fails). It also runs the pull request checks of the build job in `site.yml`, from `web`. The Static site step runs the web unit tests, the export coverage check, a fixture build with the prerender and the leak scan, in about 50 seconds. The Static site layout step runs the overflow, showcase and alignment checks, takes about 12 minutes, and runs only with `--all`, so the pre-push hook never waits on it. Run `npm run ci:local -- --all` before opening a pull request that changes the site. By default it runs only the steps whose files changed against `origin/main` (the merge base, plus staged, unstaged and new files). `npm run ci:local -- --all` runs every step and `npm run ci:local -- --list` prints the steps and which would run. Every selected step runs even after one fails, so one pass shows every failure, and the exit code is 1 if any failed.
  - _Pre-push hook:_ `.husky/pre-push` first refuses a branch whose name carries no SPAP key (`node scripts/check-jira-key.js --pre-push`, see Jira Key in section 3.2), then runs `node scripts/ci-local.js --changed` and blocks the push when a step fails. The `--no-verify` flag on the push skips it, for an emergency, and that call belongs to me.
  - _Skips:_ a few commands need something a machine may lack, so the runner says SKIPPED and lists each skip again in the summary. A skip is not a pass. The Postman check needs the pinned `openapi-to-postmanv2` dev dependency (run `npm install`). The Postman probe needs the network. The Mermaid render needs `MERMAID_CLI_DIR` (the one line install is in `pr.yml`) and a Chrome or Edge, which the runner looks for through `PUPPETEER_EXECUTABLE_PATH` and the usual Windows paths. The Mermaid tests and the alt text check always run.
  - _Drift test:_ `node --test scripts/ci-local.test.js` reads `quality-check` in `pr.yml` and fails when a command there has no step in `ci-local.js`. It also reads the check steps of the `site.yml` build job, its pull request paths and the leak scan's allowed addresses, and fails when `ci-local.js` no longer matches them. Add the step in the same change as the workflow edit.
  - _Git worktrees:_ the hooks live in `.husky/_`, which `npx husky` generates and git does not track, so a new worktree has none and git runs no hooks there at all. Run `npx husky` once in each new worktree. In a worktree with no org pinned (no local `sf config set target-org`), the pre-commit hook skips the Salesforce validate step and says so, because the integration deploy and CI validate backend changes. The main checkout validates as before.
- **`npm run pre-launch-check -- --target-org <alias>`**: the release checks in one command ([Technical Guide §3](./04-Technical-Guide.md#3-quality-assurance-checklist)).
- **`npm run scratch:ready -- --alias <alias> --days 14`**: makes a scratch org ready to walk in one command (`scripts/scratch-ready.js`). It checks the Dev Hub has at least two free scratch slots, creates the org from `config/project-scratch-def-ai.json`, deploys `packages`, gives the admin `Portfolio_Admin` and the Portfolio1 guest user `Portfolio_Guest`, loads the seed plans in `data/`, adds the source cache rows (the docs and the component files the `Source_File__mdt` records list, so View source works in a clean scratch org), draws the docs diagrams when it finds a Chrome (set `CHROME_PATH`), publishes the site, and prints the site URL, the `SITE_BASE` for the live smoke test and the org Id. It stops at the first step that fails and names it. It refuses the production org by alias and by Id. When the diagram step cannot run it is skipped with a message, and the docs page then shows each diagram's source and WebKit logs a 404 for the diagram manifest.
- **`npm run check:overflow`** (from `web`, after `npm run build:fixtures`): fails when a table, diagram, code block or picture on any route is wider than its box with no scroll cue, at 390 and 1280 px in both colour schemes (`web/build/check-overflow.mjs`). It reads each page as drawn and clicks nothing, so it does not look inside dialogs or expanders. It is not part of `ci:local`.
- **`npm run check:showcase`** (from `web`, after a build): checks the home case studies with 3, 4, 5 and 8 projects at 360, 390, 768 and 1280 px in both schemes, for sideways scroll, a link under 24 px, the heading more than 80 px above the first card at 390, the first two cards' title or Outcome number below the fold at 1280 by 800, a card title ending with one word alone, and the section heading on more than one line (`web/build/check-showcase.mjs`). It reads the product list (`c/productList`) and counts only the rows the grid should draw, because the grid leaves out a product's own page. The product row stays in the page's data, so the check still fails if the grid draws a product.
  - _Adding a product:_ add one entry to `c/productList` (`packages/portfolio-site/main/default/lwc/productList/productList.js`) with its key, name, kind, line, page, repository and image, and mark at most one entry `featured: true`. The featured entry gets the full card and every other entry is a compact row beneath it. The hero line, the hero pill, the Work menu group, the grid's exclusion and this check all follow the list, and the next build reads the new product's release facts from GitHub. Keep the file free of imports and type no version, date or count into it.
  - _Rendering the sample list:_ to see two products, run `PRODUCT_LIST=fixtures/product-list-sample.js PRODUCT_FACTS=fixtures/product-facts-sample.json npm run build:fixtures` from `web`, run the checks, then run `npm run build:fixtures` again with no variables before anything else uses `web/dist`. The sample product is made up and must never reach the live site.
  - _When the build says the facts are too old:_ the build fails only when GitHub could not be read and the newest earlier copy (the live site's `/product-facts.json` or the committed `web/fixtures/product-facts.json`) is more than 30 days old. Fix the GitHub read, or run `node build/product-facts.mjs --write-fixtures` from `web` and commit the result.
- **`npm run check:alignment`** (from `web`, after a build): fails when multiline text is centred or right aligned where it should start at the left, or when text is cut off by its box, on every route at 360, 390, 768 and 1280 px in both schemes (`web/build/check-alignment.mjs`).
- The site workflow runs all three after the leak scan. Each blocks a pull request and only warns on main and the scheduled build, so a layout fault never stops fresh data from publishing.
- **`npm run test:linux`**: runs the LWC Jest suite in a Linux container on the Node major CI uses (read from `pr.yml`), with 2 CPUs and the repo mounted read only (`scripts/jest-linux.js`), the closest local match to CI's Linux run. It needs Docker running and says so when it is not. It is not part of `ci:local`.

### 3.2 Pipeline Triggers

- **PR Validation (pr.yml):** Runs on pull requests to `main` that modify `packages/**`, `sfdx-project.json`, `package.json`, `scripts/**` or `pr.yml` itself. One run per PR at a time: a new push cancels the run still going, and a label event runs in its own group, so it never cancels a real run.
  - _Quality Gate:_ every Apex test passes and org wide coverage is 90% or more (`glassops test` with `.github/glassops/ci-scratch.yaml`, which sets the 90% minimum).
  - _Security Gate:_ no Critical or High violation from Salesforce Code Analyzer (`npm run scan`), plus `npm run scan:secrets`, the Jest tests and `npm run docs:verify`.
  - _Internal references:_ the `quality-check` job runs the gate's own tests and then `scripts/check-internal-refs.js` over `packages/`, the docs, README and STATUS, and fails the PR on any hit. The generated API pages in `docs/api/oas` are skipped, and a real false positive goes in `scripts/internal-refs-allowlist.json` with its reason.
- **Static Site (site.yml):** builds the static front end in `web/` from the org's allowlisted export, deploys it to the Cloudflare Pages project `ryanbumstead` and is described in section 3.12. It runs when Deploy to Production calls it after its deploy, smoke, docs cache and code cache jobs, on a push to `main` that changes only `web/**` or the workflow, on every pull request that touches `web/**`, the site's components, static resources, digital experience files or the docs, every six hours, and by hand. Every build passes `--prerender`, which opens each page in the runner's Chrome and writes its text into the HTML (ADR-042). A page that fails to render fails the build, and the log names the page. To turn it off, remove the flag.
- **Jira Key (jira-key.yml):** runs on every pull request to `main`, and again when its title or labels change. It fails unless the branch name or the title carries an SPAP key, so the GitHub for Jira app links the pull request to its story. Keys added later by editing a title do not always link, so the key goes in from the first push: a branch such as `feat/SPAP-125-short-name` and a title ending `(SPAP-125)`. A pull request with no story gets the `no-jira` label, and its branch name starts with `no-jira/` so the pre-push hook lets it through. Dependabot pull requests pass without either. The rule and its tests are `scripts/check-jira-key.js` and `scripts/check-jira-key.test.js`.
- **Docs Internal References:** a pull request to `main` that changes only the docs, README or STATUS does not start PR Validation, so this workflow runs the same gate and its tests on its own, with no scratch org.
  - _Site guest access:_ after the full deploy to the scratch org and before the tests, the job assigns `Portfolio_Guest` to the scratch site's guest user, as production's guest already holds it. Guest test classes then never race each other to assign it.
  - _Production check only:_ in scratch mode, after the scratch tests, GlassOps plans the PR's delta against `origin/<base>` and validates it check only against production with `RunRelevantTests` (config `.github/glassops/pr.yaml`, no gate and no PERMIT key), a beta test level that runs only the tests Salesforce picks from the delta and what depends on it. That takes two to three minutes where every local test took about ten. Each changed class and trigger must still reach 75% coverage from those tests. A component or a relevant test that fails only in production stops the PR before the merge. The scratch org run above and the run after the merge still cover every local test. It deploys nothing. GlassOps validates check only by construction and fails the step if production reports anything else. A PR with no metadata change skips it. In fallback mode the fallback step runs this check with `RunLocalTests`, because there it is the only test run the PR gets.
- **Production Deploy (deploy.yml):** Runs on a push to `main` that modifies `packages/**` (both `portfolio-site` and `integration-api`), `sfdx-project.json`, `package.json`, `docs/**` or `.github/glassops/prod.yaml`, or by hand in delta, full or destructive mode. In delta mode GlassOps makes the production deploy (§3.13). A plan job with no environment plans the change first. When the plan holds metadata, the `glassops` job waits in the `glassops-deploy` environment for my Approve click, then GlassOps validates the change check only with `RunLocalTests`, gates it, checks the API reserve, deploys it, verifies that production holds what the plan says and reports. After a deploy the same job draws the Mermaid diagrams, deploys the drawings as a GlassOps exec step, then publishes the Experience Cloud site through `scripts/publish-site.js` as a GlassOps exec step under the deploy's PERMIT and waits on the publish job until it reports Complete, so the smoke that follows checks what was just shipped. A publish that fails or runs past five minutes fails the run. The `deploy` job that follows runs everything that stays outside GlassOps. After the deploy it runs every local test in production through `glassops test`, then the Jest suite on the merged commit. The `events` job then publishes a `Governance_Event__e` through the `publish-event` GlassOps operation, under the operations PERMIT the `glassops` job signed before the deploy (§3.13), which needs no second Approve click, with the run, the commit and, when each run returned a summary, the Apex tests run and passed, org wide Apex coverage, the Jest tests run and passed and the Jest line coverage. The numbers panel shows both coverage figures. A Jest failure is reported in the run and never undoes the deploy. The hand run full and destructive modes publish the site from the `manual` job with the same script, on that job's own login. A failed deploy publishes a Failure event. A push with no metadata change deploys nothing, the drawings included, asks for no approval and publishes nothing. The one exception is a push that changes `prod.yaml`, which asks for my approval to move the deployed tag and still deploys nothing (§3.13). The static site is not rebuilt for it unless `docs/**` changed too.
  - _Live smoke test:_ after a deploy that changed production, the `smoke` job runs the Live Smoke Test workflow below. On a push it waits for the `site` job, so it checks the static site built from that deploy, and a failed site build skips it. The run summary says Passed, Failed or Not run.
  - _Docs cache:_ when the push changed `docs/**`, the `docs-cache` job runs after the deploy job. A docs only push finds no metadata in its delta and deploys nothing first. The job waits 60 seconds, because the GitHub contents API caches for 60, and then runs the `refresh-docs-cache` operation in `prod.yaml` through GlassOps with `op`, under the operations PERMIT signed before the deploy, the same way as the Governance event, with no Approve click. A docs only push has no such PERMIT, because nothing deployed, so the job signs its own with `gate --ops` first. The operation runs `scripts/refresh-cache.js --kind docs` logged in by GlassOps, which runs `scripts/refresh-docs-cache.apex`, waits for the queued job, and fails unless every docs record reads 200 since it started. A failed refresh keeps the last good content on `/docs`.
  - _Code cache:_ when the push changed `packages/`, the `code-cache` job runs after the deploy job, so View source shows the merged code and not the nightly copy. It waits 60 seconds and then runs the `refresh-code-cache` operation the same way. That runs `scripts/refresh-cache.js --kind code`, which runs `scripts/refresh-code-cache.apex` in production. The Apex queues one forced `SourceCacheRefreshJob` over every configured code path (every `Source_File__mdt` path whose key is not `docs`). The script waits for the queued job and fails unless every code file reads 200 since it started. Several source keys can name one file, so the job checks the number of distinct paths. The static site build waits for it and for the docs cache. A failed refresh keeps the last good content.
  - _Destructive mode (by hand only):_ removes from production the components named in a committed manifest folder under `manifest/destructive/` (`destructive_manifest_dir`, holding an empty `package.xml` and a `destructiveChanges.xml`). It refuses any other folder and a `package.xml` that names types, lists what it will delete, runs a check only deploy first and then the real one. It exists for a component deleted in source that no delta will ever carry.
- **Postman Sync (postman-sync.yml):** starts when a Deploy to Production run that a push to `main` started completes with success, and can be run by hand. It checks out the deployed commit, runs `scripts/build-postman-collection.js --check` so a stale collection fails the run, then `scripts/postman-sync.js push`, which needs the `POSTMAN_API_KEY` secret and the `POSTMAN_COLLECTION_UID` repository variable. It is its own workflow, not a job inside deploy.yml, because GitHub issues badges per workflow and the site footer shows its badge. A smoke failure fails the deploy run, so the sync waits for the next good deploy or a run by hand.
- **GlassOps (inside deploy.yml):** the governance CLI that makes the production deploy in delta mode. Its config is `.github/glassops/prod.yaml`, and the image is pinned by digest at `v1.9.0`. The PR check above runs the same image, as do the scheduled operations (`ops.yml`), the preview read (`site-preview.yml`) and the drills (`drill.yml`) with `.github/glassops/pr.yaml`, and its scratch org tests run through `glassops test` with `.github/glassops/ci-scratch.yaml`. After a deploy, the `apex-tests` job runs the production Apex tests with `glassops test` too, and the `jest-tests` job runs Jest beside it. The Apex run needs no PERMIT, because it never deploys. The governance event waits for both, and records a Failure if either job breaks before it reports. It plans from the git tag `glassops/deployed/prod`, validates check only with `RunLocalTests`, gates the result with a signed PERMIT (90% coverage of each changed Apex class, no Code Analyzer finding at severity 2 or worse, a label for a change that deletes metadata, and separation of duties met by the approval on the `glassops-deploy` environment, which also holds the `GLASSOPS_PERMIT_KEY` secret), deploys by quick deploy of that validation when Salesforce allows it, verifies that production holds what the plan says, and reports. §3.13 says how to run it, and [ADR-044](../adr/044-glassops-makes-the-production-deploy.md) records the decision. The earlier shadow workflow, which only validated and wrote a PERMIT after the deploy and deployed nothing, is gone.
- **Live Smoke Test (smoke.yml):** called by Deploy to Production, run on its own once a day at 09:30 UTC (after the 08:00 heartbeat) so a break between deploys is caught, and runnable by hand from the Actions tab. GitHub emails the repository owner when a scheduled run fails. It runs `scripts/live-smoke.js` against the live site, which walks 14 routes including `/governance` and the seven tour stops. Every route must answer 200 and show its key components, with no console error outside a short known list in the script, in Chromium and WebKit at 1400 by 900 and 390 by 844. It is read only: it loads pages, submits no form, clicks nothing and blocks Google Analytics so it never counts as a visitor. A failed row is loaded once more in a fresh context before it counts. A row that fails its first load and passes its second is not hidden: it is listed as a first load warning with its route, engine, size and the first failure, the summary line ends with the count, and the run summary lists each one. A warning does not fail the run. On a failure it fails the run, uploads `smoke.json`, and publishes a `Governance_Event__e` with workflow `smoke` and status Failure through the `publish-event` operation in `.github/glassops/smoke-report.yaml`, signed as `smoke.yml` on `main` even when Deploy to Production calls it. The event lands as a `Pipeline_Run__c` row keyed `smoke:<run id>`. It undoes nothing. A pass writes no row.
- **Prerender Audit (prerender-audit.yml):** by hand only, from the Actions tab, with a number of rounds (default 5). It builds the site from the org, prerenders a copy (ADR-042), and audits the six main pages of both builds on the runner in turns, the plain build on port 8788 and the prerendered copy on 8789, with the first side swapped every round. Lighthouse cannot reach a `pages.dev` preview, because Cloudflare Access gives a service token no cookie, so both sides run on the runner and the difference between them is the measurement. The summary shows median LCP, FCP, CLS and accessibility per page with the change, and the Lighthouse results are kept as an artifact for 30 days. It deploys nothing. Run it locally from `web/` with `node build/prerender-audit.mjs dist --rounds 5`, with `LHCI`, `CHROME_PATH` and `PRERENDER_MODULES` set as the script header says.

### 3.3 Pipeline Strategy: Delta Deployment

To ensure efficiency and avoid hitting Salesforce Metadata API limits, the pipeline utilizes a "Delta Deployment" strategy using sfdx-git-delta.

- **Validation (pr.yml):** creates a one day scratch org and deploys the whole of `packages` to it, then runs every local test through `glassops test`, which fails on a failed test or org wide coverage under 90%. Only when the scratch org cannot be created does it fall back to a delta: the diff between the PR branch and `origin/<base>`, deployed to production as a dry run with `RunLocalTests`, which changes nothing.
- **Production (deploy.yml):** GlassOps plans the diff from the git tag `glassops/deployed/prod`, which marks the last commit a successful deploy put in production, to `HEAD`, so a push of several commits deploys all of them and the changes of a failed deploy ride along with the next one. The tag moves after a deploy, including one that verify then fails, and not after a failed validate, gate or deploy. When the tag is missing, the run plans from where `main` stood before the push (`github.event.before`, with `HEAD~1` only when the event has no earlier commit). It deploys strictly the changed metadata to the Production environment. The hand run full and destructive modes still use raw `sf` commands.
- **Destructive Changes:** The pipeline is configured to respect `destructiveChanges.xml`. If metadata is deleted from the repo, sfdx-git-delta will generate the destructive manifest, and the pipeline will automatically delete those components from the Org during deployment. A delta that only deletes still passes its empty `package.xml`, because the destructive flags need a manifest. A deletion that no delta carries, such as a component removed in a commit whose deploy has already run, goes through the hand run destructive mode in §3.2 with a manifest committed under `manifest/destructive/`.
- **Cross-Platform Compatibility:** The `package.json` scripts use `shx` for shell commands such as mkdir and rm, so they run the same way on both Windows (Local Development) and Ubuntu Linux (GitHub Actions Runners).

### 3.4 Org Persistence

- **Heartbeat (keep-alive.yml):** Runs daily at 08:00 UTC. Since December 2026 it is the `heartbeat` operation in `.github/glassops/heartbeat.yaml`. GlassOps logs in to production as the integration user under an operations PERMIT signed as `keep-alive.yml` on `main`, checks the org Id, and publishes the heartbeat's `Governance_Event__e`. That login and write keep the org active. It no longer checks or unfreezes the admin account, because the integration user could never read the admin's freeze state. A frozen admin shows up as a failed governed deploy or cache refresh, and I unfreeze it in Setup.
- _Purpose:_ Prevents the Developer Edition from being marked inactive and deleted by Salesforce.
- **CI Certificate Expiry (cert-expiry.yml):** runs every Monday at 08:15 UTC and by hand. It reads no secret and logs in nowhere. It fails once `CI_CERT_EXPIRES` is 60 days away or less, so GitHub emails me before every CI login fails at once. After a new certificate, update the date (section 1.1, step 4).

### 3.5 Changing an Operational Setting

Page sizes, rate tiers, the token rate and cap default, circuit breaker limits, form guard limits, source refresh limits, governance freshness windows, AI length bounds, the health check timeout, the roadmap and timeline display counts, the cover letter word range, the Gemini output token limit and temperature, and the home page testimonial minimum are `Portfolio_Setting__mdt` records ([Technical Guide §1.6](./04-Technical-Guide.md#16-operational-settings-portfolio_setting__mdt), [ADR-032](../adr/032-operational-settings-in-custom-metadata.md)).

1. To change a limit, edit the record's **Number Value** in Setup > Custom Metadata Types > Portfolio Setting > Manage Records. It takes effect on the next request, with no deploy. That is true of every limit the org applies at request time. A setting that shapes content the static site reads at build time, such as a display count or the cover letter word range shown on the page, reaches the static site only at its next build (as of 2026-11-02, the site workflow runs after every production deploy and every six hours, or run it by hand).
2. Keep it inside the record's **Min Value** to **Max Value**. A value outside that range is ignored and the code default applies, and so does a cleared value or a deleted record. Its **Description** says what it controls and what is safe. A fraction is dropped (2.75 reads as 2).
3. Commit the same value to the record's file under `packages/portfolio-site/main/default/customMetadata/`. A full mode deploy writes every record in source, and a delta that touches the file writes it too, so a value changed only in Setup can be put back to the shipped one.
4. `Token_Daily_Cap_Default` applies only while `Portfolio_Config__mdt.Token_Daily_Cap__c` is blank. To pause or lower token vending, set the config cap (§4.4).

### 3.6 Changing a Query Definition

A change reaches the site at its next build (section 3.12), and the APIs and request time features on their next request.

The portfolio's content reads (the SAPI lists, the Process API, the API Lab options and nine site classes) are `Query_Definition__mdt` records, one per read, each checked against the query its class holds in code ([Technical Guide §1.7](./04-Technical-Guide.md#17-query-definitions-query_definition__mdt), [ADR-033](../adr/033-queries-in-custom-metadata.md)).

1. A record can only narrow its read. Its filter is added to the class's filter, the smaller row limit applies, and a field outside the class's allowlist, a missing required field, an unknown bind, a weaker access mode or a filter that does not parse makes the class run its own query instead. So a record that seems to change nothing has probably failed a check.
2. Edit the record in Setup > Custom Metadata Types > Query Definition > Manage Records, or in its file under `packages/portfolio-site/main/default/customMetadata/`. Write an optional filter as `(IsDeleted = :hasX OR Field = :x)`, using only the binds the class already supplies.
3. Run `SAPIQueryDefinitionsTest`, `ApiQueryDefinitionsTest` and `SiteQueryDefinitionsTest`. Their validation tests list every record that fails a check, with the reasons. Their ships equal tests fail for any record that differs from its class, so a deliberate change to a shipped record needs the class's default changed to match, which is a code change.
4. Commit the change. A full mode deploy writes every record in source, so a change made only in Setup can be put back.

### 3.7 Site Content I Edit

Everything below shows after the next build, which the site workflow runs after every production deploy and every six hours, and by hand (section 3.12). After a content edit I run the workflow and read the built time the section shows.

- **The title line and the value sentence.** Edit **Hero Line** (the title line under the name) and **Value Sentence** (one sentence on the value delivered) on my Contact. The title line shows on the home page only while it is set. The value sentence is the one outcome sentence under it, and when it is blank the hero shows the built in line `WHY_FALLBACK` in `heroBanner.js`.
- **The proof strip is gone.** The hero shows no "On Salesforce since 2017" or certification count chips. The list `PROOF_POINTS` in `c/pillarData` still exists, and no component reads it, so there is nothing to check each quarter on the home page.
- **A home case study.** The home page shows up to eight `Project__c` rows that have **Home Sort** set and **Verified** ticked (`Is_Verified__c`), lowest Home Sort first: the first four as featured cards and the rest as compact rows under "More work". To add one, create the row with its Home Title (optional), Client Line, Case Tags, headline number and label, Challenge, Solution, Business Value and link, give it a Home Sort and tick Verified. To reorder, change the Home Sort numbers. To retire one, clear its Home Sort. Clear every Home Sort and the section disappears with no empty heading. A row with a Home Sort and no Pillar never appears as a pillar card. The featured flag is not used here and changing it does not move a card. The text reaches production through a script I run, not through CI. A card's number can be computed from a live source (Technical Guide §2.12), which is better than a typed number that goes stale.
- **When home testimonials appear.** Edit **Home testimonials minimum** in Portfolio Setting (§3.5). The home page shows up to three approved testimonials once that many are approved.
- **The cover letter instruction.** Edit **Instruction** on the **Cover Letter** record of the AI Prompt custom metadata type, and commit the same text to `AI_Prompt.Cover_Letter.md-meta.xml`. A blank or missing record falls back to the text in `ContentGenerationController`. The word range is the `Cover_Letter_Min_Words` and `Cover_Letter_Max_Words` settings, and the prompt turns them into a word limit line with the maximum as a hard limit and a fixed five paragraph shape. Keep the line from starting with "Length": the Published `Portfolio_Cover_Letter` template adds its own sentence for a `Length` line, and a changed template needs a new version made in Prompt Builder, not a deploy.
- **A document on `/docs`.** Each listed document is a `Source_File__mdt` record with `Source_Key__c` `docs`, its `Path__c` in the repository, its `Label__c` and its `Sort_Order__c`. The daily source refresh reads it from `main`, and a push that changes `docs/**` refreshes every listed document after the deploy (§3.2), so a changed document shows soon after its merge. A new document needs its record deployed first. The doc key in the address comes from the record name: `docs_sas` gives `sas` and `docs_adr_027` gives `adr-027`. Keep the SAS headings 5.1 to 5.5 as they are, because each pillar page's "Read the design" link uses their slugs.

### 3.8 Owner Emails and Testimonial Approvals

- **A new contact message.** The Lead owner gets one email with the visitor's name, company, email, full message and a link to the Lead. While the Lead has no internal user as its owner, for example while the assignment rule leaves it with the Automated Process user, the email goes to the `Portfolio_Admin` users instead. A Lead rule entry that assigns "Portfolio Website" leads to me, with no template, is optional. With it the in app reply reminders reach me as well.
- **A new testimonial.** It is submitted to the Testimonial Approval process for you, and the request email shows the quote, the author, title, relationship and vibe. Reply with APPROVE, APPROVED or YES on the first line to publish it, or REJECT, REJECTED or NO to keep it off the site, or open the request in Salesforce. Approval sets **Approved** and the testimonial shows on the Salesforce site (on the static site, at its next build). A rejected one stays saved and hidden.
- **A testimonial saved before the hand off.** It was never submitted, so submit it for approval from the record, or tick **Approved** by hand.
- **Who gets the emails.** Both go to a user, never to an address in source. The approval goes to the testimonial's owner, the site's default owner for guest records.

### 3.9 The Postman Collection and the Run in Postman Link

The API Lab and the API reference offer the Process API (PAPI) collection as a download, the static resource `PAPI_Postman_Collection`. It is generated from the v2 spec, `portfolio-papi-v2.yaml`, so it follows the spec and sends `X-API-Version: v2`.

1. Edit the spec and commit it. When a staged file under `packages/integration-api/specs` is YAML, the pre-commit hook runs `scripts/regenerate-spec-outputs.js`. It runs `sync-specs.js`, `generate-api-docs.js` and `build-postman-collection.js`, then stages the files they made, so the collection, the spec copies, the API Lab catalog and the API docs go into the same commit as the spec. lint-staged runs its file groups one after another (`--concurrent false` in the `precommit` script), so Prettier has finished with the spec before the generators read it. Run in parallel, a spec Prettier changed was copied before the change.
2. To regenerate by hand, run `node scripts/regenerate-spec-outputs.js`, or only the collection with `node scripts/build-postman-collection.js`. The converter is the exact dev dependency `openapi-to-postmanv2@6.4.0`, so `npm install` is enough. `package.json` is the one place its version is written: the PR check and the Postman Sync workflow both run `npm ci`, and the builder stops with "Run npm install" when the installed version is not the pinned one. To move to a new converter version, change the pin, regenerate the collection and commit both together.
3. `node scripts/build-postman-collection.js --check` writes nothing and exits 1 when the committed file is stale. The same spec gives the same bytes. The file must never hold a token.
4. `docs/api/postman/portfolio-api.postman_collection.json` is a different collection. It holds both specs, comes from `sync-specs.js` and stays in the repository for the System API. The site offers the generated one.
5. **Run in Postman.** The button shows only while `Portfolio_Setting.Postman_Run_Url` holds an https link on postman.com or getpostman.com. It ships empty, so only the download shows. Fill it in Setup after the public workspace exists, and commit the same value to `Portfolio_Setting.Postman_Run_Url.md-meta.xml`. The Postman Sync workflow pushes the regenerated collection to the workspace after each deploy (section 3.2), so no import by hand is needed.

### 3.10 Setting the API v1 Dates and Retiring v1

API v1 is deprecated and has two dates, both `Portfolio_Setting__mdt` records ([ADR-039](../adr/039-api-v2-and-the-v1-sunset.md)). Both are set in their files: the deprecation date is 2026-10-30 and the sunset date is 2026-11-29, so from that day v1 answers 410 Gone except on the token and health paths.

1. **The records.** `Api_V1_Deprecation_Date` and `Api_V1_Sunset_Date`, in `packages/portfolio-site/main/default/customMetadata/`. Each holds a date in **Text Value** written `yyyy-MM-dd` and read as 00:00 UTC. Leave **Number Value** empty.
2. **What they do.** With the deprecation date set, every v1 response carries a `Deprecation` header. With the sunset date set, every v1 response carries a `Sunset` header, and from 00:00 UTC on that day every v1 call, with or without an `X-API-Version` header, gets 410 with `errorCode` `GONE`, except `POST /papi/auth/token`, `/sapi/health` and `/papi/health`. They keep their deprecation headers and are answered normally, so a client can still get a token and check that the API is up. A value that is not a `yyyy-MM-dd` date reads as empty, and so does an empty one. v2 is never affected. The `Link` header to the v2 reference is sent on v1 either way.
3. **How I set them.** I edit the Text Value in the record's file and deploy the changed record. It is a deploy of one metadata record and needs no code change. After the deploy I call a v1 path and read `Deprecation` and `Sunset` in the response headers, and I call a v2 path and read none. I set the sunset 30 days after the deprecation date.
4. **After the sunset.** The v1 spec files, the `V1_SPECS` list in `scripts/sync-specs.js`, the v1 static resources (`SAPI_Spec`, `PAPI_Spec`, `SAPI_OpenAPI` and `PAPI_OpenAPI`, each with its meta file) and the v1 branch of `OpenApiDocument` are already deleted, and `ProjectCardController` counts the card's API paths from the v2 pair. What is left to clean up is the v1 sunset code in `ApiRequestContext`. Then I delete the two date records, or leave them empty.

### 3.11 Retiring the Old /v1/ URLs

The API is called at versionless URLs, and the old `/v1/` URLs are aliases that reach the same code ([ADR-040](../adr/040-versionless-api-urls.md)). They have their own two dates, separate from the v1 version dates in section 3.10. Both are `Portfolio_Setting__mdt` records and both ship empty, so until I set them an old URL answers as it always did, with a `Link` header that points at the versionless URL and nothing else.

1. **The records.** `Api_V1_Path_Deprecation_Date` and `Api_V1_Path_Sunset_Date`, in `packages/portfolio-site/main/default/customMetadata/`. Each holds a date in **Text Value** written `yyyy-MM-dd` and read as 00:00 UTC. Leave **Number Value** empty.
2. **Before I set a date.** I read the request log for `legacyPath=true` lines (the log line ends with it when a caller used an old URL), so I know who still calls them. Our own callers already use the versionless URLs.
3. **Deprecating.** I set `Api_V1_Path_Deprecation_Date`, deploy the one record, call an old URL and read `Deprecation` and `Link` in the response headers. A versionless URL carries neither.
4. **Retiring.** I set `Api_V1_Path_Sunset_Date` to the day I want, deploy the record and check the same call. From 00:00 UTC on that day an old URL answers 410 `GONE` with the versionless URL in the message, and every version header is accepted, v2 included. `POST /papi/v1/auth/token`, `/papi/v1/health` and `/sapi/v1/health` keep answering, with their dates and `Link`, so a client can still get a token and learn the new URL. A versionless URL is never affected. A date that is not `yyyy-MM-dd` reads as empty.
5. **If a call is both v1 and on an old URL** the response carries the earlier of the two `Deprecation` dates and the earlier of the two `Sunset` dates, and the 410 comes from whichever sunset has passed. The message says which.
6. **After the sunset.** Once the old URLs have answered 410 for as long as I want, I remove them in one change: the `/v1/` `urlMapping` of each handler class (the routers then own every URL, and the exceptions need their routes in `PAPIRouter` and `SAPIRouter` already, which they have), the `LEGACY_SEGMENT` handling and the two path settings in `ApiRequestContext`, the two path date records, and the v1 specs along with the rest of section 3.10 step 4. Then I redeploy and run every test.

#### Switching the versionless URLs off and on

`Api_Versionless_Urls` is a `Portfolio_Setting__mdt` record that ships `On` ([ADR-040](../adr/040-versionless-api-urls.md)). It is the first rollback for a fault in a router or in one of our callers, and it needs no deploy.

1. **Turn it off.** Setup, Custom Metadata Types, Portfolio Setting, Manage Records, `Api_Versionless_Urls`, Edit. Set **Text Value** to `Off` and save. Only `Off` turns it off. Blank, a typo or a missing record read as `On`.
2. **Check it took effect.** Call `GET /services/apexrest/papi/health` and expect 404 with the message "Versionless URLs are switched off. Use /services/apexrest/papi/v1/health." Call `/services/apexrest/papi/v1/health` and expect 200 with no `canonical` Link. Open the API Lab and read the curl examples: they show `/v1/` URLs. The Lab reads the value through a cacheable call, so a page that was already open can need a reload.
3. **What changes while Off.** The routers answer 404, our callers use the `/v1/` URLs, the old URLs send no `canonical` Link, and the path dates (section 3.11 above) do not apply, so no old URL answers 410. The version rules of section 3.10 are unchanged.
4. **The smoke script fails while Off.** `scripts/api-smoke.sh` calls versionless URLs, so it fails on its routes until the switch is `On` again. That is expected.
5. **Turn it back on.** Set **Text Value** to `On`, save, and repeat the check: `/services/apexrest/papi/health` answers 200.
6. **What else Off does.** `ApiRequestContext` also returns to the request handling main had before the versionless URLs (the `/v1/` path lists, the old AI tier check, the old endpoint segment and the old log line). The token and both health checks stay out of the 410 as before.
7. **When Off is not enough.** The switch does not cover the new classes and permission set entries merely existing. For a fault there I revert the code change.
8. **Cleanup.** The switch and the old logic are temporary. After the v1 sunset on 2026-11-29, once the versionless URLs have run cleanly, I remove the switch, the old logic in `ApiRequestContext` (marked REMOVE WITH THE SWITCH) and their tests in one change.

### 3.12 The Static Site: Workflow, Secrets and Kill Switches

The static front end ([ADR-041](../adr/041-headless-static-front-end-on-cloudflare-pages.md)) is built and deployed by `site.yml`. It has served `ryanbumstead.com` since the cutover on 2026-11-09 ([cutover runbook](./cutover-runbook.md)). Every `*.pages.dev` address is behind Cloudflare Access.

**The workflow.**

- **Triggers.** See section 3.2. A pull request deploys a preview under `pr-<number>`, runs the live smoke test against it, and writes the preview address and Lighthouse medians to the job summary. A run on `main` deploys to the Pages production branch.
- **Lighthouse.** Eight routes (the home page, `/resume`, `/skills`, `/api-lab`, `/business-architecture`, `/nonprofit-solutions`, `/glassops` and `/governance`), three mobile runs each, with Google Analytics, Tag Manager and the Cloudflare Web Analytics beacon blocked so audits never count as visits. On a pull request it audits the same build on the runner through `wrangler pages dev`, because every `*.ryanbumstead.pages.dev` address is behind Cloudflare Access and Access gives a service token no cookie. Strict service token authentication is on and this Zero Trust organization cannot turn it off. Accessibility under 100 on any route fails the pull request. Performance and LCP there are the runner's numbers and only report. On `main` it audits `https://ryanbumstead.com` after the deploy, which gives Cloudflare's numbers.
- **GitHub secrets it reads.** `SFDX_JWT_KEY` and `SFDX_CLIENT_ID` (the existing JWT app), `SFDX_SITE_BUILD_USERNAME` (the build user, `site-build@ryanbumstead.com`), `CLOUDFLARE_PAGES_TOKEN` (else `CLOUDFLARE_API_TOKEN`) and `SITE_DENYLIST` (comma separated terms the leak scan refuses). With no build user secret the build uses the sample fixtures and says so. With no Pages token the deploy is skipped and says so. The leak scan fails a real data build when `SITE_DENYLIST` is missing.
- **After the build.** It publishes a `Governance_Event__e` for the workflow `site` on success or failure, and the Delivery checklist's "Static site build green" row reads it.
- **No older version over a newer one.** Right before it publishes, a build on `main` reads the commit the live home page was built from (`web/build/check-newest.mjs`). When that commit is newer, the build does not publish, and the job summary names the live commit. A build of the same commit or a newer one publishes as before. When the live commit cannot be read, the build publishes and the log says why. If an older deploy is held back this way, any org data it changed shows after the next site build. The schedule runs one every six hours, and I can start one by hand.
- **Going back on purpose.** Revert the change on `main`. The revert is a newer commit, so it publishes. Running an old workflow run again does not bring an old version back. For a quick fix, roll back to an earlier deployment in the Cloudflare dashboard, then revert on `main` before the next build, because that build publishes `main` again.
- **A failed build.** The Pages project keeps serving the last good deployment. Read the job summary, fix the cause and run the workflow by hand.

**The Cloudflare project.** The Pages project `ryanbumstead` holds the Functions' secrets, each as the Secret type: `SF_INSTANCE_URL`, `SF_CLIENT_ID`, `SF_CLIENT_SECRET`, `IP_HASH_SALT` and `TURNSTILE_SECRET`. `web/wrangler.toml` sets `pages_build_output_dir`, so Cloudflare treats that file as the source of truth for plain variables (Pages Functions Wrangler configuration documentation, https://developers.cloudflare.com/pages/functions/wrangler-configuration/, read 2026-11-04). A text variable added only in the dashboard is gone after the next deploy. That happened to the five switches on 2026-11-04, and the production `*.pages.dev` address read all five as `live` until the file carried them. So the five feature switches below and the optional `PRODUCTION_HOSTS` (a comma list that replaces the default production hosts `ryanbumstead.pages.dev`, `ryanbumstead.com` and `www.ryanbumstead.com`) go in `[vars]` in that file, and nothing secret ever does. `TURNSTILE_SITE_KEY` is a GitHub variable that the build reads. The API Lab recording step in `site.yml` reads the GitHub secrets `SITE_EDGE_INSTANCE_URL`, `SITE_EDGE_CLIENT_ID`, `SITE_EDGE_CLIENT_SECRET` and `SITE_EDGE_IP_HASH_SALT`, and never runs on a pull request. The rate limit is a zone rule made at cutover (cutover runbook, section 0.3).

**Flipping a kill switch.** Each feature has a variable that is `live` or `recorded`: `FEATURE_CONTACT`, `FEATURE_TESTIMONIAL`, `FEATURE_COVER_LETTER`, `FEATURE_API_LAB` and `FEATURE_LIVE_READS`. Production is decided by the request host, and on a production host a switch that is not set reads as `live`. The production hosts are `ryanbumstead.com` and `www.ryanbumstead.com`, set by `PRODUCTION_HOSTS` in the same file. Any other host is always `recorded`, whatever its variables say, and that includes `ryanbumstead.pages.dev`, which the WAF rate limit on the zone cannot cover.

1. **Change it.** On a branch, set the switch under `[vars]` in `web/wrangler.toml` to `recorded` (or back to `live`) and open a pull request. The test in `web/test/functions.test.mjs` fails if a switch goes missing or a secret lands in the file.
2. **Make it take effect.** Merge it. A push to `main` that changes `web/` runs `site.yml`, which deploys. A variable applies to the next deployment, not to the running one (Cloudflare Pages bindings documentation, https://developers.cloudflare.com/pages/functions/bindings/, read 2026-11-03), so nothing changes until that deploy finishes.
3. **Check it.** Open `/api/features` on the site and read the five values. Then load the page: a `recorded` form shows a short paused note with my profile links, the cover letter shows a labelled sample, the API Lab shows build time responses or says none are in this build, and the live readings show the build snapshot only.
4. **When to flip.** `FEATURE_CONTACT` and `FEATURE_TESTIMONIAL` when the forms are abused or Salesforce is down. `FEATURE_COVER_LETTER` when Agentforce and Gemini are both out and I do not want the template to stand in. `FEATURE_API_LAB` and `FEATURE_LIVE_READS` when the org's daily API request quota (shown in the footer) runs low. A switch changes nothing in Salesforce.
5. **If the Salesforce answer is no.** The open licensing question in ADR-041 may end with every feature on `recorded`. Set all five to `recorded` in the file and merge. The pages stay up from the last build.

**The Ask bubble and `/ask`.** The bubble ([Technical Guide §2.28](./04-Technical-Guide.md#228-the-ask-bubble-c-ask-bubble-and-ask)) is on. Its switch works the other way from the five above: it is off unless it reads `live`, and it is always off on a host that is not a production host. `GET /ask` says on only when the switch is `live` on a production host and every secret and the binding below are present. Missing any one, it says off, and a question gets the contact page fallback without any call to Salesforce. These are every name `/ask` reads.

| Name                                                                             | Kind                            | Default                                                                                                                                 | Production needs it              |
| :------------------------------------------------------------------------------- | :------------------------------ | :-------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------- |
| `SF_AGENT_DOMAIN`, `SF_AGENT_CLIENT_ID`, `SF_AGENT_CLIENT_SECRET`, `SF_AGENT_ID` | Secret, in the Pages project    | None. The My Domain URL, the agent's External Client App key and secret, and the agent's BotDefinition Id                               | Yes, before the switch goes live |
| `IP_HASH_SALT`, `TURNSTILE_SECRET`                                               | Secret, in the Pages project    | None. The same two the contact form uses                                                                                                | Yes                              |
| `ASK_DB`                                                                         | Database binding                | None. The function makes its tables on first use                                                                                        | Yes                              |
| `FEATURE_ASK`                                                                    | `[vars]` in `web/wrangler.toml` | Reads `live`. Only `live`, in any case and with spaces trimmed, turns it on, and only on a production host. A missing line reads as off | `live` while Ask is on           |
| `ASK_VISITOR_DAILY`, `ASK_SITE_DAILY`, `ASK_TURNS_PER_SESSION`                   | `[vars]` in `web/wrangler.toml` | 15 questions per visitor a day, 200 for the site a day, 8 per chat. A value that is not a whole number above 0 reads as the default     | No                               |
| `PRODUCTION_HOSTS`                                                               | `[vars]` in `web/wrangler.toml` | Shared with the other switches (above)                                                                                                  | No                               |
| `ASK_API_HOST`                                                                   | `[vars]`                        | `https://api.salesforce.com`, used only when the token answer names no API host                                                         | No                               |
| `TURNSTILE_VERIFY_URL`                                                           | `[vars]`                        | The Turnstile verify address. A seam for tests                                                                                          | Never set it                     |

`TURNSTILE_SITE_KEY`, the public widget key, is read by the build and not by the function. Turning Ask on took four things: the agent active with its agent user (ADR-036), the Cloudflare database named in `web/wrangler.toml` as the `ASK_DB` binding, the four `SF_AGENT_*` secrets, and `FEATURE_ASK = "live"` under `[vars]` in `web/wrangler.toml`. `GET /ask` on the site answers `{"state":"on"}` only when all four are in place. To turn Ask off, set the line to `FEATURE_ASK = "off"` on a branch and merge it. To turn it back on, set it to `live` again and merge.

**The agent's External Client App.** It is not in source (ADR-036), so this is how I made it. It is named Portfolio Agent and uses the client credentials flow, run as the site's edge user and pre authorized through the `Portfolio_Site_Edge` permission set. Its scopes are `api`, `chatbot_api` and `sfap_api`, and it issues JWT based access tokens. The Agent API needs that last setting. Without it the token call still answers 200 with a token that is not a JWT, which is what my first try returned on 2026-12-09, so check the token's format and not only the status. `SF_AGENT_CLIENT_ID` and `SF_AGENT_CLIENT_SECRET` are its consumer key and secret. It needs no certificate.

**Cleaning up old deployments.** See the cutover runbook, step 6. Pages keeps every deployment reachable by its own address, so old builds need deleting on a schedule.

### 3.13 Operating the GlassOps Production Deploy

GlassOps makes the production deploy in delta mode. These are the notes for running it.

- **Approve each merge that changes metadata.** A push to `main` that changes metadata starts the plan job, and then the `glassops` job waits in the `glassops-deploy` environment. Open the run, choose Review deployments, tick `glassops-deploy` and Approve. Nothing reaches production until I do, and a run waiting for its approval holds the `deploy-production` queue, so later pushes wait behind it until it is approved or rejected. That click is what satisfies the separation of duties rule in `.github/glassops/prod.yaml`. A push that changes no metadata, such as a docs only push, asks for no approval, unless `prod.yaml` has changed since the deployed tag. Its plan finds nothing to deploy, so the drawings do not deploy either, and an edited diagram shows its source until the next governed deploy. The cache refresh jobs after it run as before.
- **When a deploy fails.** Read the run first and see which of validate, gate, deploy or verify stopped it. A failed validate, gate or deploy leaves the `glassops/deployed/prod` tag where it was, so the next merge to `main`, or a hand run of Deploy to Production in delta mode, plans from the tag again and picks the change up together with anything merged since. There is nothing to undo first. If the cause is in the code, fix it in a new commit. If it is the Deployment Settings error in §4.1, change that setting and run delta by hand. A deploy that verify fails is different. Production changed, so the tag moved, and the next run does not redeploy those components. Fix forward with a new commit, or use full mode if the change must go out again as it is.
- **Approve a policy change.** A merge that changes `prod.yaml` and no metadata waits at the same `glassops-deploy` click. The plan job's summary says only the policy changed. After I approve, the gate judges the change by the new `prod.yaml` and by the one at the tag, signs a PERMIT of kind `policy`, and the tag moves to the merge commit. Nothing reaches production, no test runs and no Governance event is written. The PERMIT still goes to the `governance-evidence` release. If I reject it or the gate denies it, the tag stays, and the next push that starts the workflow asks again. A change to a workflow file alone never asks.
- **Reading the PERMIT.** The run summary from the report step and the step log list each rule and its outcome. The PERMIT is a signed record of the gate's decision, tied to the config file by its hash and valid for two hours. Each changed Apex class must have 90% coverage or more, the Code Analyzer must find nothing at severity 2 or worse, a change that deletes metadata must carry its label, and separation of duties must be satisfied. Only an allow lets the deploy start. A deny, a PERMIT that fails its signature check or one past its two hours stops the run before the deploy, and the log names the rule. The gate signs the PERMIT with Sigstore under the GitHub identity of `deploy.yml` on `main` (`policy.permit` in `prod.yaml`, and `id-token: write` on the `glassops` job), and checks its own signature before it writes the PERMIT. If the gate stops with exit 2 on signing, nothing deploys. To go back to HMAC, set `policy.permit.signing` to `hmac` and remove `identity`, `issuer` and `repository`, then merge. The `GLASSOPS_PERMIT_KEY` secret is still in the environment for that.
- **Deleting metadata.** A pull request that deletes a component needs the label `deploy:destructive`, or the gate denies the deploy on `destructive_needs_label`. Add it after the checks have started on the last push, because a label from before the last push does not count. If I forget, the deploy is denied and nothing changes: add the label to the merged pull request and run the workflow again. The gate reads the labels of the pull request behind the commit it deploys. So if another merge landed in between, that newer pull request is the one that needs the label, because its deploy now carries the delete. The hand run `destructive` mode does not go through the gate, so it needs no label.
- **When the Code Analyzer stops a run.** The `glassops` job runs the analyzer before validate and prints its counts. A finding at severity 2 or worse is a deny on `analyzer_max_severity`, and the pull request's own scan should have caught it. An analyzer that did not finish stops the job with "The Code Analyzer did not finish" before anything is validated, because the gate would skip the rule without a result. Read the line that starts with `analyze:` for the engine that failed, then run the job again.
- **The API smoke.** Verify ends by running `scripts/verify-smoke.js`, which asks `/papi/health` for an answer with no token and expects the API's own 401. It tries four times. When it fails, the deploy is already in production and the tag has moved, but the site is not published and the agent is not released. Check the API by hand with `node scripts/verify-smoke.js`, fix forward, and let the next run publish.
- **A session that was not revoked.** After each command GlassOps ends its Salesforce session, and logs `skipped revoke` with a warning when Salesforce refuses. That happened once in about 80 sessions, in run 50521061483, with an HTTP 400. The two cache jobs run side by side as the same user, and there both ended their sessions in the same instant. Runs where they ended a few seconds apart were fine. I take it as a collision inside Salesforce, which I can't prove, because the answer's text was not logged. The command had already finished and the session expires on its own, so it needs no action. If it shows up in a job that ran alone, that explanation is wrong and it is worth another look.
- **Checking a PERMIT with cosign.** The Pack the Evidence step runs `glassops evidence pack` after every governed run, deny or allow, and writes the PERMIT and each step result to `.glassops/evidence/<run>/`, where `<run>` is the run id, with `-<attempt>` from the second attempt on. Publish the Evidence copies `<run>-permit.payload.json` (the signed bytes), `<run>-permit.sigstore.json` (the bundle) and `<run>-index.json` (every packed file with its sha256) to the `governance-evidence` release. To check one, download the payload and the bundle and run `cosign verify-blob --bundle <run>-permit.sigstore.json --certificate-identity https://github.com/rdbumstead/salesforce-platform-architect-portfolio/.github/workflows/deploy.yml@refs/heads/main --certificate-oidc-issuer https://token.actions.githubusercontent.com <run>-permit.payload.json`. It prints `Verified OK`, and it refuses a changed byte or another workflow or branch. Runs from before the move to `v1.5.0` have no payload or bundle file.
- **Reading the verify result.** After the deploy, GlassOps checks production against the plan. A pass means production holds what the plan says. A fail means the deploy reported success but production does not match. Verify also fails on any other real deploy to production inside the deploy window, because the `deploy-production` queue means there should be none, so a failure may name a deploy I did not expect. Treat a verify failure as a failed deploy, do not trust the green deploy step alone, read the components the log lists, and remember the tag has already moved.
- **The API reserve.** Between the gate and the deploy, the `glassops` job stops the run when the daily API reserve for the public site is reached, and production does not change. Run Deploy to Production by hand in delta mode later, once the reserve has room. Every GlassOps deploy runs every local test, so it uses API calls.
- **Signing before production changes.** A deploy run needs two PERMITs: one for the deploy and one for the three operations that follow it, the Governance event and both cache refreshes. The `glassops` job signs both after my Approve click and before the deploy. The operations PERMIT comes first, and the deploy gate checks it and denies when it is missing, does not verify or would expire first. So a Sigstore outage stops the run before production changes, and it can no longer leave production ahead of the event and the caches, as it did on December 11, 2026. Each gate waits up to 25 minutes for the log itself (`policy.permit.sign_wait` in `prod.yaml`). `scripts/sign-retry.js` around it never stops a running gate, it starts it again while its 30 minute limit lasts, so a long outage holds a run for about an hour before it stops. The operations PERMIT lasts eight hours (`policy.operations.ttl`) so it outlives the deploy PERMIT and the later jobs, and `op` refuses it in any other run. When signing fails, `gate.json` keeps what cosign printed (`gate.sign_output`). Rerun the whole workflow once the log answers. Nothing needs undoing.
- **The tag.** `git ls-remote --tags origin glassops/deployed/prod` shows the commit of the last deploy GlassOps made. The runner pushes it after a deploy, including one that verify fails, and after a policy PERMIT moved it with nothing deployed. The tag matters twice. The deploy plans from it, and with `policy.prior_policy` on in `prod.yaml`, the policy at the tag also judges any deploy that changes the policy. The three tag pushes in `deploy.yml` go through `scripts/push-tag.js`. With the `TAG_PUSH_KEY` secret set on the `glassops-deploy` environment, it pushes over SSH with that deploy key, so only a job I approved can move the tags. Without it, it pushes with the job's own token. The Deployed tags ruleset covers `glassops/deployed/*` and `agent/deployed/*` and lets only deploy keys move them. A ruleset on this repository can't let the job token through, because GitHub allows that bypass only for repositories an organization owns, which is why the key exists. Until the ruleset is Active, nothing locks the tags.
- **Locking the tag.** Once, in this order, so no deploy is left unable to push:
  1. Make a key pair on my own machine with `ssh-keygen -t ed25519 -N "" -C "deployed tags" -f tag-push-key`.
  2. In Settings, Deploy keys, add `tag-push-key.pub` titled Deployed tags, with Allow write access ticked.
  3. In Settings, Environments, `glassops-deploy`, add the secret `TAG_PUSH_KEY` holding the whole of `tag-push-key`. Then delete both files.
  4. In Settings, Rules, Rulesets, open Deployed tags and set Enforcement to Active.
  5. The next deploy's Push the Deployed Tag step says "Pushing glassops/deployed/prod with the deploy key", and `git ls-remote --tags origin glassops/deployed/prod` shows its commit. If the step says it used the job token, the secret is missing, and the ruleset refuses the push.
- **Repairing the tag.** I move it by hand only when it points at the wrong commit, for example when a deploy stopped partway or a rollback means the next plan must start from an older commit. While the Deployed tags ruleset is Active it refuses my own push too, so the repair is a short detour:
  1. If the ruleset is Active, set its Enforcement to Disabled.
  2. Run `git tag -f glassops/deployed/prod <commit>` and then `git push --force origin refs/tags/glassops/deployed/prod`.
  3. Set Enforcement back to Active straight away.
  4. Check the tag with `git ls-remote --tags origin glassops/deployed/prod` and record the move and its reason in the next pull request.

  The next delta run plans from the commit I chose, and its `prod.yaml` is the policy that judges the next policy change, so I pick a commit whose policy I trust.

- **Rotating the deploy key.** In this order, so no deploy runs with a secret that matches no key:
  1. Make a new key pair with `ssh-keygen -t ed25519 -N "" -C "deployed tags" -f tag-push-key-2`. In PowerShell, write `ssh-keygen --% -t ed25519 ...` instead, because PowerShell can drop the empty `""` passphrase.
  2. Add it as a write deploy key with `gh repo deploy-key add tag-push-key-2.pub -R rdbumstead/salesforce-platform-architect-portfolio --allow-write --title "Deployed tags 2"`.
  3. Overwrite the secret with `Get-Content tag-push-key-2 -Raw | gh secret set TAG_PUSH_KEY --env glassops-deploy -R rdbumstead/salesforce-platform-architect-portfolio`.
  4. In Settings, Deploy keys, delete the old key. Then delete both new key files.

  The ruleset needs no change, because its bypass is every deploy key, not one key.

- **If the deploy key leaks.**
  1. In Settings, Deploy keys, delete the leaked key at once. From then on it can move nothing.
  2. Do rotation steps 1 to 3 to add a new key and overwrite the secret. Between steps 1 and 2 a deploy still succeeds but its tag push is refused, so the tag stays put and the next deploy plans those changes again from the old tag. Nothing is lost.
  3. Check that no tag moved while the key was out. Run `git fetch --force origin "refs/tags/glassops/deployed/*:refs/tags/glassops/deployed/*" "refs/tags/agent/deployed/*:refs/tags/agent/deployed/*"`, then compare each tag's commit with the commit of the last successful Deploy to Production run. If one moved without a deploy, put it back with Repairing the tag above. With `prior_policy` on, a moved `glassops/deployed/prod` changes which policy judges the next policy change, so this check matters.

  Two rules keep the lock working. This stays the only deploy key with write access, because any write deploy key passes the ruleset. And I never just delete `TAG_PUSH_KEY` while the ruleset is Active, because `push-tag.js` then falls back to the job token, which the ruleset refuses, so every tag push would fail.

- **Loosening a production rule.** With `policy.prior_policy` on, a deploy that changes `prod.yaml` has to pass both the new policy and the policy at the tag. Tightening a rule takes effect with the merge that carries it. Loosening one takes a merge of its own first, and there is no override:
  1. Put the edit to `prod.yaml` in its own pull request and merge it. It carries no metadata, so nothing the old rules check can fail it, apart from a rule that checks every run, such as a blackout or a window.
  2. Approve the run. A policy PERMIT moves the tag to the merge, and the looser rule applies from the next deploy.
  3. Ship the change that needed the looser rule.

  An edit to `prod.yaml` in a pull request that also changes `packages/` still works, and then it has to pass the old rules as well. Turning `prior_policy` off works the same way, and the commit that turns it off is judged once by the old policy. After that a policy only change can no longer get a policy PERMIT, so the policy step in `deploy.yml` has to go with it. The PERMIT records `gate.prior_policy`, the tag commit it judged against and the `policy.prior` check, or a denial named `prior.<rule>`. My Approve click stays the only approval, and no override is recorded because none exists. If a broken rule blocks every deploy, so no compliant change can carry the fix, the way out is Repairing the tag above, onto a commit whose policy I trust. The next PERMIT then names a prior policy commit that differs from the last deploy's, which shows the move.

- **Break glass.** The hand run `full` mode deploys every package, and the hand run `destructive` mode deletes the components named under `manifest/destructive/` (§3.2). Both use raw `sf` commands and skip the plan, gate and PERMIT. They run in the `manual` job, which waits in the `glassops-deploy` environment for the same Approve click and takes runs from `main` only. Use `full` when production has drifted from source or a delta cannot carry the change, and `destructive` for a component deleted in source whose deploy has already run. Use delta for every normal change. Neither mode moves the tag.

### 3.14 Moving From Developer to Engineer and Retiring the Developer Value

The public focuses are Engineer, Architect and Consultant ([ADR-009 amendment](../adr/009-granular-resume-data-model.md#amendment-2026-11-18-the-public-focuses-are-engineer-architect-and-consultant)). `Persona_Tag__c` on `Experience_Highlight__c` and on `Skill__c` is a restricted multi select picklist, so a record can only be saved with a value that is active, and it keeps working only while it carries values the code still asks for. This runbook is the order of the steps after the focus change merges. Do not reorder them.

**Why the order matters.** After the change, the resume and the API no longer ask for Developer. A record tagged only Developer then belongs to no focus. A restricted picklist refuses an inactive value when a record is saved with it, so Developer cannot be deactivated while any record or test still writes it. The code moved the seed data and the tests that wrote Developer to Engineer first, so the data is the last thing that holds it.

1. **Replace Developer with Engineer on every highlight and skill, right before the code merges.**
   - Before it runs, save a before file of record Ids, public keys and tag values, with no item text, kept outside the repository. Confirm the org Id of the target first.
   - Write each record once. The token Developer becomes Engineer, and every other tag stays. A record that already carries Engineer ends with one Engineer. Run it in a scratch org first and compare the tags before and after.
   - Do not run it earlier than the merge. Until the code ships, the live site still asks for Developer, so the Developer resume would come back empty. The retag of Admin only records and the Consultant tags add values and are safe at any time.
   - Read back: a count of highlights and of skills whose `Persona_Tag__c` includes Developer is 0, and a count of those whose tags include Engineer equals the before file's Developer count, plus any that already carried Engineer. Spot check three records against the before file.
   - In the same write, copy `Developer_Sort_Order__c` into `Engineer_Sort_Order__c` on every highlight that carries Developer, so each one keeps its place under the Engineer focus even if its lock is ever unticked. Read back: for every highlight in the before file, `Engineer_Sort_Order__c` equals the before file's `Developer_Sort_Order__c`, and a count of highlights where the two differ is 0.
2. **Check the live site.** After the deploy and the site build finish, open `/resume` and `/skills` for all three focuses and confirm each shows content, Engineer included. Call a v1 route with `persona=Developer` and confirm it still answers, now with the Engineer highlights.
3. **Deactivate Developer on both fields.** Only when step 1's read back is clean and step 2 has passed.
   - Deactivate the value on `Experience_Highlight__c.Persona_Tag__c` and on `Skill__c.Persona_Tag__c`. Either use Setup, or set the Developer value to inactive in both field files and deploy them. A deactivated value stays on any record that holds it and is no longer offered or accepted on a save.
   - Read back with a describe of each field: Developer is listed as inactive and Engineer, Architect, Consultant and Admin are active. Then run `ApiLabOptionsControllerTest`, `ResumeControllerTest` and `SAPIExperienceHighlightTest` in a scratch org with the same change. `ApiLabOptionsControllerTest` asserts that Developer is still active, so that assertion changes in the same pull request as the deactivation, and any test that writes Developer fails at that point.
4. **Remove the Developer leftovers in code, in a small follow up change.** They do no harm until then.
   - In `Sync_Experience_Highlight_Sort_Orders`, remove the Developer branch (`Check_Developer_Persona` and `Sync_Developer_Sort`, with the connectors that point at them) and the `Developer_Sort_Order__c` term in the first filled sort formula.
   - In `ResumeController` and in the query definition `ResumeController_Highlights`, remove `Developer_Sort_Order__c` from the field list. Change both together, because the record may only ask for fields the class allows.
   - The API keeps reading `developer` as Engineer, so a caller of v1 keeps working. Remove that alias only as a deliberate change to the API contract.
   - `Developer_Sort_Order__c` itself stays until I decide to delete the field. Deleting it also means removing it from the layout and from the two permission sets that grant it.
   - Read back: a deployed flow has no Developer branch (a Tooling query on the flow's metadata), the resume and the Apex tests above still pass, and the live resume shows the three focuses.

Steps 3 and 4 shipped together in one change on 2026-11-18, after the live check passed. Developer is inactive on both fields and the code leftovers are gone.

### 3.15 Running a Governance Drill

A drill is a rehearsal of the gate saying no. It runs against a scratch org, or against no org when the rule reads only the change. It deploys nothing, and it leaves one `Denied` row that the `/governance` page lists ([ADR-045](../adr/045-governance-evidence-model.md)).

- **Before.** The workflow `drill.yml` exists only on `main`, so a drill can be run once the Governance change is deployed. Check that the Dev Hub has a scratch org left for the day and that the API reserve has room (`node scripts/api-reserve.js --target-org spap-portfolio --need-scratch-org`). On my machine production is the alias `spap-portfolio`. The workflow logs in as `portfolio`, which is a different org locally. The workflow checks both itself and stops when either is short. The `code-analysis` and `deleted-metadata` drills make no scratch org, so for them neither matters.
- **Make the branch.** Create a short lived `drill/<name>` branch from `main` with one deliberate fault for the drill you want. For `failing-test` add a failing Apex test. For `low-coverage` add an Apex class that its test covers only in part, enough to take the org under 75%. For `no-approval` change no code, since the drill job runs without the `glassops-deploy` environment and so has no approval. For `code-analysis` change a comment in one Apex class, so the plan is not empty. The finding itself is `drills/code-analysis/DrillFinding.cls`, a class kept wrong on purpose outside every package, where only this drill scans. For `deleted-metadata` delete one Apex class that has no test of its own. Push the branch. Never open a pull request from it and never merge it.
- **Run it.** In the Actions tab choose Governance Drill, pick the `drill/*` branch, then the drill (`failing-test`, `low-coverage`, `no-approval`, `code-analysis` or `deleted-metadata`) and Run workflow. A run from any other branch stops at its first step. Nothing in it waits for an approval. It uses a throwaway signing key made in the job, so the production PERMIT key is never exposed.
- **What passing looks like.** The run is green. Its log shows `gate` ending in exit 1 and `allow false`, the rule under test among the failed checks (`validate_passed`, `coverage_min`, `separation_of_duties`, `analyzer_max_severity` or `destructive_needs_label`), and no check starting with `evidence.`. The step Publish the Deny prints the deny id. The scratch org, if the drill made one, is deleted, and the run keeps `permit.json` as an artifact. A run that fails means the deny did not happen for the right reason: the gate allowed the change, errored, or denied for a missing fact. Fix the drill and run it again, and never count a failed run as evidence.
- **After.** Tag the drill's commit before deleting the branch, because `/governance` links to that commit as evidence and a commit on no branch or tag can eventually be cleaned up. Use `git tag drill-evidence/<name> <commit>`, push the tag, then delete the branch. The three drills of 2026-11-22 UTC are kept this way as `drill-evidence/failing-test`, `drill-evidence/low-coverage` and `drill-evidence/no-approval`. Open `/governance` and check the drill is listed as Denied with its failed check. On the static site it shows after the next site build. A drill row is stored with workflow `drill`, is never counted as a governed deploy and does not enter the Delivery success rate.
- **Retention.** The handler keeps the newest 60 rows per workflow, so the drills are pruned like any other row. Governed deploy rows, the deploy rows with a permit id, are kept apart up to the newest 200. The running totals of governed deploys and of production deploy runs are never pruned.
- **Cost.** One scratch org of the Dev Hub's daily six and a share of the production API reserve. If the scratch org was not deleted, the run warns, and the org expires after one day.

### 3.16 The Governed Site Publish

`ops.yml` publishes the site on production as a GlassOps operation (`.github/glassops/ops.yaml`). The gate signs a PERMIT that records the operation and its `site` param, and `op publish-site` runs `scripts/publish-site.js` only under that PERMIT.

- **How it signs.** The gate signs the PERMIT with Sigstore as `ops.yml` on `main`, the same way as the heartbeat, so the job holds no PERMIT key. Only the gate gets the sign in token. `scripts/sign-retry.js --label ops --total 1800` reruns the gate through a Sigstore outage for up to 30 minutes, and the gate runs before the publish, so a wait that runs out leaves production as it was. Each failed try is kept in the `signing-tries-ops-<attempt>` artifact.

- **When it runs.** On a push to `main` that changes `ops.yml` or `ops.yaml`, by hand from the Actions tab (Governed Operations, Run workflow, site `Portfolio`), and at 15:17 UTC on the 6th of each month. The schedule sits off the top of the hour because GitHub drops the most scheduled runs there, and the 15:00 UTC run on December 5, 2026 never started. Every run waits for my approval on `glassops-deploy`, which takes runs from `main` only. It shares the `deploy-production` queue, so it never runs during a deploy, and an unapproved run holds up the deploys behind it until I approve or reject it.
- **What passing looks like.** The run is green. Its log shows gate exit 0 with `allow true`, `permit` passing with a Sigstore signature, the param `site=Portfolio`, `default_branch`, `tree` and `config_commit` passing, `separation_of_duties` passing by the reviewed config, and op exit 0. The artifact `glassops-ops-evidence` keeps the PERMIT and the results for 90 days.
- **Not counted.** A publish is not a deploy, so it adds no row to `Pipeline_Run__c` and does not change the governed deploy total.

### 3.17 Checking a Release After the Merge

After a merge I run a read only check of what it started instead of working it out by hand. It takes a merge SHA or a Deploy to Production run id and prints pass, fail, unknown or not applicable for each line, with the evidence and where it came from, then one verdict.

- **Run it.** `npm run release:verify -- <merge sha or run id>`, or `node scripts/verify-release.js <merge sha or run id>`. Add `--json` for one JSON document and `--attempt 1` to read every run as it stood at its first attempt, which matters after a rerun. The exit code is 0 for pass, 1 for fail and 2 for unknown.
- **What it reads.** Every push run the merge started and the jobs of the deploy run. The evidence release files for the run (permit, gate, validate and verify). The deploy id with `CheckOnly` false, read back from production. The changed Apex and Lightning web component files, compared with production. The `Pipeline_Run__c` row, line by line: status, PERMIT, approver, gate checks and tests. The governed total. The site build and publish, and the live page, which must be built from the merge or a later commit.
- **Not applicable.** A merge whose changed paths do not match the deploy filter correctly starts no deploy. Its deploy lines read not applicable and give the paths filter as the reason.
- **Unknown is not a pass.** An unreadable answer, an outcome it does not recognise, an expired login or an alias that points at another org all read unknown. Metadata of other types is not compared, so a deploy that changed it needs the deploy's own component list as cover, and the line says so.
- **Limits.** It only reads. It confirms the org Id first (`--expect-org-id`, production by default), runs the API reserve check before the first query and uses about six Salesforce API requests for one deploy. The alias defaults to `spap-portfolio` and `--target-org` changes it. It never touches an approval gate, and it does not judge whether page copy is true. Its tests run on saved responses in `scripts/fixtures/verify-release`, and `--record <file>` saves a new set with the org Id, emails and tokens removed.

### 3.18 Refreshing the Repository Copy the Ask Agent Reads

The Ask agent answers questions about GlassOps, my pipeline, my releases and my architecture decisions from a copy of my two public repositories, not from GitHub at run time. The copy is the static resource `Portfolio_Repo_Facts`, so only text I chose reaches the agent.

- **Refresh it.** I run `node scripts/repo-facts.js --write`. A `GITHUB_TOKEN` is optional and only raises the rate limit. The script reads each repository's default branch head, the opening of its README (and for GlassOps the first paragraph of its Status section, because the opening is only a tagline), its latest final release and, for the portfolio, the title and decision of each ADR. It takes nothing from issues, pull requests or comments, and it leaves out ADR 043 on purpose.
- **Review the diff.** The file is JSON, so the diff in the pull request shows every changed sentence. I read it as text the public agent may repeat, and I drop an entry I would not say myself.
- **Ship it.** I commit the file in a pull request like any other change. The agent only sees it after the deploy, and it tells the visitor the date the copy was read.

## 4. Disaster Recovery

### 4.1 Scenario: Deployment Failure

If Apex classes fail with "You can bypass this error by allowing deployments with Apex jobs in the Deployment Settings page in Setup", nothing is wrong with the code. A scheduled job (`Cache Cleanup Daily` or one of the four `Integration Cache Refresh` jobs) depends on a changed class. Tick "Allow deployments of components when corresponding Apex jobs are pending or in progress" in Setup > Deployment Settings ([Technical Guide](./04-Technical-Guide.md) deployment prerequisite 13), then run Deploy to Production by hand in delta mode. The deploy is atomic, so the failed attempt changed nothing, and when the deploy itself failed the `glassops/deployed/prod` tag did not move, so the next delta run plans the same change again (§3.13). For any other failure:

1. Fix the cause in a new commit on `main`, or revert the commit that broke it. The next merge or a hand run in delta mode deploys that together with anything the failed run left behind.
2. If GlassOps itself cannot run, use the hand run full or destructive mode as the break glass path (§3.13).
3. Verify site health: the deploy's `smoke` job runs the Live Smoke Test on its own (§3.2). After a publish, or to check again, run Live Smoke Test by hand from the Actions tab and read its summary.

### 4.2 Scenario: Security Misconfiguration (Guest User)

- **Symptom:** PMD Scan or Health Check fails due to "Guest User Open Access".
- **Mitigation:**
  1. **Immediate Rollback:** Revert the guest permission set `Portfolio_Guest` (`packages/portfolio-site/main/default/permissionsets/Portfolio_Guest.permissionset-meta.xml`) to the previous commit. It must grant only what [Technical Guide §1.4, prerequisite 6](./04-Technical-Guide.md#14-system-api-security-the-twin-pattern) lists: class access to the twelve site controllers (including `ContactFormController` and `SourceController`), the token endpoint `PAPIAuthToken`, the two routers `PAPIRouter` and `SAPIRouter` (they answer the guest 401 and hold no data) and the spec endpoint `OpenApiDocument`, read on the six portfolio objects, create and read on `Testimonial__c`, read on `UserExternalCredential`, and the `Portfolio_API_Auth`, `Portfolio_API_Token_Auth` and `Gemini_Auth` principals. Never a GitHub or Jira principal, and never Contact, Account or Lead access.
  2. **If unsure:** redeploy the `main` branch version of `Portfolio_Guest` to the affected org, then read the grants back (`SELECT SobjectType, PermissionsRead, PermissionsCreate FROM ObjectPermissions WHERE Parent.Name = 'Portfolio_Guest'`, and the same for `SetupEntityAccess`) and compare them with prerequisite 6. Do not plan on deleting the permission set first: it is assigned to the guest user, and whether the platform allows deleting an assigned permission set has not been tested here.

### 4.3 Scenario: GitHub Rate Limit Exhaustion

- Visitors never call GitHub. `GitHubCacheRefreshJob` refreshes `Github_Cache__c` every 15 minutes, and a failed refresh (429, 500 or a timeout) inserts nothing, so the changelog keeps showing the last good list with its age. Three failures in a row open the `github` breaker for 30 minutes, and refreshes are skipped until it closes.

### 4.4 Scenario: Token Vending Abuse

- **Symptom:** spike in `API_Access_Request__c` records, `429`/`503` responses from `/papi/auth/token`, or Developer Edition API request usage trending toward the 15,000/day limit (Setup → System Overview).
- **Immediate mitigation:**
  1. Deactivate the **Portfolio API** External Client App (see §1.2). All issued tokens die.
  2. Lower `Token_Daily_Cap__c` on the `Ryan_Bumstead` `Portfolio_Config__mdt` record (when blank, the `Token_Daily_Cap_Default` setting applies, 50 as shipped) or set it to 0 to pause vending: `TokenExchangeService.dailyCap` reads it and a cap of 0 answers every token request with 503.
- **Reading the audit trail:** `API_Access_Request__c` rows (one per token attempt) and the daily cap count are readable by users holding `Portfolio_Admin`, which grants read and View All on `API_Access_Request__c` and `API_Rate_Window__c` and read on their fields. Without it the fields are not readable, so reports and SOQL fail.
- **Recovery:** rotate the secret (§1.2), review the audit rows (`Email__c`, `Source_IP__c`, `Outcome__c`, `Channel__c`) for the offending email/IP, reactivate the app, restore the cap.
- **Per-caller limits already in place:** 15 token requests per minute per email and source IP, and the PAPI tier limits (`RateWindowLimiter`, [ADR-025](../adr/025-papi-fan-out-throttling-capacity-planning.md#amendment-2026-10-21)).
- **Why this is enough:** tokens run as the integration user, whose only permissions are read-only on public portfolio data. The asset at risk is the API quota, not the data.

### 4.5 Scenario: Contact Form Abuse

- **Symptom:** unwanted Leads with `LeadSource` "Portfolio Website", or auto-responses to addresses nobody typed in.
- **Mitigation:** on the Lead, run "Block sender" (email or domain), from desktop or the mobile app. The sender's next message is thanked and dropped. Add a Keyword row to `Submission_Block__c` for a phrase. Deactivate a row (`Active__c`) to undo a block.
- **Already in place:** the honeypot, the 3 second minimum, one auto-response per address in 24 hours, and at most 20 messages in 24 hours ([Technical Guide §2.16](./04-Technical-Guide.md#216-contact-form-and-submission-guard)).
- **On the static site:** the form is also guarded by Turnstile and a per hash rate limit, and the `FEATURE_CONTACT` switch (section 3.12) turns the form off with a one line change to `web/wrangler.toml` and a merge, without touching Salesforce. A block row of type IP Hash blocks a visitor by the hash of their address, and a person blocked that way is dropped silently like any other block.
- **Lost messages:** check the `Contact_Form_Failure__c` tab. A row there is a message that failed to save, with the reason.

## 5. Observability & Monitoring

### 5.1 Quota Monitoring (Designed)

The design was a scheduled job that read a Gemini usage counter from a Platform Cache partition (`local.AIMetrics`) and emailed me above a threshold. **Nothing of it is built:** the org has no Platform Cache partition, and no class keeps such a counter. What exists today:

- The Gemini API key's own limits for Gemini 2.5 Flash, as recorded on 2026-10-20 (AI Studio): 5 requests per minute and 20 requests per day. Read the current figures before relying on them. Past them, `/papi/ai/generate` falls back to the local template for cover letters and answers 503 `ALL_PROVIDERS_UNAVAILABLE` otherwise.
- The `papi-ai` rate tier, 10 requests per minute (`RateWindowLimiter`). The site cover letter has its own bucket, `papi-ai:site-cover-letter`, shared by every site visitor. `/papi/ai/generate` keys by session, and every evaluator token is the same session, so evaluators share one bucket too.
- The footer's "AI requests today" line (`FooterController.getSystemSnapshot`), the sum of today's `papi-ai` counts. It counts requests, not Gemini calls.
- The audit object `API_Access_Request__c` for evaluator token requests.
- Setup → System Overview for the org's daily API request usage (15,000 per day in Developer Edition).
- The footer's Storage group and its panel, read from one stored snapshot (`Storage_Snapshot__c`). `StorageSnapshotJob` refreshes it from the 15 minute integration scheduler when it is older than the `Storage_Snapshot_Hours` setting (1 to 24). If the row is missing, no snapshot has been stored yet, and scheduling `IntegrationCacheRefreshScheduler.scheduleAll()` as the admin starts it. The data by area is an estimate (record counts times 2 KB) and Setup holds the exact figures ([Technical Guide §2.23](./04-Technical-Guide.md#223-storage-snapshot-and-site-usage)).
- The `Site_Usage_History` report type and the "Site usage, last 30 days" report in Portfolio Owner Reports show each site's origin and cache bandwidth and request time by day. Whether the LWR site's traffic appears there, or counts toward the Developer Edition's 500 MB a day, is open. On 2026-10-27 the LWR site showed no rows. "Site traffic today" in the footer is off (`Footer_Site_Traffic_Visible` is 0).

### 5.2 Logging

- **Where logs go.** Apex logs through `PortfolioLog` (one line per API request: path, status, correlation id, elapsed time). With Nebula Logger installed, the lines are Nebula log entries tagged `portfolio`. Without it, they are ordinary debug logs, visible only while a trace flag is set.
- **Nebula is optional and I install it myself.** Install its unlocked, no-namespace package in production by hand. No deploy installs or needs it, and removing it changes nothing but where the lines land.
- **Retention.** Set Nebula's log retention to 2 days, to protect the Developer Edition's 5 MB of data storage.
- **What is never logged:** a request or response body, a header value, a token or a query string ([Technical Guide §1.5](./04-Technical-Guide.md#15-logging-nebula-logger-optional)).
- **Finding the detail behind a 500.** A caller who reports a 500 quotes the correlation id in its message. The detail is one line, `api error correlationId=<id> type=<exception type> message=<the first 200 characters>`, written by `ApiRequestContext.serverError`. The same id is the `correlationId` of the request's log line. A callout failure in the API Lab logs `api lab call failed` with the path and the exception type, and the visitor reads only that the Lab could not reach the API.
- **Failures at the edge.** Each failure in a Pages Function writes one JSON line with the route, an error code, the status and the request id, and nothing about the visitor (`web/functions/_lib/log.js`). Pages stores no log, so watch with `npx wrangler pages deployment tail --project-name ryanbumstead --format json` while you reproduce the problem. `TURNSTILE_FAILED` with status 400 means that visitor's person check failed. `TURNSTILE_UNCONFIGURED` means `TURNSTILE_SECRET` is missing, and the cover letter, the token request and both forms refuse everyone until it is set. `KV_READ_FAILED` or `KV_WRITE_FAILED` on the `budget` route means the shared budget record is unreachable, and each isolate counts on its own until it is back.

### 5.3 The Production API Budget

The production org is a Developer Edition org, and it has two daily caps that CI and the public site share.

- **API requests:** 15,000 a day (`DailyApiRequests`). Salesforce describes the count as the requests of the previous 24 hours. On 2026-11-14 it came back in full by about 00:00 UTC. Past the cap the org answers HTTP 403 with the error code `REQUEST_LIMIT_EXCEEDED` and the message "TotalRequests Limit exceeded", and every call fails until the count drops.
- **Scratch orgs:** 6 created a day (`DailyScratchOrgs`) and 3 active at once (`ActiveScratchOrgs`). The production org is the Dev Hub, so every scratch org a pull request makes counts here.

On 2026-11-14 a day of pull request pushes spent the API cap. Every preview build exported from production, and while the cap was spent the contact form, the testimonial form, the cover letter, the API Lab and the live footer readings all failed.

**The reserve.** 40 percent of the daily cap is kept for the public site. A CI job that calls production runs `node scripts/api-reserve.js` first. Below the reserve it prints "API reserve reached: ... The public site keeps the rest.", exits 2 and writes `ok=false` to the job outputs, and the job skips its production steps instead of failing. With `--need-scratch-org` it also stops when no scratch org is left. Exit 3 means the limits could not be read. A pull request preview builds from the fixtures unless it changes the export, the build or the snapshot, which `node scripts/export-needs-production.js` decides from the changed files.

**What each job costs.** `node scripts/api-reading.js` reads the same count at the end of a job and only reports. It never stops or fails a job. The PR scratch job and the GlassOps shadow job read again before they finish and pass the reserve check's count with `--since`, so their summary says how many requests the run used. In a deploy, `scripts/publish-site.js` and `scripts/publish-event.js` each take one reading after their own work, on the login GlassOps gave them, and keep their own exit codes. The publish line covers the deploy, the drawings and the publish after the reserve check, and the event line covers the Apex tests in production. The count is a rolling 24 hours, so requests from a day ago drop out while a job runs. A used figure can read low, or below zero in a quiet job. Compare jobs over a few days, not one run. Each reading costs one request.

**What fails soft for visitors.** The Pages Functions keep a ceiling on what visitors spend (`web/functions/_lib/budget.js`):

- When the org refuses a call for its cap, new calls pause for 15 minutes, then one call tries again.
- When an org answer carries the `Sforce-Limit-Info` header and its used count is at 95 percent of the cap, new visitor calls stop for the rest of the UTC day. That keeps the last 5 percent for me to deploy and recover.
- Visitor calls are counted, and past 35 percent of the cap in a UTC day new ones stop.

A stopped call never shows an error page. The contact and testimonial forms show "This is resting for now because the site has used most of its Salesforce allowance for today. Try again later." The cover letter is written at the edge by the template letter (`web/functions/_lib/tailor/edge-letter.js`), from the public, verified items of the resume snapshot the build bundles into the cover letter function, and its attempts say why. It must pass the same letter and grounding checks as a model letter, including the blocklist, so the Pages project needs `SITE_DENYLIST` as a Secret. With no snapshot, no denylist or a letter that fails a check, the cover letter shows the saved sample letter instead. The API Lab answers from its recorded calls, and the footer shows its last recorded readings.

Without KV each Pages isolate keeps its own count. To share one count across isolates, create a KV namespace and bind it as `API_BUDGET` in `web/wrangler.toml`. The settings `API_VISITOR_STOP_SHARE`, `API_VISITOR_DAILY_SHARE`, `API_DAILY_MAX` and `API_BUDGET_PAUSE_MINUTES` change the figures above.

**Reading the limits.**

- `sf org list limits --target-org spap-portfolio` lists every limit with its maximum and what is left. It is one API request.
- Every REST API response carries `Sforce-Limit-Info: api-usage=<used>/<max>`. A `/services/data` call shows it. An Apex REST error answer from the site actions did not carry it when I checked in November 2026.
- Setup, System Overview shows the day's API usage without spending a request.
- Before a session with several pushes, read the limits first, batch changes into fewer pushes, and merge one pull request at a time.

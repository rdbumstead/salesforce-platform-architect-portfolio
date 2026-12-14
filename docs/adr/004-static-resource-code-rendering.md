# ADR-004: Static Resource Code Rendering

> Later built another way: the source is read from GitHub into an org cache, not from a static resource. See the [amendment](#amendment-2026-10-23-source-from-github-cached-in-the-org) below.

## Status

- **Decision:** Accepted
- **Build:** [Live](../../packages/portfolio-site/main/default/lwc/codeViewer), also [Source_Cache\_\_c](../../packages/portfolio-site/main/default/objects/Source_Cache__c)

Amended 2026-10-23 (see the amendment below): built, with the source read from GitHub into an org cache, not from a static resource. Originally Accepted.

## Context

Requirement to display raw source code without triggering GitHub API rate limits.

## Decision

Perform client-side fetches of code stored in Static Resources.

## Rationale

Decouples code visualization from external API availability and prevents 429 errors during high traffic.

## Alternatives considered

The decision: how the code viewer gets its source files without sending GitHub rate limits to a page view. I chose to read each file from GitHub into an org cache, once a day at most. My original plan, in the Decision above, was static resources.

| Option                              | Why not                                                                                                                                                   |
| :---------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Static resources that hold the code | A packaged copy goes stale with every commit and needs a deploy to refresh. The cache always shows `main` as of the last daily read, with its fetch time. |

## Implications

Code snippets must be packaged and deployed as part of the Salesforce metadata.

## Amendment (2026-10-23): source from GitHub, cached in the org

**As built.** The code is not packaged into static resources. Each showcase component (the API Lab, the skills graph, the Pillar A data model, the Pillar B decision matrix, the resume builder and the Delivery roadmap) has a View source button. It opens a dialog with the component's JavaScript, HTML and main Apex class, highlighted by the shared Prism module (`c/prismHighlighter`), with a link to each file on GitHub.

- **Files:** listed in `Source_File__mdt` records, so they can change without a code change.
- **Fetch:** `SourceCacheRefreshJob` reads each file from GitHub through the `GitHub_API` Named Credential at most once a day per file, into `Source_Cache__c`, an admin only object. `IntegrationCacheRefreshScheduler` enqueues it on its existing schedule only when a file is due. The documents on `/docs` are also read again after a push that changes them ([ADR-007 amendment of 2026-10-24](007-github-api-server-side-caching.md#amendment-2026-10-24-the-docs-refresh-after-a-push)).
- **Read:** visitors read only the cache, through `SourceController.getSourceFiles`. No visitor request calls GitHub, which keeps the original goal of this ADR: no GitHub rate limit or outage reaches a page view.
- **Why not static resources:** a packaged copy goes stale with every commit and would need a deploy to refresh. The cache always shows `main` as of the last daily read, with its fetch time.

Details are in the Technical Guide section 2.14.

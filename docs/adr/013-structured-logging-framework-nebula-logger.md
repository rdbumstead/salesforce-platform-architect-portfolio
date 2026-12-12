# ADR-013: Structured Logging Framework (Nebula Logger)

## Status

- **Decision:** Accepted
- **Build:** [Live](../../packages/integration-api/main/default/classes/PortfolioLog.cls)

Accepted. Amended 2026-10-21 (see below).

## Context

Requirement for persistent logs even during Apex transaction rollbacks.

## Decision

Adopt the Nebula Logger open-source framework.

## Rationale

Uses Platform Events for decoupled log persistence and provides a unified adapter for LWC and Apex.

## Alternatives considered

The decision: how the site keeps logs through a rolled back transaction. I chose Nebula Logger, installed by hand behind the `PortfolioLog` seam.

| Option                              | Why not                                                                                                        |
| :---------------------------------- | :------------------------------------------------------------------------------------------------------------- |
| Plain `System.debug` and debug logs | They are kept only while a trace flag is on and cannot be reported on.                                         |
| My own logger writing a log record  | The insert rolls back with the failed transaction unless I rebuild the platform event path Nebula already has. |

## Implications

Requires a strict 2-day retention policy to manage storage limits in Developer Edition.

## Amendment (2026-10-21): an optional install behind a seam

**Nebula Logger is an optional dependency I install, reached through a seam** (my decision, 2026-10-21).

- I install Nebula Logger's unlocked, no-namespace package in production by hand. It is not in source, CI and scratch orgs run without it, and no source file names a Nebula type.
- `PortfolioLog` is the seam. It looks up Nebula's `System.Callable` entry point, `CallableLogger`, at run time with `Type.forName` (with or without the `Nebula` namespace) and sends each line through its `newEntry` action with the tag `portfolio`. When Nebula is absent, or the call fails, the line goes to `System.debug`, and a logging failure never reaches the caller.
- Every API request writes one line, `api request path=<path> status=<status> correlationId=<id> elapsedMs=<ms>`, through `RequestUtil.logRequest`, after the response is written (`ApiRequestContext`). The path loses its query string, and no body, header value or token is logged. The site cover letter writes the same line with the path `aura:ApiLabController.generateCoverLetter`.
- Retention stays 2 days, as my setting in Nebula once it is installed.

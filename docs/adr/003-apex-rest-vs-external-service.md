# ADR-003: Apex REST vs. External Service

## Status

- **Decision:** Accepted
- **Build:** [Live](../../packages/integration-api/main/default/classes/SAPIRouter.cls), also [SAPIRouterTest](../../packages/integration-api/main/default/classes/SAPIRouterTest.cls)

## Context

Need for a System API layer without incurring external hosting or middleware licensing costs.

## Decision

Implement Native Apex REST endpoints.

## Rationale

Simulates enterprise middleware patterns while operating entirely within the Salesforce Developer Edition budget.

## Alternatives considered

The decision: where the System API layer runs. I chose native Apex REST endpoints.

| Option                                                                | Why not                                                                                                                                                                                                                                                     |
| :-------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A middleware or hosted API layer outside Salesforce, such as MuleSoft | It brings external hosting or middleware licensing costs. Apex REST simulates enterprise middleware patterns and stays inside the Developer Edition budget. Salesforce's External Services feature makes outbound calls, so it could not host a System API. |

## Implications

Integration logic is handled on-platform, consuming Apex CPU and Governor limits.

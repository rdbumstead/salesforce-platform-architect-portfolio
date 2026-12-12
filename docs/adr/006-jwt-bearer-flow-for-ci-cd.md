# ADR-006: JWT Bearer Flow for CI/CD

## Status

- **Decision:** Accepted
- **Build:** [Live](../../.github/workflows/deploy.yml)

## Context

Requirement for a headless, automated deployment pipeline.

## Decision

Implement JWT Bearer Flow authentication for GitHub Actions.

## Rationale

Enables zero-touch, secure deployment without requiring manual credential rotation or login prompts.

## Alternatives considered

The decision: how GitHub Actions signs in to the org. I chose the JWT bearer flow.

| Option                         | Why not                                                                                                            |
| :----------------------------- | :----------------------------------------------------------------------------------------------------------------- |
| An auth URL stored as a secret | It holds a long lived refresh token tied to my user session, which is revoked when my password or session changes. |
| The username and password flow | It needs my password and security token in CI, and multi-factor sign in blocks it.                                 |

## Implications

Requires a 4096-bit RSA certificate and a strictly managed Connected App.

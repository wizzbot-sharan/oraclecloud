Status: DRAFT

# ADR-036: Keep dashboard sessions without application expiry

## Context
The owner wants persistent sessions and manual removal of accounts from the database.

## Decision
Do not add an application session timeout yet. Check active account, role, and mapping on sensitive requests; document manual revocation and password rotation in the Stage 5 runbook.

## Alternatives
Short sessions, enforced reauthentication, MFA.

## Consequences
Lost sessions may remain usable and token invalidation is not instantaneous. This requires verification against the selected Auth configuration.

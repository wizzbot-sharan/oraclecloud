Status: DRAFT

# ADR-008: Pause one blocked application and continue

## Context
One client's flow may present CAPTCHA, an unreadable field, or a form mismatch.

## Decision
Log a specific blocker, pause that client application, and process the next client. Do not solve CAPTCHA in the first release.

## Alternatives
Abort the entire job or guess how to complete the blocked form.

## Consequences
The system needs per-client progress and a manual review queue. Blocker and retry states are designed in Stage 2.

Status: DRAFT

# ADR-021: Separate application identity from attempts

## Context
Browser retries must not create duplicate client applications.

## Decision
Keep one application record per client and canonical posting. Store fill attempts, blockers, form-map versions, approvals, and eventual submission evidence separately with audit events.

## Alternatives
Create a new application row on every retry or store only the latest result.

## Consequences
Retries are traceable and duplicate checks have one stable identity. Exact submission proof is still open.

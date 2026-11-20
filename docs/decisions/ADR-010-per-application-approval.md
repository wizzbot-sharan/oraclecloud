Status: DRAFT

# ADR-010: Approve each final submission separately

## Context
Lifting the global dry-run gate could enable a large number of client applications.

## Decision
Require a separate approval for every client application. Stage 5 defines this as the mapped CA or developer Apply click after required-answer review; it can occur while the global gate is closed. Submission requires both that approval and the gate being open.

## Alternatives
Approve a whole job batch or auto-submit all resolved applications.

## Consequences
Review workload may be high at target scale. See [ADR-045](ADR-045-manual-phase-triggers-and-apply-queue.md) for queue behavior. The global gate remains independent.

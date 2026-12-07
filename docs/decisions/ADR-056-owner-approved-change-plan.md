Status: DRAFT

# ADR-056: Plan and approve each named change set before coding

**Status note:** The database provider recorded in the original context is superseded by [ADR-064](ADR-064-aws-postgres-runtime.md). The owner-approval policy remains in force; Railway database connectivity is deferred.

## Context
The owner wants to see options and the recommended approach before any edit or new decision. Local and Railway work share one Supabase database, and browser actions can affect Oracle applications.

## Decision
Before coding or configuration changes, state the outcome, choices, recommendation, exact affected files/data/actions, acceptance criteria, checks, and pause/rollback path. Browser/data plans name their test or selected real-data scope and submission-gate state. Record owner approval in the task file; stop for new approval when scope expands.

## Alternatives
Broad approval for an entire milestone or permission for each individual file edit.

## Consequences
The owner can review concrete work before mutation. Added review pauses may slow progress; an approved change set can include several related edits.

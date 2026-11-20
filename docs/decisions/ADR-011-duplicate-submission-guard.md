Status: DRAFT

# ADR-011: Guard against duplicate submissions

## Context
The same Oracle job can appear at different URLs or be linked to many clients. Some clients may have applied outside this system.

## Decision
Allow at most one submitted application per client and Oracle job ID. Flag known outside submissions for review.

## Alternatives
Use URL alone as the duplicate key or permit repeated submissions.

## Consequences
The system needs a canonical Oracle job ID and submission status. Unknown outside submissions remain a gap.

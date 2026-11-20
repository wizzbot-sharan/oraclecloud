Status: DRAFT

# ADR-028: Use the owner's 0.80 AI cutoff

## Context
The owner wants Claude answers with confidence above 0.80 to appear resolved during initial reviewed runs.

## Decision
Mark an AI answer `resolved` when reported confidence is strictly greater than 0.80, it has a supporting client/resume reference, and it fits the current field and choices. Otherwise mark it `unresolved`. Tag the source `AI`.

## Alternatives
Require human approval per AI answer or use a higher numeric threshold.

## Consequences
The score is a workflow cutoff, not calibrated accuracy. Dashboard approval before fill and the dry-run gate contain initial risk.

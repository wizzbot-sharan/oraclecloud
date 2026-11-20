Status: DRAFT

# ADR-030: CA corrections update the current bank answer

## Context
The existing question bank stores one current row for each client and exact question label.

## Decision
When a CA corrects an answer, upsert the current client-specific bank value and mark `source='manual'`. Record the edit actor and time in the application audit trail.

## Alternatives
Keep all bank versions or leave corrections only in an application record.

## Consequences
Future matching can reuse the correction. The prior answer text is not preserved in the bank by this decision.

Status: DRAFT

# ADR-027: Batch Claude resolution by candidate

## Context
Multiple scanned postings may have unresolved required questions for the same candidate.

## Decision
Send a candidate's data and batched unresolved questions across postings in candidate-wise calls, keyed by posting and question ID. Include field type and available choices; omit full job pages and DOM. Split oversized batches when necessary.

## Alternatives
One call per question or one call per posting with repeated candidate context.

## Consequences
Candidate context is reused, but output mapping and request-size limits must be checked. Prompt data contains PII and needs Stage 4 controls.

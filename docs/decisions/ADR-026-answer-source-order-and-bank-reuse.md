Status: DRAFT

# ADR-026: Resolve from facts, then verified bank, then Claude

## Context
Client data, a daily parsed resume, and a verified client-specific question bank already exist.

## Decision
Use current resume and client facts first, compatible verified bank answers next, and Claude only for remaining required questions. Match bank answers by same client and question meaning, then validate against the current field and choices. Existing `ai` and `manual` bank rows are verified under the owner's process.

## Alternatives
Call Claude for all questions or reuse bank text without checking form compatibility.

## Consequences
Fewer model calls and consistent reuse. The bank's `source` field does not identify who verified unchanged answers; that gap remains tracked separately.

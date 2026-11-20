Status: DRAFT

# ADR-014: Parsed resume wins overlapping data conflicts

## Context
The resume parse is refreshed daily and may disagree with profile or additional-info fields.

## Decision
For the same semantic field present in `resume_parsed`, use its value as the final value. Use other approved client data for fields absent from the parse; missing or invalid values remain unresolved. The Zoho `company_email` is a distinct application identity, not a conflicting personal/resume email.

## Alternatives
Always prefer profile tables or send every conflict to manual review.

## Consequences
Resolution must record which source supplied each answer. The parsing pipeline's accuracy becomes important; Stage 3 defines validation and evaluation.

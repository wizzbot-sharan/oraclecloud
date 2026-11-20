Status: DRAFT

# ADR-022: Keep local captures and reference upstream resumes

## Context
Local dry-run review needs page captures, while resumes already have upstream references and parsed records.

## Decision
Keep local-run captures on the laptop for now. Reference upstream resumes for uploads and use `resume_parsed` for structured answers; do not copy resumes by default. Private Supabase Storage is proposed for production captures.

## Alternatives
Put every artifact and resume in Postgres or copy every resume into new storage immediately.

## Consequences
Local PII protection and upload reliability still need verification. Stage 4 selected private production Supabase Storage and manual retention in [ADR-037](ADR-037-artifact-storage-and-manual-retention.md), superseding the proposal here.

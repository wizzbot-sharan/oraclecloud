Status: DRAFT

# ADR-037: Capture every page and retain until manual deletion

**Status note:** Supabase remains the planned production capture-storage provider. The structured application database is now AWS PostgreSQL per [ADR-064](ADR-064-aws-postgres-runtime.md); this ADR's references to Supabase for structured data are historical.

## Context
The owner wants screenshots for every application and currently prefers no automatic expiry.

## Decision
Keep local captures in a private laptop folder outside the repo; keep structured data in Supabase. Use a private Supabase Storage bucket for production captures, with scoped access and Postgres references. Capture every page on all fills; review initial dry runs manually. Owner deletes artifacts manually.

## Alternatives
Short automatic retention, capture only failures, or store all captures in Postgres.

## Consequences
PII accumulates indefinitely until deletion. Access-control and deletion proofs are required before production; video/trace defaults remain OPEN.

Status: DRAFT

# ADR-018: Use pg-boss on Supabase Postgres

## Context
Scan, resolution, sync, and fill work need durable background processing. Redis adds another datastore.

## Decision
Use pg-boss on Supabase Postgres with a persistent direct or session-mode connection and conservative pool sizing. Queue payloads carry identifiers rather than client PII.

## Alternatives
BullMQ with Redis or its newer PostgreSQL backend.

## Consequences
Operations stay on one datastore, but queue activity and connections share Supabase capacity. Reassess with measured throughput.

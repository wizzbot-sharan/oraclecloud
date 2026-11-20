Status: DRAFT

# ADR-013: Synchronize upstream client and CA data

## Context
Client and CA assignments already come from separate APIs and are upserted locally.

## Decision
A triggered sync reads active client IDs, fetches each `client` and `additional_information` object, validates and upserts the matching existing tables, and refreshes CA mapping. Record source time and per-client errors. Upstream remains the source of truth.

## Alternatives
Edit local copies directly or fetch all client details on every application.

## Consequences
Sync failures and stale records must be visible. API access security is tracked in `docs/SECURITY_ISSUES.md`.

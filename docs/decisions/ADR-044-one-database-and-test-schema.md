Status: DRAFT

# ADR-044: Use one Supabase database with an isolated test schema

## Context
The owner will create and maintain one database and allows selected real client records in local dry runs.

## Decision
Local and Railway runtimes use the same Supabase database. Automated tests write only to a dedicated test schema through a restricted role; real local dry runs use explicitly selected working records with submission blocked.

## Alternatives
Separate staging project/database or tests against working tables.

## Consequences
No staging safety net exists. Test-role and schema isolation need proof; selected local runs can still affect real workflow state.

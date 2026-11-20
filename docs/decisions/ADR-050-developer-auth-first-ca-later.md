Status: DRAFT

# ADR-050: Build developer review before CA dashboard access

## Context
The first end-to-end investigation is local and developer-operated; CA views are later.

## Decision
Use one manually created Supabase Auth developer email/password account and a restricted application role record. Implement CA-scoped views and Apply access after the local pipeline is reliable.

## Alternatives
Build all CA workflows first or store a developer password in an application table.

## Consequences
The first dashboard serves only the developer. Future shared CA password risk remains recorded in ADR-035.

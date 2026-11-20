Status: DRAFT

# ADR-040: Scope dashboard data server-side

## Context
CAs should see mapped clients; developers need cross-CA views. The CA roster and mapping come from external APIs.

## Decision
Sync roster and mappings server-side. Resolve roles and client access on the server/database path, not from browser parameters. Audit developer cross-client access and answer edits/approvals without sensitive content.

## Alternatives
Client-side filters or a single unrestricted dashboard role.

## Consequences
Mapping sync and authorization tests are required. The shared CA password still prevents trustworthy human attribution.

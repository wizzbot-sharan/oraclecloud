Status: DRAFT

# ADR-019: Advance postings independently

## Context
Waiting for every URL to scan would let one blocked posting delay all answer resolution.

## Decision
A posting advances to client answer resolution after its own scan is verified. Filling remains controlled by review and dry-run rules.

## Alternatives
Global scan-all, then resolve-all, then fill-all barriers.

## Consequences
Progress is per posting and per client. Queue scheduling must respect scan verification and approval dependencies.

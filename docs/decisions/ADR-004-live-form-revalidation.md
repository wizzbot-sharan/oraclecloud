Status: DRAFT

# ADR-004: Revalidate the live form during filling

## Context
Oracle forms can differ by candidate history, previous answers, or employer configuration. The observed DOM may change.

## Decision
Use the saved form map as a guide, then inspect the live form for each client before filling. Handle prefilled details and a returning-candidate last-name prompt. Pause on a material mismatch.

## Alternatives
Replay saved DOM identifiers without checking or fully rediscover every form for every client.

## Consequences
Reuse reduces repeated work while live checks reduce wrong-field fills. Exact mismatch rules are designed in Stage 2.

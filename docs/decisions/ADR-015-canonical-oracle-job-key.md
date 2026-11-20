Status: DRAFT

# ADR-015: Canonical Oracle posting key

## Context
The same posting can appear as `/requisitions/preview/{id}` or `/job/{id}` with different language, site codes, and tracking parameters.

## Decision
Use normalized tenant host plus requisition ID as the posting key; keep every original URL. Remove default port and ignore route aliases, language, site code, trailing slash, and query strings for identity.

## Alternatives
Key by raw URL or requisition ID alone.

## Consequences
The same posting is scanned and submitted once per client. Unknown URL patterns must pause for review instead of being guessed.

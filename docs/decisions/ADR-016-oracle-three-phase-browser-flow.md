Status: DRAFT

# ADR-016: Oracle login, scan, and fill phases

## Context
Scanning and filling share Oracle email, OTP, and returning-candidate entry steps.

## Decision
Define `login_phase` to hand off to `scan_phase` or `fill_phase`. Implement the observed Oracle paths first; do not build a universal login engine in this release.

## Alternatives
Duplicate entry logic or implement all possible site login methods now.

## Consequences
Entry changes are localized. Other platforms and account-password flows require later scope decisions.

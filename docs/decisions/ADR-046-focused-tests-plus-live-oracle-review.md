Status: DRAFT

# ADR-046: Test core engines and inspect live Oracle flows

## Context
The owner prioritizes login, scan, resolve, dashboard, and fill correctness, while Oracle's DOM can change.

## Decision
Use a compact suite for phase contracts, authorization, idempotency, and network-mocked submission safety. Keep sanitized HTML fixtures for regression checks; manually review selected live scans, answers, and filled page captures.

## Alternatives
Large fixture-only suite or no automated regression checks.

## Consequences
Fixtures cannot prove current site behavior. Answer truthfulness remains manual without a golden eval, as in ADR-033.

Status: DRAFT

# ADR-020: Conservative browser concurrency

## Context
Browser processes consume memory and OTP or form steps can stall.

## Decision
Start with at most three separate Playwright browser processes globally. Permit only one client fill at a time during the first dry-run milestone.

## Alternatives
Unbounded parallel browsers or strictly one browser for all work.

## Consequences
Early review and diagnosis remain manageable. The limits may change after measuring daily volume, memory, and queue wait time.

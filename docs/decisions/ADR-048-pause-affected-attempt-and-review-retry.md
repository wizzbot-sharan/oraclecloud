Status: DRAFT

# ADR-048: Pause only the affected attempt on failure

## Context
Oracle forms and OTP flows may stall or error; one client should not block others.

## Decision
Stop the affected client–job attempt when progress halts or an error occurs, log phase/step and safe code, release its queue slot, and continue other work. Developer reviews before retry; no automatic browser replay. Pause workers for shared outages.

## Alternatives
Infinite retry, whole-batch stop, or immediate automatic replay.

## Consequences
Progress detection, queue lease release, and exact time limits remain implementation details. External partial saves must be inspected before retry.

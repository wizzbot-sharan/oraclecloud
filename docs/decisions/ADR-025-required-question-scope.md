Status: DRAFT

# ADR-025: Resolve required questions first

## Context
Oracle forms may contain optional questions, while the initial goal is reliable completion of required fields.

## Decision
Scan and record all questions, but resolve and review required questions only in the current workflow. An unknown required status is not assumed optional.

## Alternatives
Resolve every optional field now or skip required-status detection.

## Consequences
The first resolver has a bounded scope. Optional-answer policy can be added later if needed.

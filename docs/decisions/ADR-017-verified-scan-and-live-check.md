Status: DRAFT

# ADR-017: Verify scans and recheck live forms

## Context
The initial scan must pair every question with the correct field, and DOM IDs or field order can change for a real client.

## Decision
Manually verify initial question text, choices, required flags, and field pairings against live pages and captures. During filling, use live labels and choices to tolerate harmless DOM changes. Pause on new, missing, or materially changed questions and review a new scan version.

## Alternatives
Trust automatic extraction immediately or replay saved positions and IDs.

## Consequences
Initial review costs time but reduces wrong-field fills. A versioned form map and per-client blocker state are required.

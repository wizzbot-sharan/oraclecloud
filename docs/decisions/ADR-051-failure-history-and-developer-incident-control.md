Status: DRAFT

# ADR-051: Keep failure history and developer-only resume

## Context
The owner wants to compare failures over time and fix issues as they appear.

## Decision
Show safe phase/error history and paused counts in the developer dashboard. Only the developer resumes interrupted work. On a bad release, pause triggers/workers, inspect in-flight attempts, and restore a prior app version if code is at fault. External alerts wait until useful thresholds are known.

## Alternatives
Automatic retries/resume or immediate external alerting for all errors.

## Consequences
The runbook must define operational steps and prior-error retention without sensitive log data.

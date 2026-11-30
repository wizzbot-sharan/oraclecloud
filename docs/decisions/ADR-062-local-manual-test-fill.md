Status: DRAFT

# ADR-062: Local dummy answer store and full dry-run traversal

## Context

The scan viewer is read-only and the existing fill adapter handles limited synthetic controls. The owner wants to enter dummy answers once, save them for a test client–posting mapping, and test a real Oracle fill through every section without submission. Production answer records and the Supabase test schema are not needed to prove browser matching and control handling.

## Decision

Use a private local test store outside the repository for dummy answer sets and frozen version 2 scan snapshots. Save creates an immutable answer-set ID bound to a test client alias, canonical posting, and scan digest. The scanner is not complete, so this test fills only captured, answered controls and reports unmapped live fields. A terminal command uses that ID with the configured authorized test mailbox, advances through Next when Oracle permits, and stops with Submit visible if reachable. No Supabase writes, production approval, answer resolution, or submission occur. The owner selected this approach on 2026-11-23 and confirmed partial-scan testing before implementation.

## Consequences

The test can prove scan-to-fill mapping before production data integration. Local dummy answers are disposable and do not meet production access/audit requirements. Oracle may persist earlier pages after Next, and conditional probing may alter a draft; the run records partial progress and does not retry automatically. A live selected URL and visual review remain required. Moving to real clients requires a separately reviewed storage and approval implementation.

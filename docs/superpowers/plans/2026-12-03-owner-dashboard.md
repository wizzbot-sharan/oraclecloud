Status: DRAFT

# Owner Dashboard Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans task by task. This plan records the owner's approved scope.

**Goal:** Make the local viewer the owner workspace for reviewing linked client–job pairs and running the existing dry-run pipeline.

**Architecture:** Reuse the current Node viewer, form renderer, CLI pipeline, and PostgreSQL records. Add pair/readiness queries, a transactional save, and a small fixed-command runner with database history. Keep the HTTP server on loopback; defer Railway and CA authentication.

**Tech Stack:** Node ESM, PostgreSQL, browser JavaScript, Vitest, Playwright.

**Spec:** Approved conversation plan of 2026-12-03; task handoff `tasks/006-owner-dashboard.md`.

## Tasks

- [x] Add owner-applied SQL for review metadata and dashboard runs. Test pair loading, transactional save, stale review, contextual bank reuse, and fill eligibility.
- [x] Add the searchable pair sidebar and save/review UI on the existing form viewer. Test navigation and in-place save.
- [x] Add fixed command previews, single-run execution, and persistent safe results. Test scope validation, busy handling, interruption, and history.
- [x] Run focused and full checks; update task and `STATE.md` handoffs. Leave live SQL application and Oracle visual review to the owner.

## Constraints

Use current command scopes. Fill allows a pair or bounded job-key range of reviewed pairs. A Save reviews the full complete set, even with no edits; later edits or rescans require another Save. All changed answers update the client question bank, with employer/school context for repeatables. No raw CLI output, PII, OTP, or captures enter database run logs. Existing global submission blocker remains closed.

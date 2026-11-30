Status: DRAFT

# Form Matching Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Preserve question context in scans, verify unique live matches, and safely prepare a dry-run fill.

**Architecture:** The scanner emits version-local keys and semantic context. A pure matcher compares reviewed and live maps without trusting DOM IDs or order. A fill adapter writes only supported synthetic answers after a complete unique match and never submits.

**Tech Stack:** Node.js ESM, Playwright, Vitest, local HTML viewer.

**Spec:** `docs/FORM_MATCHING_DESIGN.md`

## Global Constraints

- Oracle Recruiting Cloud only; no real client records, OTPs, or raw HTML in fixtures or logs.
- Global submission gate closed. No live fill or database migration in this change set.
- Missing, changed, or ambiguous matches pause before any answer is written.
- Preserve the owner's uncommitted `scripts/oracle-scan-cli.mjs` change to `persistent: false`.

## Review Focus

- Two same-label, same-schema repeaters remain ambiguous when context is identical.
- Changed generated IDs and reordered fields still match semantically.
- Same-label fields under different headings resolve to their own parent context.
- Changed control type or choices block filling.
- A rejected match produces no input writes and no Submit action.

---

### Task 1: Contextual scan map and viewer

**Files:** Modify `src/oracle/scan-phase.mjs`, `tools/form-viewer/index.html`, `test/oracle-scan-phase.test.ts`, `test/viewer.test.ts`.

**Interface:** `scanFullApplication(page)` returns `schemaVersion: 2`; sections, fields, branches, and repeaters carry version-local keys and context. Existing observations remain.

- [x] Add failing browser fixtures for duplicate labels under distinct headings and three same-label repeaters.
- [x] Run focused scanner tests and confirm missing context/key assertions fail.
- [x] Add visible heading/context extraction and assign section-local keys after probing.
- [x] Show section/heading context and keys in the viewer without inventing missing context.
- [x] Run scanner and viewer tests; confirm all pass.

### Task 2: Unique map matching

**Files:** Create `src/oracle/form-match.mjs`, `test/form-match.test.ts`.

**Interface:** `matchFormMaps(reviewedMap, liveMap)` returns `{ matches, issues }`; each match references reviewed and live keys, and issues use safe codes (`missing`, `ambiguous`, `changed`).

- [x] Add failing tests for changed IDs/order, separate headings, identical license forms, and changed type/choices.
- [x] Run focused matcher tests and confirm missing implementation fails.
- [x] Implement hierarchical one-to-one matching; do not use IDs or ordinal positions to break ties.
- [x] Run matcher tests; confirm all pass.

### Task 3: Dry-run fill adapter and handoff

**Files:** Create `src/oracle/fill-phase.mjs`, `test/fill-phase.test.ts`; modify `docs/ARCHITECTURE.md`, `docs/DATA_MODEL.md`, `tasks/003-form-matching-dry-run.md`, `STATE.md`.

**Interface:** `dryRunFillCurrentSection(page, reviewedMap, approvedAnswers)` checks a fresh live section and unique matches before writing supported fields; rejects unsupported controls and never navigates to Submit.

- [x] Add a failing synthetic browser test proving an ambiguous match writes nothing.
- [x] Add a failing synthetic browser test proving a uniquely matched text field fills despite a changed ID.
- [x] Implement preflight matching and supported control writes; refuse all unsupported answer types.
- [x] Run focused tests and `corepack pnpm verify` with browser permission; report results.
- [x] Record the format, architecture, limits, and exact next live review action in the task and state files.

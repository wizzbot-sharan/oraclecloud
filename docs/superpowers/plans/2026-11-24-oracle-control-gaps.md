Status: DRAFT

# Oracle control gaps implementation plan

**Goal:** Capture the missing disability, consent, and multiple-link controls, then fill uniquely matched answers through the dry-run Submit boundary.

**Architecture:** Keep the existing version 2 contextual field matcher. Model links as an inline repeatable URL group with one question key and a separate `entryKey` per URL; the first entry is already present, while later entries need the Add Another Link button. Record safe failure metadata at the field-write boundary.

**Stack:** JavaScript, Playwright, Vitest, local test answer store. No schema migration or production service writes.

**Scope:** Tasks 002 and 004, approved by owner 2026-11-24. Existing BNY and Shelby postings are comparison fixtures; fresh posting required for clean live proof. Test mailbox only. Oracle can send OTP and retain drafts during live scans and Next clicks. Global submission gate closed; never click Submit.

## Task 1: Safe failure diagnosis and styled controls

**Files:** `src/oracle/fill-controls.mjs`, `src/oracle/fill-phase.mjs`, `scripts/oracle-fill-cli.mjs`, `test/fill-controls.test.ts`, `test/oracle-fill-cli.test.ts`.

- [x] Add a synthetic zero-size native checkbox and radio with visible labels; prove the current writer fails.
- [x] Add a report fixture that fails during a specific answer write; prove the current report loses its question key and stage.
- [x] Activate uniquely matched visible labels/rows for styled controls and verify native checked state; retain normal-control behavior and ambiguity blockers.
- [x] Report safe question key, type, stage, completed keys, and classified actionability failure without values, DOM, or raw Playwright error.
- [x] Run focused tests and confirm both failures become passes.

## Task 2: Missing radio and standalone checkbox capture

**Files:** `src/oracle/scan-phase.mjs`, `test/oracle-scan-phase.test.ts`.

- [x] Add fixtures for `div[role=radiogroup]` with three options and a nameless/idless consent checkbox; prove omission.
- [x] Capture one grouped question and one consent question with contextual identity and a usable live locator; prevent duplicate option fields.
- [x] Confirm existing title/radio and race-checkbox fixtures still pass.

## Task 3: Inline multiple-link workflow

**Files:** `src/oracle/scan-phase.mjs`, `src/oracle/fill-phase.mjs`, `src/oracle/test-answer-store.mjs`, `tools/form-viewer/index.html`, `test/oracle-scan-phase.test.ts`, `test/fill-phase.test.ts`, `test/test-answer-store.test.ts`, `test/viewer.test.ts`; `src/oracle/form-match.mjs` and its tests only if contextual group matching requires it.

- [x] Add a link fixture with Link 1 and Add Another Link; prove the existing scan omits the group. A fill fixture generates Link 2.
- [x] Capture an inline links group without routing it through the modal/Save repeater probe. Keep URL answer entries under the group's key and context.
- [x] Add viewer Add/Remove controls and save/load tests for two URL entries in the immutable answer set.
- [x] Add a dry-run fixture: fill Link 1, add Link 2, wait for it, fill and verify both; never click Submit. A negative fixture proves duplicate generated inputs block with partial progress.
- [x] Run focused tests and confirm every fixture passes.

## Task 4: Full verification and handoff

**Files:** `docs/ORACLE_FORM_SPEC.md`, `docs/TEST_FILL_DESIGN.md`, `tasks/002-oracle-form-scan.md`, `tasks/004-manual-test-fill.md`, `STATE.md`, `docs/ASSUMPTIONS.md` if an unresolved live behavior remains.

- [x] Document observed DOM patterns, answer shape, evidence and remaining limits; update task and state status.
- [x] Run `corepack pnpm verify` and `git diff --check`. `verify` is blocked by the unrelated untracked audit script; targeted checks and tests pass.
- [ ] Compare new scans against BNY and Shelby visually. Live rescans completed and targeted map checks passed; full visual comparison remains.
- [ ] Request a fresh posting if clean live proof cannot be obtained from the existing drafts; review saved captures against the new map and answer set.

**Rollback:** Stop running the dry-run CLI and viewer Save workflow; retain prior immutable answer sets and scan snapshots for review. Revert only this plan's files if synthetic checks regress.

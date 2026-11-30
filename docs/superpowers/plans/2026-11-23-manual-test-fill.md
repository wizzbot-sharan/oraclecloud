Status: DRAFT

# Manual Test Answer and Full Dry-Run Fill Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Save partial dummy answers for one test client/posting/scan and fill captured, answered controls across known Oracle sections, stopping at Submit when reachable.

**Architecture:** A loopback viewer saves immutable answer sets and frozen scans in a private local test store. A CLI loads one answer-set ID, uses the existing ephemeral browser and `loginPhase`, matches each live section, fills supported controls, captures each page, advances with Next, and never clicks Submit. Production answer resolution, queues, Supabase writes, and real clients remain separate.

**Tech Stack:** Node.js ESM, Playwright, Vitest, existing HTML viewer and local HTTP server.

**Spec:** `docs/TEST_FILL_DESIGN.md`

**Progress (2026-11-23):** Tasks 1–4 have a synthetic implementation and `corepack pnpm verify` passes 64 tests. Task 5 requires a fresh owner-selected posting and visual Oracle review. The checklist below remains the detailed evidence matrix; unchecked fixture variants are still useful follow-up coverage and do not imply a live pass.

## Global Constraints

- Only dummy values and the authorized test mailbox; no real client data, OTPs, signed URLs, or raw HTML in repo, logs, reports, or fixtures.
- Local test store outside the repo with owner-only permissions; no SQL or Supabase writes.
- No persistent Oracle browser profile. CAPTCHA, OTP failure, mismatch, stall, and unsupported controls stop the attempt.
- The runner may click Next and Oracle may save earlier pages; it must never click Submit or send a submission request.
- The scanner is incomplete: report extra live controls and skipped captured fields; block only a missing/ambiguous answered target or Oracle validation that prevents Next. Never force Next.
- Preserve existing uncommitted changes to login and scan code; no unrelated refactor.

## Review Focus

- A saved answer set still points to its frozen scan after the CLI overwrites the current scan file.
- Same-label repeaters and duplicate field names cannot be resolved by position alone.
- A conditional child is filled only after its approved parent choice reveals and matches it.
- Text typed into a combobox without a committed Oracle selection is reported as blocked.
- A later-page failure reports partial draft progress without retry or Submit.
- An extra live field does not prevent filling an unrelated uniquely matched answered field; a same-label competing candidate still blocks.

---

### Task 1: Immutable local test store and file intake

**Files:** Create `src/oracle/test-answer-store.mjs`, `src/oracle/test-file-download.mjs`, `test/test-answer-store.test.ts`; modify `scripts/serve-viewer.mjs`, `test/viewer.test.ts`.

**Interface:** `createTestAnswerStore({ directory, scanDirectory, fetchImpl })` exposes `save(input) -> {answerSetId}` and `load(answerSetId) -> {answerSet, scanMap}`. `POST /api/test-answer-sets` saves; `GET /api/test-answer-sets/:id` reads a saved dummy set on loopback only. Default directory is `os.tmpdir()/oraclecloud-test-store-<uid>`, mode 0700; files mode 0600.

- [ ] Write failing tests for snapshot hash and test-mailbox fingerprint binding, immutable Save IDs, path traversal rejection, duplicate answer keys, owner-only modes, and no email/URL in stored metadata.
- [ ] Run `corepack pnpm exec vitest run test/test-answer-store.test.ts test/viewer.test.ts`; confirm the expected failures.
- [ ] Implement atomic store writes, snapshot copy, typed-answer validation, and same-origin/size checks on Save routes.
- [ ] Write failing file-intake tests for regional HTTPS S3 URL forms, redirect/private destination rejection, expired link, PDF/DOCX and 10 MiB limit, and no URL in error/report data; implement immediate private download to opaque `fileRef`.
- [ ] Run the focused tests and `corepack pnpm verify`; confirm pass.

### Task 2: Editable scan viewer

**Files:** Modify `tools/form-viewer/index.html`, `test/viewer.test.ts`.

**Interface:** The viewer edits a test answer set for one selected scan and `testClientKey`; Save calls the local endpoint and displays `answerSetId`. Answer values use `questionKey`; repeated entries share an `entryKey` per item.

- [ ] Write failing browser tests for text, radio, single/group checkboxes, combobox intent, phone/date parts, conditional children, multiple repeater entries, file URL intake, Save/reload, and partial-answer warnings.
- [ ] Run focused viewer tests and confirm they fail for missing controls/Save behavior.
- [ ] Implement only the controls and validation specified in `docs/TEST_FILL_DESIGN.md`; keep scan preview metadata visible.
- [ ] Run viewer tests and `corepack pnpm verify`; confirm pass.

### Task 3: Complete current-section dry-run control handling

**Files:** Create `src/oracle/fill-controls.mjs`, `test/fill-controls.test.ts`; modify `src/oracle/fill-phase.mjs`, `src/oracle/scan-phase.mjs`, `src/oracle/form-match.mjs`, `test/fill-phase.test.ts`.

**Interface:** `dryRunFillCurrentSection(page, reviewedSection, answers, {fileResolver})` returns safe `{filledKeys, skippedKeys, unmappedLive}` or throws a safe blocker code. Add a live-read path that does not toggle unanswered conditionals; reveal approved branches during fill and match their children before writing.

- [ ] Write failing sanitized browser fixtures for each control family, changed IDs, same-label fields/repeaters, conditional reveal, unsupported option, file upload, extra live control allowed, answered-target ambiguity blocked, and no writes on a preflight mismatch.
- [ ] Run focused fill tests and confirm the failures.
- [ ] Add typed control writers with post-write verification: radio/checkbox selected state, combobox committed option, phone/date parts, upload filename, and repeater entry save.
- [ ] Add read-only conditional preflight and staged child matching; keep ambiguous or changed controls blocked.
- [ ] Run focused tests and `corepack pnpm verify`; confirm pass.

### Task 4: Full multi-page terminal runner and safe report

**Files:** Create `scripts/oracle-fill-cli.mjs`, `test/oracle-fill-cli.test.ts`; modify `package.json`, `tasks/004-manual-test-fill.md`, `STATE.md`.

**Interface:** `corepack pnpm fill:dry-run --answer-set <id> --url <posting-url> --headed` checks URL/posting identity, loads the frozen map, uses `createStealthContext({persistent:false})` and `loginPhase`, fills/captures each page, clicks Next only after validation, and pauses with Submit visible until terminal Enter. Its report contains IDs, section/field status, safe blocker codes, and private capture references, never values.

- [ ] Write failing synthetic multi-page tests for Next traversal, terminal Submit stop, no submission click/request, wrong posting, changed scan, skipped/unmapped reporting, Oracle validation blocking Next, partial failure after Next, and no automatic retry.
- [ ] Run focused CLI tests and confirm the failures.
- [ ] Implement the runner, private page captures, redacted report, bounded waits, and terminal pause; never invoke live Oracle in automated tests.
- [ ] Run `corepack pnpm verify` and the network-mocked submission safety tests; confirm pass.
- [ ] Update task handoff and state with commands, supported controls, checks, limits, and rollback: disable the new CLI/viewer Save routes while retaining reviewed scan snapshots.

### Task 5: Owner-selected live proof

**Inputs needed:** A fresh Oracle posting URL and dummy test answers; an accessible dummy HTTPS S3 object URL only if testing file upload. Use the configured authorized test mailbox. No real client records.

- [ ] Owner reviews the saved answer set in the viewer and chooses the selected posting.
- [ ] Run the headed dry-run CLI once; inspect each private page capture and the final visible form against the saved answers.
- [ ] Record pass/blocker per field and section in `tasks/004-manual-test-fill.md`; pause on any mismatch and obtain owner review before retry.

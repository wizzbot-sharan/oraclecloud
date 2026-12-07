Status: DRAFT

# Dry-Fill Gate, Retry Unlock & Repeatable Scoping Plan

**Goal:**
1. Make any `unresolved = 0` (`status IN ('ready', 'filled', 'blocked')`) pair with a matching `scan_digest` directly eligible for Dry-Fill and Dashboard Apply/Submit (without requiring a prior manual Save click unless unsaved UI edits exist).
2. Remove the failure lock so failed dry-runs and pre-click submission failures never block subsequent runs; only an actual clicked Submit (`clicked_at IS NOT NULL` or `submission_outcome IN ('submitted', 'success', 'unknown')`) blocks duplicate submissions.
3. Update `fill-phase.mjs` to match repeatable triggers dynamically from the scanner's `triggerButtonText` + `context.heading` and scope non-modal repeatable containers inside the triggered block (fixing `fill_repeater_container_ambiguous`).

**Tech stack:** Node ESM, Playwright, PostgreSQL, Vitest, HTML/JS Dashboard.

**Spec:** Owner `/grill-me` interview on 2026-12-07; Tasks 004, 006, 007; ADR-065 amendment note.

**Approval:** Plan written for owner review on 2026-12-07. Implementation approval is pending.

## Confirmed Decisions

1. **`unresolved = 0` Direct Eligibility:** Any `public.resolved_answers` row with `unresolved_questions = []` (`status IN ('ready', 'filled', 'blocked')`), matching `scan_digest`, valid `company_email` & `job_url`, and no unsaved edits (`!dirty`) in the dashboard is immediately eligible for both `DRY_FILL=true` and `DRY_FILL=false` (CLI and Dashboard Apply/batch fill), unless a clicked submission already exists in `submission_attempts`.
2. **Failure Unlock (Dry-Run & Pre-Click):**
   - `scripts/oracle-fill-cli.mjs` no longer blocks future runs when a dry-run fails (`fill-db.mjs` accepts `'ready'`, `'filled'`, and `'blocked'` when `unresolved_questions` is empty).
   - `assertNoSubmissionAttempt` and `createSubmissionAttempt` in `src/oracle/fill-db.mjs` only block when `clicked_at IS NOT NULL OR submission_outcome IN ('submitted', 'success', 'unknown')`; any prior unclicked failed attempt (`clicked_at IS NULL AND submission_outcome = 'failed'`) is auto-authorized (`retry_authorized_at = now(), retry_reason = 'pre_click_retry'`) before inserting a new attempt so `uq_submission_attempts_pair` does not block retries.
3. **Repeatable Trigger & Container Scoping (`fill-phase.mjs`):**
   - `locateRepeaterTrigger` uses the scanner's `group.triggerButtonText` + `group.context.heading` across all visible `<button>`s (supporting generic repeatables like `Add Reference`, `Add Certification`, etc.).
   - `inspectOpenedRepeater` scopes non-modal containers (`profile-item-form`, `timeline-form`) inside the triggered repeatable's `.apply-flow-block, [role="region"], section` first, falling back to page scope only when 0 block-scoped containers match.

## Proposed Change Set

| File | Exact Changes |
| --- | --- |
| `src/oracle/fill-db.mjs` | 1. Update `mapRowToFillItem` and `getFillJobsByRange`: accept `status IN ('ready', 'filled', 'blocked')` whenever `(unresolved_questions || []).length === 0` and `scan_digest` matches (removing the `reviewed_at` requirement when `unresolved === 0`).<br>2. Update `assertNoSubmissionAttempt` to check `(clicked_at IS NOT NULL OR submission_outcome IN ('submitted', 'success', 'unknown')) AND retry_authorized_at IS NULL`.<br>3. In `createSubmissionAttempt`, auto-mark any prior `clicked_at IS NULL AND submission_outcome = 'failed' AND retry_authorized_at IS NULL` row with `retry_authorized_at = now(), retry_reason = 'pre_click_retry'` before inserting. |
| `scripts/oracle-fill-cli.mjs` | On dry-run failures (`!ctx.submit`), preserve `'ready'` (or only mark `'filled'` on `submit_visible` / submission) rather than locking rows to `'blocked'`. |
| `src/resolution/resolved-answers-store.mjs` | Expose `eligibleForApply: Boolean(!stale && unresolvedCount === 0 && ['ready', 'filled', 'blocked'].includes(row.status))` alongside `reviewed` in `listLinkedPairWorkspace` / `getResolvedAnswerSet`. |
| `src/dashboard/commands.mjs` | Update `previewCommand` for `fill` / `submit` so single-pair and range previews work cleanly for any `unresolved = 0` pair (unless a clicked submission exists). |
| `tools/form-viewer/index.html` | Update `updateApplyButton` and `applyCurrentPair` to enable **Apply** whenever `pair && pair.unresolvedCount === 0 && !pair.stale && !dirty` (for both `DRY_FILL=true` and `DRY_FILL=false`). |
| `src/oracle/fill-phase.mjs` | 1. Replace hardcoded `REPEATER_BUTTONS` in `locateRepeaterTrigger` with visible `button:visible` matched by `group.triggerButtonText` + `group.context?.heading`.<br>2. Pass `trigger` into `inspectOpenedRepeater` and scope non-modal `FORM_SCOPE` (`profile-item-form`, `timeline-form`) to the triggered `.apply-flow-block, [role="region"], section` before falling back to page scope. |
| `test/oracle/fill-db.test.ts`, `test/fill-phase.test.ts`, `test/dashboard-commands.test.ts`, `test/viewer.test.ts` | Add focused tests for:<br>- `unresolved = 0` eligibility without `reviewed_at` across `ready`, `filled`, and `blocked` rows.<br>- Pre-click failed `submission_attempts` auto-retry vs clicked submission block.<br>- Generic `Add Reference` repeater trigger matching in `fill-phase.mjs` and block-scoped `inspectOpenedRepeater` succeeding even when a second block has an open `.profile-item-content`.<br>- Dashboard `Apply` button enabled when `unresolvedCount === 0` without Save. |
| `docs/decisions/ADR-065-env-gated-single-pair-submission.md`, `tasks/006-owner-dashboard.md`, `tasks/007-submission-gate-and-outcome-log.md`, `STATE.md` | Record the approved `unresolved = 0` direct eligibility and pre-click retry amendment. |

## Verification & Rollback

- **Automated checks:**
  - `corepack pnpm test test/oracle/fill-db.test.ts test/fill-phase.test.ts test/dashboard-commands.test.ts test/oracle-fill-cli.test.ts test/viewer.test.ts`
  - `corepack pnpm lint && corepack pnpm typecheck && corepack pnpm secrets && corepack pnpm docs:check`
- **Live check (owner-authorized, `DRY_FILL=true`):** Run `corepack pnpm fill:dry-run --client <client> --job-key job_441` (or an eligible `unresolved = 0` pair without manual Save) to verify `fill_repeater_container_ambiguous` is resolved and `reviewed_at` is no longer blocking.
- **Rollback:** Revert the diff (`git checkout -- <files>`); no DB schema migration is required.

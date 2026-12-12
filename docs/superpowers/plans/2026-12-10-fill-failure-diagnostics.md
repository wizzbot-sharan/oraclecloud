Status: DRAFT

# Fill failure diagnostics implementation plan

> For agentic workers: use `superpowers:executing-plans` to implement these tasks in order. The owner reviews the plan before implementation.

**Goal:** Record an explicit `already_applied` outcome and enough safe context to locate a failed fill step, its code path, and its private screenshot.

**Architecture:** Keep answer resolution status separate from Oracle application state. Carry a small, allowlisted failure record from the failing control or login step to the private report and `pipeline_events.details`; retain pair, field, stage, and broad error code in `fill_run_items`. Use the existing tables; do not add a migration.

**Tech stack:** Node ESM, Playwright, PostgreSQL, Vitest.

**Spec:** Owner discussion on 2026-12-10; [Task 004](../../../tasks/004-manual-test-fill.md), [Task 008](../../../tasks/008-dashboard-activity.md), [security rules](../../SECURITY.md), and [testing rules](../../TESTING.md).

**Approval:** The owner approved execution of this plan in chat on 2026-12-10. Local implementation and focused synthetic checks are complete. Owner review and unrelated full-project gate failures are recorded in Tasks 004 and 008.

## Scope and decisions

- Detect the exact visible Oracle message `You already applied for this job.` before accepting an application-section URL and again before form matching. Record `already_applied` as a blocked fill outcome. Never infer that this system submitted the application.
- Exclude a pair from automatic range fill when its latest recorded fill error is `already_applied`. Keep explicit single-pair inspection available to the owner. Do not put application state in `resolved_answers.status`.
- Use one `FillDiagnostic` shape defined below. `failureSite` is a fixed code identifier, not a line number or raw selector.
- Keep `fill_run_items.error_code` as the stable broad code. Store the specific failure site and observations in the private report and existing `pipeline_events.details`. A report or event must never contain answer values, option text, names, emails, OTPs, file names, raw browser errors, HTML, or signed URLs.
- Capture repeatable failures before Cancel or other cleanup. For a queue timeout, record the active checkpoint and the last available capture reference. Mark that image `last_completed` rather than claiming it shows the timed-out action.
- Keep `DRY_FILL=true` for any later owner-selected live check. This plan authorizes no live Oracle action, submission, production database write, or SQL migration.

## Diagnostic contract

Create `src/oracle/fill-diagnostics.mjs` with `safeFillDiagnostic(input)`. It returns a fresh object with only the fields below. The caller may pass an Error with raw Playwright text, but this function never copies `message`, `stack`, DOM, locator, answer, option label, email, file name, or URL. Unknown `failureSite` becomes `fill.unknown` or `login.unknown` from the caller's known phase. A missing `captureRef` forces `captureStatus: 'unavailable'`.

```js
{
  code: 'fill_combobox_uncommitted',
  failureSite: 'fill.combo.no_options',
  phase: 'fill',
  action: 'wait_options',
  sectionKey: 's1',
  questionKey: 's1:f12',
  controlType: 'select',
  optionCount: 0,
  candidateCount: 0,
  popupExpanded: true,
  httpStatus: null,
  elapsedMs: 2500,
  captureRef: '00000000-0000-4000-8000-000000000000.png',
  captureStatus: 'at_failure'
}
```

`code`, `failureSite`, `phase`, and `action` come from fixed code-owned strings. `sectionKey` and `questionKey` come from the scanner's generated keys. Counts and `elapsedMs` are finite nonnegative integers. `httpStatus` is an integer from 100 through 599 or null. `captureRef` is a PNG basename, never a path. `captureStatus` is exactly `at_failure`, `last_completed`, or `unavailable`. Omit absent optional keys; use null only for `httpStatus` when the response did not supply one. Add no catch-all `details` spread.

| `failureSite` | Source function and meaning |
| --- | --- |
| `login.already_applied` | `login-phase.waitForState` or post-login preflight saw Oracle's exact page message. |
| `login.mail_baseline_inbox`, `login.mail_poll_inbox`, `login.mail_poll_message` | `login-phase` mailbox request failed in that operation. |
| `fill.match.saved_to_live` | `fill-phase.dryRunFillCurrentSection` found an answered saved field absent from the live form. |
| `fill.combo.no_options`, `fill.combo.no_match`, `fill.combo.ambiguous`, `fill.combo.verify_value`, `fill.combo.popup_open` | `fill-controls.commitCombo` failed at the named decision. |
| `fill.upload.verify` | `fill-controls.fillControl` could not verify the file input or completed upload. |
| `fill.repeater.open`, `fill.repeater.inspect`, `fill.repeater.cancel`, `fill.repeater.write`, `fill.repeater.save` | `fill-phase` failed at that repeatable action. |
| `queue.item_timeout` | `fill-queue.runFillQueue` watchdog fired; include `lastActionSite` from the active checkpoint. |
| `fill.unknown`, `login.unknown` | A known phase produced an unclassified error; preserve its broad safe code. |

`phase` and `action` are derived from `failureSite` in one map. Do not let callers supply conflicting values. A reviewer can search the `failureSite` literal to find its code branch. The record identifies where the failure arose; it does not assert the root cause.

**Ownership and transport:** The control or login branch creates the diagnostic. The CLI sanitizes it once with `safeFillDiagnostic` before writing a private report or `pipeline_events.details`. The queue retains the same sanitized object on its result. Keep `fill_run_items.error_code` as the existing broad code; its `error_message` must be a fixed safe code or null, never `err.message`. The dashboard reads the event's safe diagnostic and uses the existing private report/capture reference for inspection; do not embed image bytes in the event.

**Capture meanings:** `at_failure` means `saveCapture(page)` completed while the failing form was still visible. `last_completed` means the referenced image predates the timed-out action. `unavailable` means no image was saved. A failed capture must not replace the original fill error. If `saveCapture` returns a path, reduce it to a validated PNG basename before storing it.

**Checkpoint shape:** `recordCheckpoint({ failureSite, sectionKey?, questionKey?, captureRef? })` is synchronous and worker-local. Call it immediately before each navigation, wait, control write, repeatable action, and submission-gate inspection that can block. `failureSite` must be a fixed code-owned identifier. On timeout, emit `failureSite: 'queue.item_timeout'`, `lastActionSite` from the last checkpoint, and `captureStatus` based on whether that checkpoint has a saved capture. Never use a URL, label, answer, or raw selector as a checkpoint.

## Files and ownership

| File | Planned responsibility |
| --- | --- |
| `src/oracle/login-phase.mjs` | Recognize `already_applied` before generic section or unknown-state outcomes; retain a safe mailbox HTTP status and step. |
| `src/oracle/fill-db.mjs` | Exclude latest `already_applied` pairs from automatic range loading, scoped by job and client. Leave explicit single-pair loading intact. |
| `src/oracle/fill-diagnostics.mjs` | Define and allowlist the `FillDiagnostic` fields exported to reports and activity events. |
| `src/oracle/fill-controls.mjs` | Attach fixed failure sites and counts to combobox, upload, and date-value failures. Do not attach option or answer text. |
| `src/oracle/fill-phase.mjs` | Preserve field and repeater action context; capture the open repeater before cleanup. |
| `src/oracle/fill-queue.mjs` | Retain the last safe checkpoint and capture reference for the item watchdog. |
| `scripts/oracle-fill-cli.mjs` | Check the post-login page, connect the diagnostic and capture to the report and activity event, and preserve `already_applied` without submission records. |
| `test/oracle-login-phase.test.ts`, `test/oracle/fill-db.test.ts`, `test/oracle/fill-diagnostics.test.ts`, `test/fill-controls.test.ts`, `test/fill-phase.test.ts`, `test/oracle/fill-queue.test.ts`, `test/oracle-fill-cli.test.ts` | Prove classification, retry selection, failure-site detail, capture timing, and redaction with synthetic data. |
| `tasks/004-manual-test-fill.md`, `tasks/008-dashboard-activity.md`, `STATE.md` | Record the implementation and checks at the task or stage handoff. Preserve existing uncommitted edits. |

## Review focus

1. An already-applied page at `/apply/section/1` must win over URL-based section detection.
2. The same page at a non-section URL must not time out as `unknown_state`.
3. A later successful explicit inspection must supersede an older `already_applied` result when the range loader checks the latest outcome.
4. A Playwright error containing a synthetic secret must not leak through `error_message`, the report, or `pipeline_events.details`.
5. A repeater capture must show the open failing form. A timeout without a capture must say `unavailable` and retain its last checkpoint.

## Implementation sequence

Implement one numbered task at a time. For each task: add the named synthetic test, see it fail for the intended assertion, make only the listed edits, run the focused command, and inspect the diff. Do not start the next task while its check fails. No live Oracle call or database write is needed to complete this plan.

### 1. Classify and retain `already_applied`

- [ ] **Login test:** In `test/oracle-login-phase.test.ts`, mock the exact visible text `You already applied for this job.` at both `/apply/section/1` and a non-section URL. Expect `already_applied` in both cases and zero OTP polling. First run `corepack pnpm test test/oracle-login-phase.test.ts` to confirm the new tests fail.
- [ ] **Login edit:** In `src/oracle/login-phase.mjs`, check that exact visible message in `waitForState` before the URL/form-section returns. In `scripts/oracle-fill-cli.mjs`, check again after login's section wait and before `runDryRunOnPage` or any submission callback. On detection, return a blocked fill result with `errorCode: 'already_applied'`, `failureSite: 'login.already_applied'`, and a capture if possible. Assert no `submission_attempts` insertion and no form fill.
- [ ] **Range test:** In `test/oracle/fill-db.test.ts`, use synthetic SQL mock rows for two clients on one job. Prove that the range query excludes only a pair whose *latest* `fill_run_items.error_code` is `already_applied`; a later non-`already_applied` item makes it eligible again. Prove `getFillJobByClientAndKey` still loads an explicitly chosen pair.
- [ ] **Range edit:** In `src/oracle/fill-db.mjs:getFillJobsByRange`, add a lateral latest-item lookup matched by job key and case-insensitive client ID, ordered by `finished_at DESC NULLS LAST, id DESC`. Filter out only `latest.error_code = 'already_applied'`. Do not change answer resolution rows or the single-pair loader. Run `corepack pnpm test test/oracle-login-phase.test.ts test/oracle/fill-db.test.ts test/oracle-fill-cli.test.ts` to green.

### 2. Preserve a safe failure site

- [ ] **Serializer test and edit:** Add `test/oracle/fill-diagnostics.test.ts` for every allowed field, unknown site fallback, invalid count/status/capture reference, and a synthetic Error containing a name, email, answer, option text, file name, query string, and stack. Assert none appears in `JSON.stringify(safeFillDiagnostic(input))`. Implement only the allowlist and fixed site-to-phase/action map in `src/oracle/fill-diagnostics.mjs`. Run that test to green.
- [ ] **Control tests and edit:** In `test/fill-controls.test.ts`, cover no visible options, visible options without a match, multiple plausible candidates, selected value mismatch, popup still expanded, and upload verification failure. Expect the exact `fill.combo.*` or `fill.upload.verify` site listed above, safe counts/booleans, and the current broad error code. Attach sites at the corresponding branches in `src/oracle/fill-controls.mjs`; do not include option or answer text. If a branch cannot be distinguished with existing observations, record the nearest honest site and document that limit in the test.
- [ ] **Mailbox tests and edit:** In `test/oracle-login-phase.test.ts`, mock baseline inbox failure, polling inbox failure, and message-fetch failure separately. Expect `login.mail_baseline_inbox`, `login.mail_poll_inbox`, and `login.mail_poll_message`, with HTTP status when available. Update `src/oracle/login-phase.mjs` to carry only the operation and status; never the mailbox URL or body. Run `corepack pnpm test test/oracle/fill-diagnostics.test.ts test/fill-controls.test.ts test/oracle-login-phase.test.ts` to green.

### 3. Capture the failing state and the last checkpoint

- [ ] **Repeatable test and edit:** In `test/fill-phase.test.ts`, make the mock `captureFailure` inspect whether the repeatable editor is open. Test both preflight and write failure: capture happens before Cancel; failure retains the field key and `fill.repeater.*` site; Cancel still runs. Add `options.captureFailure?: () => Promise<string>` to `dryRunFillCurrentSection` and invoke it before cleanup. A rejected capture leaves the original error/site and sets `captureStatus: 'unavailable'`.
- [ ] **Timeout test and edit:** In `test/oracle/fill-queue.test.ts`, use the existing fake clock and an item function that records a checkpoint then stalls. Change the item function signature to `fillItemFn(item, workerIndex, signal, recordCheckpoint)`. In `runFillQueue`, keep the checkpoint local to that claimed item; on watchdog expiry, record broad `errorCode: 'fill_timeout'`, `failureSite: 'queue.item_timeout'`, `lastActionSite`, keys, and `last_completed` or `unavailable` capture status. Test two workers to prove checkpoints never cross items.
- [ ] **CLI transport test and edit:** In `test/oracle-fill-cli.test.ts`, inject a synthetic control failure with a fake secret-bearing Playwright message. Pass `captureFailure` from `runDryRunOnPage` to `dryRunFillCurrentSection`, and pass `recordCheckpoint` from `runFillQueue` through `fillDbItem` to blocking steps. Assert the private report and matching `pipeline_events.details` contain the same sanitized site and capture basename; `fill_run_items` keeps broad error code, stage, and question key; no stored `error_message` or event contains the fake secret. Use run ID, job key, client ID, and error code to match the records.
- [ ] Run `corepack pnpm test test/fill-phase.test.ts test/oracle/fill-queue.test.ts test/oracle-fill-cli.test.ts` to green. Re-run the Task 1 tests because the CLI and queue result paths changed.

### 4. Verify and hand off

- [ ] Run `corepack pnpm verify` and `git diff --check`. Inspect only the planned file diff for raw client data, answers, OTPs, URLs with queries, and accidental changes to browser-profile files. Do not stage or revert existing browser-profile edits.
- [ ] Update Tasks 004 and 008 with the approved scope, test results, and remaining live-review need. Update `STATE.md` only if this work ends the current stage or the owner requests `save state`.
- [ ] Hand the owner one representative synthetic event and its matching private-report reference. A later live dry fill requires a separately selected pair, `DRY_FILL=true`, and owner visual review of the capture.

## Rollback and limits

Revert only the files in this plan. No schema rollback is needed. The new record will identify the observed failing action and its code path; it will not by itself prove whether the underlying cause is code, data, timing, or Oracle behavior. Fixes to the date answer shape, city choice logic, and old stale run rows are separate tasks.

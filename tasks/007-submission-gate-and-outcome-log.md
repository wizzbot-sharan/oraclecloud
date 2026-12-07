Status: DRAFT

# Task 007: Environment-gated submission and outcome history

## Approved scope

The owner approved this change in chat on 2026-12-03. `DRY_FILL=true` (the default) preserves the existing behavior: fill all reachable pages, capture each page, stop at Submit, and never click it. `DRY_FILL=false` enables one explicit reviewed client–job pair through the dashboard's Submit command or CLI `--submit`; it captures the final pre-submit page, waits 5 seconds, clicks Submit once, waits 10 seconds, captures the result, then closes in headed and headless modes.

Before clicking, the runner must persist a database attempt. The record moves through `submitting`, `submitted` (the click returned), and a final `success`, `failed`, or `unknown`. Success requires visible Oracle confirmation; failure requires a clear rejection; ambiguous evidence stays unknown and blocks retry. Store safe URL host/path only, a reason code, and private screenshot references. A unique client–job constraint prevents a second attempt until a developer reviews a failed/unknown result and manually records a retry authorization; confirmed success cannot be retried. The owner manually applies SQL; Railway changes and live Oracle execution are excluded from this implementation task.

## Approved change set

- Fill CLI and queue: `scripts/oracle-fill-cli.mjs`, `src/oracle/fill-queue.mjs`, `src/oracle/fill-db.mjs`, `package.json`.
- Dashboard: `src/dashboard/commands.mjs`, `scripts/serve-viewer.mjs`, `tools/form-viewer/index.html`.
- Schema/docs/state: `sql/006_submission_outcomes.sql`, `.env.example`, relevant operating/security docs, ADR-065, `STATE.md`, this task.
- Synthetic tests: fill CLI, queue, fill DB, dashboard command, and viewer tests. Never contact Oracle or apply SQL during verification.

## Acceptance

- Default and `DRY_FILL=true` runs never click Submit and capture every page through the visible Submit page.
- `DRY_FILL=false` allows only an explicit single reviewed pair; range, answer-set, and missing `--submit` invocations fail closed.
- Submit flow captures before click, waits 5 seconds, clicks once, waits 10 seconds, captures after click, and closes.
- Database logging is durable before the click; final status, safe result URL, reason, and capture references are available in dashboard history. URL query/hash and credentials are removed.
- A positive confirmation is `success`; clear rejection is `failed`; ambiguous result or interrupted attempt remains review-required and is never automatically retried.
- Focused tests and `corepack pnpm verify` pass. No migration application, live submission, or Railway action occurs.

## Handoff

- **Status:** Local implementation complete. `corepack pnpm verify` passed on 2026-12-03: 28 test files, 264 tests, lint, typecheck, secret scan, and document/path checks. No live Oracle run or SQL application was performed.
- **Next action:** Owner reviews and manually applies `sql/006_submission_outcomes.sql`, then inspects the restarted dashboard and one selected dry fill with `DRY_FILL=true` before deciding whether to enable a reviewed single-pair submission.

## Dry-fill gate, retry unlock & repeater scoping — approved 2026-12-07

- **Plan:** [2026-12-07-dry-fill-gate-and-repeatables.md](../docs/superpowers/plans/2026-12-07-dry-fill-gate-and-repeatables.md).
- **Implementation:** Updated `src/oracle/fill-db.mjs`, `scripts/oracle-fill-cli.mjs`, `src/resolution/resolved-answers-store.mjs`, `src/dashboard/commands.mjs`, `tools/form-viewer/index.html`, and `src/oracle/fill-phase.mjs` so `unresolved = 0` pairs are directly eligible for Dry-Fill and Submit without prior Save, failed dry-runs / unclicked attempts do not block retries, and `fill-phase.mjs` matches generic repeatables dynamically with block-scoped container lookup.

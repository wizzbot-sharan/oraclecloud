Status: DRAFT

# Task 008: Dashboard workspace and pipeline activity

## Viewer command follow-up — 2026-12-14

The owner approved the local viewer command repair proposed in chat. Scope: safe command feedback, real database health reporting, selected-client dry-fill identity, viewer button checks, focused tests, and this task/`STATE.md` handoff. Keep `DRY_FILL=true` during verification. No schema change, Railway deployment, live Oracle submission, or dashboard control that opens the live submission gate is approved in this step.

The repair now retains safe snake-case CLI failure codes in dashboard history, checks the database in `/api/health`, and refreshes expanded run results when a run finishes. The DB-backed fill path was confirmed to use the selected client's email directly, so no identity change was needed. Local viewer health and configuration returned `ok=true`, `db=true`, and `dryFill=true` with a process-only override; all seven buttons produced previews in an isolated browser, and one eligible-pair fill preview returned one target. No command run or Oracle submission was started. Focused browser and command tests passed (`43/43`), as did lint, typecheck, secret scan, tracked-path check, and `git diff --check`. The full suite passed `346/346` with `ANTHROPIC_API_KEY` disabled, then the document check failed on the pre-existing untracked `.agents/skills/codebase-cleanup-refactor-clean/` files. With the live model key present, an unrelated offline resolver test timed out. Owner visual review of the updated dashboard remains pending.

The owner approved the 2026-12-10 [fill failure diagnostics plan](../docs/superpowers/plans/2026-12-10-fill-failure-diagnostics.md). Local implementation now carries a safe diagnostic into section and target activity events, with the same diagnostic in the private report. Seven focused synthetic suites passed (148 tests) on 2026-12-11. Owner review and unrelated full-project gate failures remain open, as recorded in Task 004.

Owner approved implementation in chat on 2026-12-04. Scope: local dashboard layout with top command buttons and date selection, searchable client sidebar, job tabs, selected scanned form, resolved/unresolved indicators, Save Answers, and per-pair Apply. Apply runs dry fill while `DRY_FILL=true`; with `DRY_FILL=false`, a confirmation launches the existing one-pair submission flow. Add durable, safe stage and failure records for Scan, Resolve, and Fill from dashboard and batch CLI. Railway is deferred.

## Handoff — 2026-12-04

- **Status:** Local implementation complete; database migration and owner visual review remain pending.
- **Changed:** `tools/form-viewer/index.html` now groups linked pairs by client, exposes job tabs, form status and coverage, Save Answers, per-pair Apply, top command controls, date-filtered dashboard and pipeline history. `sql/007_pipeline_activity.sql` adds `pipeline_runs` and `pipeline_events`. Scanner, batch resolver, and filler record safe milestones, results, and failure codes; dashboard launches carry a run ID for exact history correlation. Unexpected process failures close a running activity record as failed.
- **Decision:** The per-pair Apply button is the owner action. In dry mode it stops at Submit. In live mode it asks for confirmation and invokes the existing one-pair submission gate. This updates the earlier separate Submit wording in ADR-065; the gate, no automatic retry, and outcome record still apply.
- **Checks:** `corepack pnpm verify` passed: 29 files, 271 tests, lint, typecheck, secret scan, document and tracked-path checks. Browser tests cover per-pair dry Apply. `git diff --check` passed. No live Oracle operation or SQL migration was run.
- **Blocker:** The owner must review and manually apply `sql/007_pipeline_activity.sql` before the new activity history works. The local viewer must be restarted. Existing process and browser behavior have not been visually reviewed against live linked pairs.
- **Next action:** Owner reviews/applies SQL 007, restarts `corepack pnpm viewer`, then checks a selected reviewed pair and a dry Apply with `DRY_FILL=true`.

Status: DRAFT

# Task: Owner dashboard workspace

Owner approved implementation in chat on 2026-12-03. Scope: local-only pair sidebar, in-place answer save and review, contextual question-bank corrections, seven fixed pipeline actions with target preview, one active dashboard run, persistent safe run results. Railway, CA access, live submission, and applying SQL are outside scope. AWS PostgreSQL retains the existing schema; the owner applies reviewed SQL manually.

Acceptance: every linked pair is visible; Save updates its existing answer ID and records review only when complete; a changed scan invalidates review; repeated entries retain distinct manual bank values; dry-run fill accepts only current reviewed pairs; each command previews targets and records safe results; no Submit click. Verify with focused tests, `corepack pnpm verify`, and owner visual review of a selected live dry run. No live Oracle or database command is run by this implementation task. Rollback: stop the local viewer and revert this branch; any owner-applied additive SQL needs a separate reviewed database rollback decision.

## Handoff — 2026-12-03

- **Status:** Local implementation complete; owner reports SQL application. Owner visual review in the restarted viewer remains pending.
- **Changed:** Pair sidebar and per-pair form review; in-place transactional Save and manual bank corrections; `reviewed_at` plus scan/answer digests; fill eligibility requiring current review; seven fixed command dialogs with target preview and one active run; PostgreSQL run history with safe per-item results. Manual corrections now override the exact mapped question on later resolution (ADR-063). Local database provider is AWS PostgreSQL as reported by owner.
- **Checks:** Focused resolver, fill DB, command, and viewer tests passed. Final `corepack pnpm verify` passed (28 test files, 250 tests, lint, typecheck, secret scan, docs, and tracked paths); `git diff --check` passed. No SQL migration or Oracle action was executed in this task.
- **Viewer startup diagnosis:** After owner applied SQL, `/api/pairs` from the already-running viewer still returned an empty list. Root cause: PostgreSQL driver was not a project dependency, and `createRequire(process.cwd())` used a directory where Node requires a file path, silently leaving `dbPool` null. Added `pg` and corrected project-local module lookup in the database-backed CLI entry points. Direct AWS query returned 48 pairs; a fresh viewer endpoint also returned 48. Existing viewer process must be restarted to load these changes.
- **Blocker:** The viewer process that was already running does not include the driver/module-resolution fix. Direct AWS query and a fresh viewer endpoint returned 48 pairs, but the owner has not confirmed the restarted UI or reviewed a dashboard dry-run. Railway and CA access are outside this scope.
- **Next action:** Stop the existing viewer, start `corepack pnpm viewer`, inspect a selected pair, Save its reviewed answers, and use the dashboard's single-pair Dry-run Fill with captures reviewed. Keep the global submission gate closed.

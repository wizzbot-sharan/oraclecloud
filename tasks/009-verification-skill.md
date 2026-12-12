Status: DRAFT

# Task 009: Local viewer verification skill

## Approved plan

- **Approval:** Owner approved the isolated synthetic approach on 2026-12-10.
- **Follow-up approval:** Owner approved extending `scripts/check-docs.mjs` on 2026-12-10 so project-local `.agents/skills/<name>/SKILL.md` files use the existing skill frontmatter/status rule while feature documents retain the normal DRAFT marker.
- **Scope:** Add `.agents/skills/verify-oraclecloud/` with a project-local verification skill, synthetic form map, launch/doctor/cleanup and Playwright drive helpers, and a feature map for saved-form inspection and dummy answer-set save/reload. Update `scripts/check-docs.mjs` to validate project-local `SKILL.md` frontmatter while preserving DRAFT status checks for feature documents.
- **Safety boundary:** Use the real viewer server and UI with `dbPool: null`, synthetic-only form data, a private temporary answer store, and loopback-only browser requests. Do not read `.env` or `.diagnostics`, connect to AWS PostgreSQL or Oracle, run scans/fills/submissions, or use real client data.
- **State:** Update `STATE.md` with the completed task and evidence location after proving the generated workflow.
- **Acceptance:** The skill has valid frontmatter and grounded launch, doctor, drive, evidence, cleanup, and helper instructions; one mapped browser flow saves and reloads synthetic answers through the UI and verifies the private-store side effect; cleanup removes only its own scratch state; evidence survives cleanup.
- **Checks:** Run the generated launch, read-only doctor, Playwright drive, cleanup, and post-cleanup evidence check; run `node scripts/check-docs.mjs` and `node scripts/check-tracked.mjs`. Do not run the full test suite.
- **Rollback:** Remove only the newly added Task 009 and `.agents/skills/verify-oraclecloud/` files, revert the Task 009 pointer in `STATE.md`, and revert the one added `.agents/skills/` path condition in `scripts/check-docs.mjs`.

## Handoff

- **Status:** Complete.
- **Checks:** Synthetic viewer launch and doctor passed (`db: false`, `dryFill: true`); Playwright saved and reloaded the dummy answer set, then verified the private store; cleanup removed app/store scratch state and retained all evidence. `node scripts/check-docs.mjs`, `node scripts/check-tracked.mjs`, `node --check` for both helpers, and the focused `git diff --check` passed. The full test suite was not run.
- **Evidence:** `/var/folders/fk/bplm_11520x1rn0sc4fbyg9m0000gn/T/oraclecloud-verify-evidence/verify-20261210-a/`.
- **Blocker/limit:** The DB-backed dashboard, scan/fill CLI, and Oracle behavior remain outside this proof because no isolated database seed workflow is available and live Oracle actions are excluded.
- **Next action:** Use this skill for future synthetic form-review changes; add DB-backed recipes after an isolated test-schema seed workflow is approved and available.

Status: DRAFT

# Operations runbook — skeleton

The developer owns local operations. The viewer is an owner-only local interface; Railway and CA operations are deferred. Never paste credentials, OTPs, client answers, or raw HTML here.

## Start or restart the local viewer

1. From the project directory, run `corepack pnpm viewer` and keep that terminal process running. The viewer binds to loopback at `http://127.0.0.1:3333` by default.
2. If a viewer was already running when code or dependencies changed, stop that process and start it again. Refresh the page after restart. An old process continues serving its loaded code and may show an empty pair list even after the database migration is applied.
3. Confirm the pair sidebar loads expected linked pairs. If it does not, check the viewer terminal for database connection errors; do not paste the connection URL into logs or chat.

The owner reported applying `sql/005_owner_dashboard.sql`. A fresh database-backed viewer query returned 48 linked pairs, but the owner must confirm the expected data in the restarted local viewer. The migration is additive and is applied manually by the owner; no viewer command runs SQL migrations.

## Start a selected run

1. Confirm the global submission gate state, reviewed form-scan version, selected posting key/client IDs, and current worker health.
2. Use the dashboard's fixed command buttons and preview the exact targets. With `DRY_FILL=true`, Apply captures pages and stops when Submit is visible. With `DRY_FILL=false`, Apply asks for confirmation for one current reviewed client–job pair, captures the final page, waits 5 seconds, clicks once, waits 10 seconds, and captures the result.
3. Record run ID, command, scope, start time, counts, and safe error codes. Inspect per-target results and capture references in run history; do not put client answers or raw captures in logs.

## Submission gate and review

- Keep `DRY_FILL=true` by default. Set it to the exact string `false` only when intentionally opening the owner-controlled local submission gate; restart the viewer for its mode indicator to refresh.
- Use Submit only for one reviewed pair. Do not use ranges, answer-set mode, or an unreviewed/stale pair for submission.
- From a terminal, use `corepack pnpm fill:submit --client <id> --job-key <key>` for that explicit pair. The dashboard Apply button runs the same gated path in live mode.
- A database attempt is recorded before the click, then records `submitted` after the click returns and a final `success`, `failed`, or `unknown` result after the wait and capture. Success requires visible confirmation; clear Oracle rejection is failure; unclear evidence remains unknown.
- Do not automatically retry `submitted`, `success`, `failed`, or `unknown` attempts. Review the result capture and attempt record first. A failed/unknown attempt needs an owner-reviewed database retry authorization; confirmed success remains blocked. The unique client–job guard prevents a second attempt until that authorization is recorded.
- Apply `sql/006_submission_outcomes.sql` manually after review. If it is missing or the pre-click log cannot be written, the runner must stop before Submit.

## Application stopped or interrupted

1. Stop the affected attempt when progress halts or an error occurs; release its queue slot. Record phase, page/step, safe error code, time, and capture reference. Continue other client applications.
2. Developer inspects the current scan, captures, answer mapping, and Oracle state before retry. A retry creates an attempt under the same application, with no automatic replay of browser actions.
3. If database, Zoho, or another shared service fails, pause affected workers and manual triggers. Resume only after the developer verifies recovery and duplicate safety.

## Bad release or suspected exposure

1. Pause triggers and workers; leave the submission gate closed unless the owner has explicitly opened it. Preserve identifiers and safe logs.
2. Inspect in-flight attempts and external side effects. Restore a retained prior Railway deployment if code caused the issue; plan any database repair separately.
3. For suspected PII/secret exposure, restrict access, rotate affected credentials through the owner, and follow the security issue register. Applicable notification duties remain VERIFY in [COMPLIANCE.md](COMPLIANCE.md).

## Manual owner tasks

- Check and restore the single AWS PostgreSQL database backup before schema changes; record the versioned SQL applied and outcome.
- Remove accounts and artifacts manually under the current retention choice; verify database references, Storage objects, local copies, and any remaining access. Complete deletion is not yet proven.
- Railway and CA Apply flows remain deferred. In local use, the Submit command is the per-application action and `DRY_FILL=false` is the separate global gate.

**OPEN:** exact worker pause command, queue release/lease behavior and timing, backup/restore steps, Railway rollback path, safe alert thresholds, on-call contact, and deletion proof. External alerts are deferred; dashboard run history is local operational history, not a Railway alerting service.

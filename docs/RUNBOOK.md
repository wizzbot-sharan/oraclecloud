Status: DRAFT

# Operations runbook — skeleton

The developer owns initial operations. This skeleton is filled with exact commands, dashboard paths, and safe tests during implementation. Never paste credentials, OTPs, client answers, or raw HTML here.

## Start a selected run

1. Confirm the global submission gate state, reviewed form-scan version, selected posting key/client IDs, and current worker health.
2. Trigger sync, scan, or resolution manually from the developer dashboard or an approved command; display the selection and count first. Later, a mapped CA or developer Apply click queues one approved client application for fill.
3. Record run ID, actor claim, phase, start time, counts, and safe error codes. Keep earlier attempt errors visible for comparison.

## Application stopped or interrupted

1. Stop the affected attempt when progress halts or an error occurs; release its queue slot. Record phase, page/step, safe error code, time, and capture reference. Continue other client applications.
2. Developer inspects the current scan, captures, answer mapping, and Oracle state before retry. A retry creates an attempt under the same application, with no automatic replay of browser actions.
3. If database, Zoho, or another shared service fails, pause affected workers and manual triggers. Resume only after the developer verifies recovery and duplicate safety.

## Bad release or suspected exposure

1. Pause triggers and workers; leave the submission gate closed unless the owner has explicitly opened it. Preserve identifiers and safe logs.
2. Inspect in-flight attempts and external side effects. Restore a retained prior Railway deployment if code caused the issue; plan any database repair separately.
3. For suspected PII/secret exposure, restrict access, rotate affected credentials through the owner, and follow the security issue register. Applicable notification duties remain VERIFY in [COMPLIANCE.md](COMPLIANCE.md).

## Manual owner tasks

- Check and restore the single database backup before schema changes; record the versioned SQL applied and outcome.
- Remove accounts and artifacts manually under the current retention choice; verify database references, Storage objects, local copies, and any remaining access. Complete deletion is not yet proven.
- Decide if/when the global submission gate is lifted. A CA/developer Apply click approves one application, never the global gate.

**OPEN:** exact pause command, queue release/lease behavior and timing, backup/restore steps, Railway rollback path, safe alert thresholds, on-call contact, and deletion proof. External alerts are deferred; the dashboard shows paused counts and error history first.

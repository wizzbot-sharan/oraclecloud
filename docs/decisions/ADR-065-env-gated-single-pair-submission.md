Status: DRAFT

# ADR-065: Environment-gated single-pair submission

## Status

Accepted by the owner on 2026-12-03 for local implementation; live execution and Railway remain deferred.

## Decision

`DRY_FILL=true` is the safe default and preserves fill-through-capture with Submit left untouched. `DRY_FILL=false` opens the owner-controlled global submission gate, but an operator must still invoke the submission flow for one currently reviewed client–job pair. In the dashboard, the per-pair Apply button requires confirmation before invoking that flow (owner clarification 2026-12-04); the CLI retains its explicit `--submit` action. The submit path captures the final form, waits 5 seconds, clicks once, waits 10 seconds, captures the response, and closes the browser in headed or headless mode.

Persist a submission attempt before the click, record the click separately, and classify only explicit Oracle confirmation as success and clear Oracle rejection as failure. All other outcomes remain unknown, require review, and cannot be retried automatically. Store only sanitized URL host/path, safe reason codes, timestamps, status, and private capture references. A reviewed failure/unknown can be manually authorized for retry in the database; a confirmed success remains guarded. The owner applies the additive SQL migration manually.

## Consequences

- The dashboard Apply action follows the current mode; the mode indicator states whether it stops at Submit or submits after confirmation. The CLI distinguishes these actions with `--submit`.
- A unique client–job constraint blocks another attempt until a developer reviews and resolves the prior attempt.
- A failure to persist the pre-click record prevents Submit from being clicked.
- Railway setup, hosted authentication, and live Oracle visual review are separate future work.

## Amendment — 2026-12-07

- Owner confirmed that any `resolved_answers` pair with `unresolved_questions = []` and a current `scan_digest` is directly eligible for both Dry-Fill (`DRY_FILL=true`) and single-pair Submit (`DRY_FILL=false`) without requiring a prior dashboard Save click (unless unsaved UI edits exist).
- Failed dry-runs and pre-click failures (`clicked_at IS NULL`) never lock subsequent runs: `resolved_answers.status` is not locked to `'blocked'` on failure, and prior unclicked `submission_attempts` are auto-authorized for retry before a new attempt. Only clicked submissions (`clicked_at IS NOT NULL` or `submission_outcome IN ('submitted', 'success', 'unknown')`) continue to block duplicate submissions.

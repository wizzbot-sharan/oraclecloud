---
Status: DRAFT
name: verify-oraclecloud
description: Use when proving the OracleCloud local form-review viewer or its dummy-answer workflow through the real browser interface.
---

# Verify OracleCloud

Use the local form viewer for browser proofs. Its database-backed owner dashboard needs a separately provisioned isolated test schema; this workflow never uses the configured AWS database or Oracle. It proves the local saved-form and dummy-answer paths only.

## Launch

Run a unique identifier for this proof, using letters, digits, `_`, or `-`:

```sh
RUN_ID=verify-20261210-a
node .agents/skills/verify-oraclecloud/scripts/app.mjs launch "$RUN_ID"
```

Run the command in its own terminal or PTY so you can stop that exact session with Ctrl+C. The helper creates a temporary app root with a synthetic form map, copies the current viewer page, and starts `createViewerServer` with `dbPool: null`, a private test-answer store, `DRY_FILL=true`, and no `.env` loading. It prints a JSON line with `baseUrl`, `runDir`, `pid`, and `evidenceDir`, then keeps the server alive. Keep this terminal session open. The instance is ready only when it prints `status: ready` and the doctor check passes.

## Doctor

Run this read-only check before driving if the page, server, or port behaves unexpectedly:

```sh
node .agents/skills/verify-oraclecloud/scripts/app.mjs doctor "$RUN_ID"
```

It verifies that the recorded loopback endpoint carries this run's marker, the viewer source hash still matches, and `/api/health` reports `{ ok: true, db: false }` while `/api/config` keeps `dryFill` enabled. The run-specific marker proves the recorded port is serving this instance. There is no application login in this local-only mode.

## Drive

Read [the feature index](./features/README.md) and the matching feature recipe before interacting. The maintained recipes use the Playwright dependency already installed in this repository. The sample driver opens a real Chromium page, blocks all non-loopback requests, saves synthetic form data through the UI, and reloads it:

```sh
node .agents/skills/verify-oraclecloud/scripts/drive-sample.mjs "$RUN_ID"
```

Prefer accessible names and stable `data-question` attributes in any additional Playwright steps. Start only the instance launched by this run. The local-only viewer has no linked client–posting pairs, database activity history, or pipeline actions.

## Evidence

The driver writes `before.png`, `after-save.png`, `after-reload.png`, matching ARIA snapshots, and `proof.json` under the printed `evidenceDir` in the system temporary directory. Proof must show the browser action and resulting UI state, then confirm the answer set was written and can be loaded from the private store. The fixture and answer are synthetic. Requests to Google Fonts or any other non-loopback origin are blocked. The normal Oracle scan/fill CLI is not part of this proof: a dry-run can still open a browser and contact Oracle.

## Cleanup

After the browser closes, press Ctrl+C in the launch terminal to stop the exact run. Then remove its scratch state with:

```sh
node .agents/skills/verify-oraclecloud/scripts/app.mjs cleanup "$RUN_ID"
```

Cleanup confirms that the recorded port is closed before removing only this run's temporary app root and dummy-answer store. If the run marker still responds, stop the launch terminal first. If another service answers on the port, leave the scratch state for review. Cleanup leaves the evidence directory untouched. Confirm `proof.json` and all three screenshots still exist after cleanup. Stop only the launch session created for this run; never kill by process name.

## Helpers

- `scripts/app.mjs launch <run-id>` creates and starts the isolated viewer.
- `scripts/app.mjs doctor <run-id>` performs read-only process, port, source, health, and dry-fill checks.
- `scripts/drive-sample.mjs <run-id>` drives one mapped feature and saves evidence.
- `scripts/app.mjs cleanup <run-id>` confirms the viewer has stopped and removes its scratch state.

The owner dashboard and Oracle pipeline remain unverified by this skill. Add a separate isolated database workflow only after its test schema and synthetic seed process are available.

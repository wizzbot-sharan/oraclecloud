Status: DRAFT

# Deployment and rollback plan

This is a target procedure, not a completed Railway setup. Railway can [deploy a service from a linked GitHub branch](https://docs.railway.com/services); its [rollback action](https://docs.railway.com/deployments/deployment-actions) can restore a retained prior successful deployment, subject to plan retention.

## Release sequence

1. Merge a reviewed PR to `main` after applicable `corepack pnpm verify` checks and selected live dry-run evidence. Local checks exist; a hosted CI run awaits GitHub setup.
2. For a schema change, the owner checks the current AWS PostgreSQL backup and manually applies reviewed, versioned SQL. Record the applied file and time. Railway deployment must not run migrations automatically. SQL 005 for the local owner dashboard is reported applied; the applied-migration log still needs the owner-recorded timestamp and outcome.
3. Let Git-linked Railway services deploy the same application commit used locally. Use `Dockerfile` (based on `mcr.microsoft.com/playwright:v1.64.1-noble`) and `pnpm start` (`node scripts/serve-viewer.mjs`), which binds `HOST` (default `0.0.0.0` when `PORT` is set, `127.0.0.1` locally) and `PORT || VIEWER_PORT || 3333`. Verify `/api/health` and schema compatibility before manual triggers.
   - Set `ALLOWED_ORIGIN` to the public Railway URL (comma-separated if multiple) so same-origin dashboard writes and capture fetches remain restricted.
   - Enable developer auth (`DASHBOARD_AUTH_ENABLED=true`, `DASHBOARD_AUTH_SECRET`, `DEVELOPER_EMAIL`, `DEVELOPER_PASSWORD`); non-loopback `0.0.0.0` binds require auth unless explicitly disabled.
   - Mount a persistent Railway Volume at `/data` and set `ARTIFACT_DIR=/data` so captures and fill reports survive container restarts.
   - On startup, `serve-viewer.mjs` marks any orphaned `dashboard_runs` rows in `status='running'` as `failed` (`error_code='server_restarted'`).
4. This is a future deployment workflow. The local owner dashboard starts fixed commands from a reviewed target preview. Submission remains disabled by default (`DRY_FILL=true`); confirmed local single-pair Apply requires `DRY_FILL=false` and SQL 006. Do not configure Railway submission in this task. CA access and Apply-to-queue behavior remain deferred.
5. Inspect status, errors, and captures. Increase scope gradually. No automatic bulk run or production self-patching.

## Rollback and stop

If a release misbehaves, disable new phase triggers and pause affected workers/queue consumption; record in-flight attempt IDs and inspect whether Oracle saved state. Restore a retained prior Railway deployment when code is at fault. A database change needs its own reviewed repair or reversal; redeploying old code does not undo data changes. Do not automatically replay interrupted browser actions.

## Still OPEN

Exact Railway service configuration, health checks, deployment approval settings, browser image/version pinning, variable names, backup method and restore proof, SQL application log, and production bucket policy remain OPEN. AWS PostgreSQL connection from Railway is unverified and remains future work. Stage 8 configured local tooling and a CI workflow; hosted execution remains unverified.

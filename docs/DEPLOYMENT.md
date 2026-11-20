Status: DRAFT

# Deployment and rollback plan

This is a target procedure, not a completed Railway setup. Railway can [deploy a service from a linked GitHub branch](https://docs.railway.com/services); its [rollback action](https://docs.railway.com/deployments/deployment-actions) can restore a retained prior successful deployment, subject to plan retention.

## Release sequence

1. Merge a reviewed PR to `main` after applicable `corepack pnpm verify` checks and selected live dry-run evidence. Local checks exist; a hosted CI run awaits GitHub setup.
2. For a schema change, the owner checks the current database backup and manually applies the reviewed, versioned SQL. Record the applied file and time. Railway deployment must not run migrations automatically. [Supabase migration guidance](https://supabase.com/docs/guides/deployment/database-migrations) explains why remote changes and migration history must stay aligned.
3. Let Git-linked Railway services deploy the same application commit used locally. Keep API/dashboard and queue/browser workers as separate processes. Verify health and schema compatibility before manual triggers.
4. Developer manually triggers sync, scan, and resolution for an explicit posting/client selection. A later CA or developer **Apply** click approves and queues that client–job fill; the worker may fill immediately. The global gate alone controls whether the approved attempt can submit.
5. Inspect status, errors, and captures. Increase scope gradually. No automatic bulk run or production self-patching.

## Rollback and stop

If a release misbehaves, disable new phase triggers and pause affected workers/queue consumption; record in-flight attempt IDs and inspect whether Oracle saved state. Restore a retained prior Railway deployment when code is at fault. A database change needs its own reviewed repair or reversal; redeploying old code does not undo data changes. Do not automatically replay interrupted browser actions.

## Still OPEN

Exact Railway service configuration, health checks, deployment approval settings, browser image/version pinning, variable names, backup method and restore proof, SQL application log, and production bucket policy. Stage 8 configured local tooling and a CI workflow; hosted execution remains unverified.

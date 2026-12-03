Status: DRAFT

# Round-Robin Queue & Multi-Worker Oracle Scanning Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enable 3-worker parallel Oracle form scanning with 3 dedicated test accounts, staggered `0s`/`10s`/`20s` worker startup, round-robin tenant-interleaved queuing, 30s per-tenant buffer, 30s per-account cooldown, 5-minute per-job timeout, host-blocking circuit breaker, and DB-backed `scan_runs` / `scan_run_items` tracking.

**Architecture:** `src/jobs/job-sync.mjs` adds range/unscanned job queries and `scan_runs` / `scan_run_items` persistence helpers backed by `sql/002_create_scan_runs.sql`. `src/oracle/scan-queue.mjs` implements a pure, time-injectable tenant-aware pull queue with round-robin tenant interleaving, active-tenant exclusion, 30s buffers/cooldowns, 5m watchdog timeout, and 2-strike host circuit breaking. `scripts/oracle-scan-cli.mjs` wires `--url`, `--job-key`, `--range`, and `--unscanned` modes into a shared `pg.Pool` and 3 ephemeral Playwright workers.

**Tech Stack:** Node.js ESM (`mjs`), Playwright (`createStealthContext({ persistent: false })`), PostgreSQL (`pg.Pool`), TypeScript JSDoc check (`tsc --noEmit`), ESLint, Vitest.

**Spec:** Owner requirements (2026-12-02) + `AGENTS.md` + `docs/decisions/ADR-047-owner-applied-versioned-sql.md`.

## Global Constraints

- Mark authored files `Status: DRAFT` at the start in a syntax-valid place.
- Never place real secrets, client records, OTPs, email addresses, or raw HTML/artifacts in repo files, tests, or `scan_runs` logs.
- Permanent Submission Gate: scanning never clicks `Submit`; `createStealthContext` always uses `persistent: false` so workers never collide on browser profiles.
- Owner applies `sql/002_create_scan_runs.sql` manually before DB-tracked batch scans ([ADR-047](../../decisions/ADR-047-owner-applied-versioned-sql.md)).
- All changes must pass `corepack pnpm verify` (`eslint .`, `tsc --noEmit`, `vitest run`, `secretlint "**/*"`, `node scripts/check-docs.mjs`, `node scripts/check-tracked.mjs`).

## Review Focus

- **All remaining queued jobs share one busy or cooling `tenantHost`:** Workers must wait for the soonest 30s buffer expiry (not spin-loop or exit early) and pick up the job as soon as its buffer clears.
- **Repeated `oracle_service_error` / HTTP 403 / 429 on one `tenantHost`:** After 2 consecutive block errors on the same host, the circuit breaker must pause that `tenantHost`, mark its remaining queued items `paused_tenant` without launching browsers for them, and log `[TENANT PAUSED]`.
- **Single-job hang exceeding 5 minutes (`300_000ms`):** Watchdog timeout must fail the job with `error_code = 'scan_timeout'`, close the Playwright session in `finally`, apply the 30s tenant/account cooldowns, and let the worker continue to the next job.
- **Fewer than 3 accounts configured when `--workers 3` is requested:** CLI must fail fast with a clear `missing_scan_accounts` error before launching browsers unless `--workers 1` (which falls back to `TEST_EMAIL` / `ORACLE_TEST_EMAIL`).
- **Graceful `SIGINT` interruption during a batch:** Active workers finish/close cleanly, remaining unstarted items are marked `cancelled` in `scan_run_items`, `scan_runs` records `status = 'cancelled'`, and a partial batch report is written.

---

### Task 1: `scan_runs` SQL Migration & `.env.example` Multi-Account Variables

**Files:**
- Create: `sql/002_create_scan_runs.sql`
- Modify: `.env.example:12-14`

**Interfaces:**
- Produces: Tables `public.scan_runs` and `public.scan_run_items` for Task 2; env vars `TEST_EMAIL_1`, `TEST_EMAIL_2`, `TEST_EMAIL_3` (plus optional `ORACLE_TEST_SURNAME_1..3`) for Task 4.

- [ ] **Step 1: Create `sql/002_create_scan_runs.sql`**

Create `sql/002_create_scan_runs.sql` starting with `-- Status: DRAFT` defining:
- `public.scan_runs`: `run_id UUID PRIMARY KEY`, `mode TEXT NOT NULL`, `args_summary TEXT`, `workers_count INTEGER NOT NULL`, `total_jobs INTEGER NOT NULL DEFAULT 0`, `succeeded_count INTEGER NOT NULL DEFAULT 0`, `failed_count INTEGER NOT NULL DEFAULT 0`, `paused_count INTEGER NOT NULL DEFAULT 0`, `status TEXT NOT NULL` (`'running' | 'completed' | 'completed_with_errors' | 'cancelled'`), `started_at TIMESTAMPTZ NOT NULL DEFAULT now()`, `finished_at TIMESTAMPTZ`.
- `public.scan_run_items`: `id BIGSERIAL PRIMARY KEY`, `run_id UUID NOT NULL REFERENCES public.scan_runs(run_id) ON DELETE CASCADE`, `job_key TEXT`, `job_url TEXT NOT NULL`, `tenant_host TEXT NOT NULL`, `worker_index INTEGER NOT NULL`, `status TEXT NOT NULL` (`'succeeded' | 'failed' | 'timed_out' | 'paused_tenant' | 'cancelled'`), `error_code TEXT`, `error_message TEXT`, `duration_ms INTEGER`, `started_at TIMESTAMPTZ NOT NULL DEFAULT now()`, `finished_at TIMESTAMPTZ`.
- Indexes on `scan_run_items(run_id)` and `scan_run_items(job_key, finished_at DESC)`.

- [ ] **Step 2: Update `.env.example`**

Add `TEST_EMAIL_1=`, `TEST_EMAIL_2=`, `TEST_EMAIL_3=` and optional `ORACLE_TEST_SURNAME_1=`, `ORACLE_TEST_SURNAME_2=`, `ORACLE_TEST_SURNAME_3=` under the local test identity section with empty values.

- [ ] **Step 3: Run doc and secret checks**

Run: `node scripts/check-docs.mjs && corepack pnpm secrets`
Expected: PASS with 0 errors.

- [ ] **Step 4: Commit**

```bash
git add sql/002_create_scan_runs.sql .env.example
git commit -m "chore: add scan_runs migration and multi-worker env variables"
```

---

### Task 2: Range/Unscanned Job Queries & `scan_runs` DB Helpers

**Files:**
- Modify: `src/jobs/job-sync.mjs`
- Test: `test/jobs/job-sync.test.ts`

**Interfaces:**
- Produces in `src/jobs/job-sync.mjs`:
  - `parseJobKeyRange(rangeStr: string) => { startNum: number, endNum: number }`
  - `getJobsByRange(dbClient, rangeStr: string, options?: { force?: boolean }) => Promise<Array<{ jobKey: string, jobUrl: string, tenantHost: string }>>`
  - `getUnscannedJobs(dbClient, options?: { limit?: number, skipFailed?: boolean }) => Promise<Array<{ jobKey: string, jobUrl: string, tenantHost: string }>>`
  - `createScanRun(dbClient, run: { runId: string, mode: string, argsSummary?: string, workersCount: number, totalJobs: number }) => Promise<void>`
  - `recordScanRunItem(dbClient, item: { runId: string, jobKey?: string | null, jobUrl: string, tenantHost: string, workerIndex: number, status: string, errorCode?: string | null, errorMessage?: string | null, durationMs?: number | null, startedAt?: Date, finishedAt?: Date }) => Promise<void>`
  - `finishScanRun(dbClient, runId: string, summary: { succeededCount: number, failedCount: number, pausedCount: number, status: string }) => Promise<void>`

- [ ] **Step 1: Write failing tests in `test/jobs/job-sync.test.ts`**

Add tests for:
- `parseJobKeyRange('job_100..job_150')` returns `{ startNum: 100, endNum: 150 }`; throws `invalid_job_range` on reversed (`job_150..job_100`) or malformed input.
- `getJobsByRange` queries `public.jobs` (excluding rows already in `public.form_templates` unless `force: true`), parses `tenantHost` from `job_url`, and filters/sorts numerically within `[startNum, endNum]`.
- `getUnscannedJobs` queries `public.jobs LEFT JOIN public.form_templates` where `ft.job_key IS NULL`, respecting `limit` and optional `skipFailed` exclusion against `scan_run_items`.
- `createScanRun`, `recordScanRunItem`, and `finishScanRun` issue parameterized `INSERT`/`UPDATE` queries on `public.scan_runs` and `public.scan_run_items`.

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm test test/jobs/job-sync.test.ts`
Expected: FAIL because the new exports do not exist in `src/jobs/job-sync.mjs`.

- [ ] **Step 3: Implement the helpers in `src/jobs/job-sync.mjs`**

Implement `parseJobKeyRange`, `getJobsByRange`, `getUnscannedJobs`, `createScanRun`, `recordScanRunItem`, and `finishScanRun` using parameterized SQL queries and `new URL(row.job_url).hostname.toLowerCase()` for `tenantHost`.

- [ ] **Step 4: Run tests and typecheck**

Run: `corepack pnpm test test/jobs/job-sync.test.ts && corepack pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/jobs/job-sync.mjs test/jobs/job-sync.test.ts
git commit -m "feat: add job range/unscanned queries and scan_runs DB helpers"
```

---

### Task 3: Round-Robin Tenant-Aware Scan Queue (`src/oracle/scan-queue.mjs`)

**Files:**
- Create: `src/oracle/scan-queue.mjs`
- Test: `test/oracle/scan-queue.test.ts`

**Interfaces:**
- Produces in `src/oracle/scan-queue.mjs`:
  - `interleaveByTenant(jobs: Array<{ jobKey?: string, jobUrl: string, tenantHost: string }>) => Array<{ jobKey?: string, jobUrl: string, tenantHost: string }>`
  - `isTenantBlockError(err: unknown) => boolean`
  - `runScanQueue(params: { jobs, accounts, scanJobFn, options?: { staggerMs?: number, tenantBufferMs?: number, accountCooldownMs?: number, jobTimeoutMs?: number, blockThreshold?: number, now?: () => number, sleep?: (ms: number) => Promise<void>, abortSignal?: AbortSignal, onItemComplete?: (itemResult) => Promise<void> | void, onTenantPaused?: (info: { tenantHost: string, reason: string, pausedJobsCount: number }) => void } }) => Promise<{ results, succeededCount, failedCount, timedOutCount, pausedCount, cancelledCount, pausedTenants }>`

- [ ] **Step 1: Write failing tests in `test/oracle/scan-queue.test.ts`**

Using injectable `now` / `sleep` (no real wall-clock waits):
1. `interleaveByTenant` turns `[A1, A2, A3, B1, B2, C1]` into `[A1, B1, C1, A2, B2, A3]`.
2. **Staggered startup (`0s`, `10s`, `20s`) & 3-worker parallelism:** 3 workers start at `0`, `10_000`, `20_000` ms and each receives its dedicated account (`workerIndex` `0, 1, 2`).
3. **30s tenant buffer + pull-ahead:** When `tenantA` finishes on Worker 0, Worker 1 skips the next `tenantA` job and picks a ready `tenantB` job immediately; if only `tenantA` remains, the worker waits until `30_000ms` elapses.
4. **30s account cooldown:** After Worker 0 finishes a job, Worker 0 waits `30_000ms` before starting its next job even if another tenant is ready.
5. **5-minute (`300_000ms`) job timeout:** A stalled `scanJobFn` rejects with `scan_timeout` at `300_000ms`, records `status: 'timed_out'`, and the worker proceeds to the next job.
6. **Host-blocking circuit breaker (`blockThreshold = 2`):** Two consecutive `oracle_service_error` failures on `tenantA` pause `tenantA`, emit `onTenantPaused`, and mark remaining `tenantA` jobs `status: 'paused_tenant'` without calling `scanJobFn`.
7. **Graceful `abortSignal` cancellation:** Aborting stops new dequeues, lets in-flight jobs finish, and marks unstarted items `status: 'cancelled'`.

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm test test/oracle/scan-queue.test.ts`
Expected: FAIL because `src/oracle/scan-queue.mjs` does not exist.

- [ ] **Step 3: Implement `src/oracle/scan-queue.mjs`**

Implement:
- `interleaveByTenant`: group by `tenantHost` preserving order within each group, then round-robin emit 1 item per group until empty.
- `isTenantBlockError`: return `true` when `err.message` matches `/oracle_service_error|403|429|access denied|blocked/i`.
- `runScanQueue`:
  - Defaults: `staggerMs = 10_000`, `tenantBufferMs = 30_000`, `accountCooldownMs = 30_000`, `jobTimeoutMs = 300_000`, `blockThreshold = 2`.
  - Shared pending array; `claimNextJob(nowMs)` scans from index 0 for the first item whose `tenantHost` is not in `activeTenants`, not in `pausedTenants`, and `nowMs >= (tenantReadyAt.get(tenantHost) ?? 0)`.
  - If an item is blocked only by `pausedTenants`, drain it immediately as `paused_tenant`.
  - Wrap `scanJobFn(job, account, workerIndex)` with `Promise.race` against a `jobTimeoutMs` timer (`scan_timeout`).
  - On completion: release `activeTenants`, set `tenantReadyAt` to `now() + tenantBufferMs`, set worker `accountReadyAt` to `now() + accountCooldownMs`, update consecutive block counter (`0` on success, `+1` on `isTenantBlockError`), and if `>= blockThreshold`, add to `pausedTenants`, drain remaining queued jobs for that `tenantHost` as `paused_tenant`, and call `onTenantPaused`.

- [ ] **Step 4: Run tests, lint, and typecheck**

Run: `corepack pnpm test test/oracle/scan-queue.test.ts && corepack pnpm lint && corepack pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/oracle/scan-queue.mjs test/oracle/scan-queue.test.ts
git commit -m "feat: add round-robin tenant-aware scan queue with cooldowns and circuit breaker"
```

---

### Task 4: Multi-Mode CLI, 3-Account Wiring & `scan_runs` Integration

**Files:**
- Modify: `scripts/oracle-scan-cli.mjs`
- Create: `test/oracle-scan-cli.test.ts`
- Modify: `tasks/002-oracle-form-scan.md` (handoff update)

**Interfaces:**
- Consumes: `getJobsByRange`, `getUnscannedJobs`, `createScanRun`, `recordScanRunItem`, `finishScanRun` from `src/jobs/job-sync.mjs`; `runScanQueue` from `src/oracle/scan-queue.mjs`.
- Produces in `scripts/oracle-scan-cli.mjs`:
  - `parseScanCliArgs(argv: string[]) => { mode: 'url' | 'job_key' | 'range' | 'unscanned', url?, jobKey?, range?, limit?, skipFailed: boolean, force: boolean, workers: number, headed: boolean, dryRun: boolean }`
  - `loadScanAccounts(env: Record<string, string | undefined>, workers: number) => Array<{ index: number, email: string, surname?: string }>`

- [ ] **Step 1: Write failing tests in `test/oracle-scan-cli.test.ts`**

Test:
- `parseScanCliArgs`: parses `--url`, `--job-key`, `--range job_10..job_20`, `--unscanned --limit 15 --skip-failed --force --workers 3 --headed --dry-run`; defaults `--workers` to `1` for `--url`/`--job-key` and `3` for `--range`/`--unscanned`; throws `usage_scan_target_required` when no mode is given.
- `loadScanAccounts`: reads `TEST_EMAIL_1..3` (and optional `ORACLE_TEST_SURNAME_1..3` falling back to `ORACLE_TEST_SURNAME`) for `workers = 3`; falls back to `TEST_EMAIL` / `ORACLE_TEST_EMAIL` for `workers = 1`; throws `missing_scan_accounts` when fewer than `workers` distinct emails are configured.

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm test test/oracle-scan-cli.test.ts`
Expected: FAIL because `parseScanCliArgs` and `loadScanAccounts` are not exported.

- [ ] **Step 3: Update `scripts/oracle-scan-cli.mjs`**

- Export `parseScanCliArgs` and `loadScanAccounts`.
- Replace per-call `new Client()` with a shared `pg.Pool` (`max: 5`) when `DATABASE_URL` is set.
- Resolve target jobs for all 4 modes (`url`, `job_key`, `range`, `unscanned`).
- Handle `--dry-run` by printing the round-robin interleaved queue and exiting 0 without opening browsers.
- For single-job mode (`workers === 1`), preserve existing behavior (plus optional `scan_runs` logging when `DATABASE_URL` is set).
- For multi-job mode, create a `scan_runs` row, pass `runScanQueue` with `staggerMs: 10_000`, `tenantBufferMs: 30_000`, `accountCooldownMs: 30_000`, `jobTimeoutMs: 300_000`, save each completed `FormMap` to `.diagnostics/scans/<job_key>-form-map.json` + `public.form_templates` immediately, log each item to `scan_run_items`, register `SIGINT` handler calling `AbortController.abort()`, write `.diagnostics/scans/batch-<timestamp>.json`, and finalize `scan_runs`.

- [ ] **Step 4: Update `tasks/002-oracle-form-scan.md` & run full verification**

Add the multi-worker queue scan handoff entry to `tasks/002-oracle-form-scan.md`, then run:
Run: `corepack pnpm verify`
Expected: `eslint .`, `tsc --noEmit`, `vitest run`, `secretlint`, `check-docs`, and `check-tracked` all PASS.
Run: `corepack pnpm scan --unscanned --limit 5 --dry-run` (with `DATABASE_URL` set)
Expected: Prints interleaved queue of up to 5 unscanned jobs without launching browsers.

- [ ] **Step 5: Commit**

```bash
git add scripts/oracle-scan-cli.mjs test/oracle-scan-cli.test.ts tasks/002-oracle-form-scan.md
git commit -m "feat: wire multi-worker round-robin scanning into oracle-scan-cli"
```

---

## Self-Review

1. **Spec coverage:**
   - 3 Playwright workers + 3 `.env` accounts (`TEST_EMAIL_1..3`): Task 1 & Task 4.
   - Worker startup staggered at `0s`, `10s`, `20s`: Task 3 (`staggerMs = 10_000`) & Task 4.
   - Commands `--url`, `--job-key`, `--range`, `--unscanned`: Task 2 & Task 4.
   - Round-robin tenant-aware queue + 30s tenant buffer + 30s account cooldown: Task 3.
   - Incremental DB save (`form_templates`) + `scan_runs` / `scan_run_items` table: Task 1, Task 2, Task 4.
   - 5-minute timeout + host-blocking pause & logging: Task 3.
2. **Type & name consistency:** `interleaveByTenant`, `isTenantBlockError`, `runScanQueue`, `parseJobKeyRange`, `getJobsByRange`, `getUnscannedJobs`, `createScanRun`, `recordScanRunItem`, `finishScanRun`, `parseScanCliArgs`, `loadScanAccounts` match across all Interfaces blocks.
3. **Review Focus coverage:** All 5 edge cases (all remaining jobs on cooling tenant, 2-strike host circuit breaker, 5m watchdog timeout, missing accounts for 3 workers, `SIGINT` graceful drain) have explicit tests in Tasks 3 & 4.

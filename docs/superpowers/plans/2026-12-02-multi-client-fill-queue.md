Status: DRAFT

# Multi-Client Round-Robin Dry-Run Fill Queue Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enable 3-mode dry-run form filling (`--answer-set --url` with `TEST_EMAIL`, `--client --job-key|--url`, and `--range` across 3 workers with round-robin client+tenant queuing, 30s worker gap, 60s client cooling-off period, per-page screenshots, and `fill_runs` DB + local debug logging).

**Architecture:** `sql/004_create_fill_runs.sql` adds `public.fill_runs` and `public.fill_run_items`. `src/oracle/login-phase.mjs` adds fast-fail detection for hCaptcha (`captcha_detected`) and `WAF4SaaS` (`oracle_service_error`). `src/oracle/fill-db.mjs` loads eligible `ready` + `needs_review` rows from `public.resolved_answers` joined with `form_templates`, `jobs`, and `client_onboarding_details`. `src/oracle/fill-queue.mjs` schedules workers using round-robin client+tenant interleaving with 30s worker/tenant cooldowns, 60s per-client cooling-off, 5m watchdog timeout, and 2-strike host circuit breaking. `scripts/oracle-fill-cli.mjs` wires all 3 modes while keeping the Permanent Submission Gate locked at `submit_visible`.

**Tech Stack:** Node.js ESM (`mjs`), Playwright (`createStealthContext({ persistent: false })`), PostgreSQL (`pg.Pool`), TypeScript JSDoc check (`tsc --noEmit`), ESLint, Vitest.

**Spec:** Owner requirements (2026-12-02) + `AGENTS.md` + `docs/decisions/ADR-047-owner-applied-versioned-sql.md`.

## Global Constraints

- Mark authored files `Status: DRAFT` at the start in a syntax-valid place.
- **Permanent Submission Gate:** `runDryRunOnPage` never clicks `Submit`; `submit_visible` is the terminal boundary.
- **Never solve or bypass CAPTCHA/WAF:** Detect hCaptcha (`captcha_detected`) and `WAF4SaaS` (`oracle_service_error`), capture a screenshot, and pause/stop cleanly.
- Never place real secrets, client answer values, OTPs, or raw captures in repo-tracked files or DB `fill_runs` logs (only safe metadata: `questionKey`, `controlType`, `stage`, counts, error codes).
- Owner applies `sql/004_create_fill_runs.sql` manually before DB-tracked batch fills ([ADR-047](../../decisions/ADR-047-owner-applied-versioned-sql.md)).
- All changes must pass `corepack pnpm verify` (`eslint .`, `tsc --noEmit`, `vitest run`, `secretlint "**/*"`, `node scripts/check-docs.mjs`, `node scripts/check-tracked.mjs`).

## Review Focus

- **Same `applywizz_id` across multiple jobs in `--range`:** Two workers must never run the same client concurrently (prevents `company_email` Zoho OTP collisions), and a client must wait the full `60_000ms` cooling-off period after finishing one job before starting the next.
- **Stale `scan_digest` in `resolved_answers`:** If `form_templates.scan_metadata` was re-scanned after resolution, `getFillJobsByRange` / `getFillJobByClientAndKey` must skip or reject it with `stale_scan_digest` rather than filling mismatched keys.
- **Client missing `company_email` in `client_onboarding_details`:** Must fail that item cleanly with `missing_company_email` and record it in `fill_run_items` without crashing the worker pool.
- **5-minute (`300_000ms`) hung fill:** Watchdog timeout must abort and close the Playwright browser, record `timed_out`, apply client/tenant/worker cooldowns, and let the worker continue.
- **Blocked or `submit_visible` page screenshots + step logs:** Every visited page (through `submit_visible`) and any blocker must save a PNG capture in the private store and record section/failure metadata in `fill_run_items` + local batch JSON.

---

### Task 1: `fill_runs` & `fill_run_items` SQL Migration

**Files:**
- Create: `sql/004_create_fill_runs.sql`

**Interfaces:**
- Produces: Tables `public.fill_runs` and `public.fill_run_items` for Task 2 and Task 4.

- [ ] **Step 1: Create `sql/004_create_fill_runs.sql`**

Create `sql/004_create_fill_runs.sql` starting with `-- Status: DRAFT` defining:
- `public.fill_runs`: `run_id UUID PRIMARY KEY`, `mode TEXT NOT NULL`, `args_summary TEXT`, `workers_count INTEGER NOT NULL`, `total_jobs INTEGER NOT NULL DEFAULT 0`, `succeeded_count INTEGER NOT NULL DEFAULT 0`, `blocked_count INTEGER NOT NULL DEFAULT 0`, `timed_out_count INTEGER NOT NULL DEFAULT 0`, `paused_count INTEGER NOT NULL DEFAULT 0`, `status TEXT NOT NULL`, `started_at TIMESTAMPTZ NOT NULL DEFAULT now()`, `finished_at TIMESTAMPTZ`.
- `public.fill_run_items`: `id BIGSERIAL PRIMARY KEY`, `run_id UUID NOT NULL REFERENCES public.fill_runs(run_id) ON DELETE CASCADE`, `resolved_answer_id UUID`, `job_key TEXT`, `applywizz_id TEXT NOT NULL`, `job_url TEXT NOT NULL`, `tenant_host TEXT NOT NULL`, `worker_index INTEGER NOT NULL`, `status TEXT NOT NULL`, `filled_count INTEGER NOT NULL DEFAULT 0`, `prefilled_count INTEGER NOT NULL DEFAULT 0`, `skipped_count INTEGER NOT NULL DEFAULT 0`, `unmapped_count INTEGER NOT NULL DEFAULT 0`, `failing_question_key TEXT`, `failing_stage TEXT`, `error_code TEXT`, `error_message TEXT`, `report_path TEXT`, `captures_dir TEXT`, `duration_ms INTEGER`, `started_at TIMESTAMPTZ NOT NULL DEFAULT now()`, `finished_at TIMESTAMPTZ`.
- Indexes on `fill_run_items(run_id)` and `fill_run_items(job_key, applywizz_id, finished_at DESC)`.

- [ ] **Step 2: Run doc and secret checks**

Run: `node scripts/check-docs.mjs && corepack pnpm secrets`
Expected: PASS with 0 errors.

- [ ] **Step 3: Commit**

```bash
git add sql/004_create_fill_runs.sql
git commit -m "chore: add fill_runs and fill_run_items SQL migration"
```

---

### Task 2: Fast-Fail `captcha_detected`/`WAF4SaaS` & DB Fill Store (`src/oracle/fill-db.mjs`)

**Files:**
- Modify: `src/oracle/login-phase.mjs`
- Create: `src/oracle/fill-db.mjs`
- Modify: `test/oracle-login-phase.test.ts`
- Create: `test/oracle/fill-db.test.ts`

**Interfaces:**
- Consumes: `computeScanDigest` (`src/resolution/resolved-answers-store.mjs`), `parseJobKeyRange` (`src/jobs/job-sync.mjs`).
- Produces in `src/oracle/fill-db.mjs`:
  - `getFillJobByClientAndKey(dbClient, { applywizzId, jobKey?, jobUrl? }) => Promise<FillQueueItem>`
  - `getFillJobsByRange(dbClient, rangeStr, { force?: boolean }) => Promise<FillQueueItem[]>`
  - `updateResolvedAnswerStatus(dbClient, id: string, status: 'filled' | 'blocked') => Promise<void>`
  - `createFillRun(dbClient, run) => Promise<void>`
  - `recordFillRunItem(dbClient, item) => Promise<void>`
  - `finishFillRun(dbClient, runId, summary) => Promise<void>`

- [ ] **Step 1: Write failing tests in `test/oracle-login-phase.test.ts` and `test/oracle/fill-db.test.ts`**

- In `test/oracle-login-phase.test.ts`: test that `detectPageState` / `loginPhase` throws `captcha_detected` when hCaptcha iframe/widget is visible and `oracle_service_error` when `W4S-101: Blocked by WAF4SaaS` is rendered.
- In `test/oracle/fill-db.test.ts`: test `getFillJobByClientAndKey` (happy path + `stale_scan_digest` + `missing_company_email`), `getFillJobsByRange` (returns both `ready` and `needs_review` rows, skips `filled` unless `force: true`), `updateResolvedAnswerStatus`, `createFillRun`, `recordFillRunItem`, and `finishFillRun`.

- [ ] **Step 2: Run tests to verify failure**

Run: `corepack pnpm test test/oracle-login-phase.test.ts test/oracle/fill-db.test.ts`
Expected: FAIL.

- [ ] **Step 3: Update `src/oracle/login-phase.mjs` and implement `src/oracle/fill-db.mjs`**

- In `src/oracle/login-phase.mjs`: check for `W4S-101` / `Blocked by WAF4SaaS` (`oracle_service_error`) and hCaptcha (`iframe[src*="hcaptcha.com"]`, `.h-captcha`) (`captcha_detected`) inside `detectPageState` / `waitForState` so login pauses immediately without waiting 25s.
- Implement `src/oracle/fill-db.mjs` with parameterized SQL queries and `computeScanDigest` staleness validation.

- [ ] **Step 4: Run tests, lint, and typecheck**

Run: `corepack pnpm test test/oracle-login-phase.test.ts test/oracle/fill-db.test.ts && corepack pnpm lint && corepack pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/oracle/login-phase.mjs src/oracle/fill-db.mjs test/oracle-login-phase.test.ts test/oracle/fill-db.test.ts
git commit -m "feat: add captcha/WAF fast-fail and DB fill intake/run helpers"
```

---

### Task 3: Round-Robin Client & Tenant-Aware Fill Queue (`src/oracle/fill-queue.mjs`)

**Files:**
- Create: `src/oracle/fill-queue.mjs`
- Create: `test/oracle/fill-queue.test.ts`

**Interfaces:**
- Consumes: `isTenantBlockError` (`src/oracle/scan-queue.mjs`).
- Produces in `src/oracle/fill-queue.mjs`:
  - `interleaveByClientAndTenant(items: FillQueueItem[]) => FillQueueItem[]`
  - `runFillQueue(params: { items, workersCount, fillItemFn, options?: { staggerMs?: number, workerCooldownMs?: number, clientCooldownMs?: number, tenantBufferMs?: number, jobTimeoutMs?: number, blockThreshold?: number, now?: () => number, sleep?: (ms: number, signal?: AbortSignal) => Promise<void>, abortSignal?: AbortSignal, onItemComplete?: (item) => Promise<void> | void, onTenantPaused?: (info) => void } }) => Promise<FillQueueSummary>`

- [ ] **Step 1: Write failing tests in `test/oracle/fill-queue.test.ts`**

Using a deterministic virtual clock (`now` + `sleep`):
1. `interleaveByClientAndTenant` spreads items so consecutive items differ by `applywizzId` and `tenantHost`.
2. **Staggered 3-worker startup (`0s`, `10s`, `20s`) & 30s worker gap:** Workers start at `0`, `10_000`, `20_000` and each worker waits `30_000ms` after finishing before starting its next job.
3. **60s per-client cooling-off & mutual exclusion:** Same `applywizzId` never runs concurrently on 2 workers and waits `60_000ms` after finishing before starting its next `job_key`, while workers pull ahead to other ready clients.
4. **30s per-tenant buffer & 2-strike host circuit breaker:** `WAF4SaaS` / `oracle_service_error` trips `paused_tenant` after 2 consecutive block errors; `captcha_detected` does not trip the host circuit breaker for other clients unless repeated block errors occur.
5. **5-minute (`300_000ms`) timeout & `abortSignal` drain:** Hung fill aborts its `signal` at `300_000ms`, records `timed_out`, and `abortSignal` marks remaining unstarted items `cancelled`.

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm test test/oracle/fill-queue.test.ts`
Expected: FAIL because `src/oracle/fill-queue.mjs` does not exist.

- [ ] **Step 3: Implement `src/oracle/fill-queue.mjs`**

Implement `interleaveByClientAndTenant` and `runFillQueue` (defaults: `staggerMs = 10_000`, `workerCooldownMs = 30_000`, `clientCooldownMs = 60_000`, `tenantBufferMs = 30_000`, `jobTimeoutMs = 300_000`, `blockThreshold = 2`), tracking `activeClients`, `clientReadyAt`, `activeTenants`, `tenantReadyAt`, `pausedTenants`, and synchronous splice in `pauseTenant`.

- [ ] **Step 4: Run tests, lint, and typecheck**

Run: `corepack pnpm test test/oracle/fill-queue.test.ts && corepack pnpm lint && corepack pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/oracle/fill-queue.mjs test/oracle/fill-queue.test.ts
git commit -m "feat: add round-robin client+tenant fill queue with 60s client cooldown"
```

---

### Task 4: 3-Mode `oracle-fill-cli.mjs`, Local Debug Logs & Task Handoff

**Files:**
- Modify: `scripts/oracle-fill-cli.mjs`
- Modify: `test/oracle-fill-cli.test.ts`
- Modify: `tasks/004-manual-test-fill.md`

**Interfaces:**
- Consumes: `getFillJobByClientAndKey`, `getFillJobsByRange`, `updateResolvedAnswerStatus`, `createFillRun`, `recordFillRunItem`, `finishFillRun` (`src/oracle/fill-db.mjs`); `runFillQueue` (`src/oracle/fill-queue.mjs`).
- Produces in `scripts/oracle-fill-cli.mjs`:
  - `parseFillCliArgs(argv: string[]) => { mode: 'answer_set' | 'client_job' | 'range', answerSetId?, url?, clientId?, jobKey?, range?, workers: number, headed: boolean, force: boolean, dryRun: boolean }`

- [ ] **Step 1: Write failing tests in `test/oracle-fill-cli.test.ts`**

Add tests for `parseFillCliArgs`:
- `--answer-set <id> --url <url>` -> `mode: 'answer_set'`, `workers: 1`
- `--client AWL-1 --job-key job_413` -> `mode: 'client_job'`, `workers: 1`
- `--client AWL-1 --url <url>` -> `mode: 'client_job'`, `workers: 1`
- `--range job_410..job_415 --dry-run` -> `mode: 'range'`, `workers: 3`, `dryRun: true`
- Throws `usage_fill_target_required` when invalid.

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm test test/oracle-fill-cli.test.ts`
Expected: FAIL because `parseFillCliArgs` is not exported.

- [ ] **Step 3: Update `scripts/oracle-fill-cli.mjs`**

- Export `parseFillCliArgs`.
- Keep Mode 1 (`--answer-set --url`) unchanged.
- Wire Mode 2 (`--client` + `--job-key` or `--url`) and Mode 3 (`--range`) using a shared `pg.Pool`:
  - Load `scanMap` + `answers` + `company_email` + `last_name` from DB.
  - Create a `store` adapter using `createTestAnswerStore` (for private per-page PNG captures in `captures/` and detailed step/failure JSON reports in `reports/` + `.diagnostics/fills/batch-fill-<timestamp>.json` with safe metadata only).
  - Run `runFillQueue` (1 worker for single, 3 workers for `--range`), update `resolved_answers.status` (`filled` / `blocked`), and log `fill_runs` + `fill_run_items` (gracefully warning if `sql/004_create_fill_runs.sql` has not been applied yet).
  - Support `SIGINT` graceful drain and `--dry-run` queue preview.

- [ ] **Step 4: Update `tasks/004-manual-test-fill.md` & run all checks**

Update `tasks/004-manual-test-fill.md` handoff and run:
Run: `corepack pnpm test test/oracle-fill-cli.test.ts test/oracle/fill-queue.test.ts test/oracle/fill-db.test.ts test/oracle-login-phase.test.ts && corepack pnpm lint && corepack pnpm typecheck && corepack pnpm secrets && node scripts/check-docs.mjs && node scripts/check-tracked.mjs`
Expected: All PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/oracle-fill-cli.mjs test/oracle-fill-cli.test.ts tasks/004-manual-test-fill.md
git commit -m "feat: wire 3-mode DB-backed and round-robin fill queue into oracle-fill-cli"
```

---

## Self-Review

1. **Spec coverage:**
   - 3 fill modes (`--answer-set --url`, `--client --job-key|--url`, `--range`): Task 4.
   - 3 workers staggered `0s`/`10s`/`20s`, 30s worker gap, 60s client cooling-off, round-robin client+tenant interleaving: Task 3.
   - `fill_runs` + `fill_run_items` DB table + local debug logs + per-page screenshots (`submit_visible` + blockers): Tasks 1, 2, 4.
   - Fills both `ready` and `needs_review` rows in `--range`: Task 2.
   - Submission Gate locked (`submit_visible` only): Global Constraints + Task 4.
2. **Type & name consistency:** `getFillJobByClientAndKey`, `getFillJobsByRange`, `updateResolvedAnswerStatus`, `createFillRun`, `recordFillRunItem`, `finishFillRun`, `interleaveByClientAndTenant`, `runFillQueue`, `parseFillCliArgs` match across all tasks.
3. **Review Focus coverage:** All 5 edge cases (same-client OTP/60s cool-off, stale `scan_digest`, missing `company_email`, 5m timeout, per-page screenshots + local debug logs) are covered by explicit tests in Tasks 2–4.

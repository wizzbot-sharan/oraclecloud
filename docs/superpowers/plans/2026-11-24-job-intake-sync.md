Status: DRAFT

# Job Intake Sync & Key Assignment Implementation Plan

> **For agentic workers:** Follow this plan task-by-task. Use checkbox (`- [ ]`) syntax for tracking. Run focused tests after each step and maintain context by reviewing `STATE.md` and `docs/INTERVIEW_LOG.md`.

**Goal:** Provide an automated sync tool that reads unmapped URLs in `oracle_jobs` (`job_key IS NULL`), canonicalizes and deduplicates them into the `jobs` table with sequential `job_<N>` keys, and updates `oracle_jobs.job_key` so scanning and resolution can reference clean job keys.

**Architecture:**
- `src/jobs/job-sync.mjs` encapsulates the transactional synchronization logic.
- Uses `postingKeyFromUrl(url)` from `src/oracle/test-answer-store.mjs` to canonicalize URLs into `tenant_host|requisition_id`.
- Queries max existing numeric ID from `jobs.job_key` (e.g. `job_412` -> next is `job_413`).
- Reuses existing `job_key` if a canonical URL is already present in `jobs`.
- Atomically inserts new jobs and backfills `oracle_jobs`.
- `scripts/sync-jobs.mjs` provides the CLI runner with `--dry-run` and live execution modes.
- Updates scanner and resolver CLI tools to support `--job-key <key>` alongside `--url <url>`.

**Tech Stack:** Node.js ESM, PostgreSQL (`pg`), Vitest.

---

## Global Constraints

- **Transactional Safety:** Uses database transactions (`BEGIN` / `COMMIT`) so `jobs` insertion and `oracle_jobs` backfill succeed together.
- **Idempotency:** Safe to run repeatedly; if all rows in `oracle_jobs` already have `job_key`, does nothing.
- **No Schema Changes:** Works natively with the existing `oracle_jobs` and `jobs` DDL already present in Postgres.
- **Dry-Run Mode:** Supports `--dry-run` to preview new URLs and assigned keys without modifying the database.

---

### Task 1: Core Job Sync Module (`src/jobs/job-sync.mjs`)

**Files:**
- Create: `src/jobs/job-sync.mjs`
- Create: `test/jobs/job-sync.test.ts`

**Details:**
- `getNextJobKey(existingKeys: string[]): string`: Computes next sequential `job_<N>` from existing keys.
- `syncOracleJobs(dbClient, options = { dryRun: false })`:
  1. Fetch all rows from `oracle_jobs` where `job_key IS NULL` (or all rows if missing).
  2. Fetch existing `job_key, job_url, tenant_host, metadata` from `jobs`.
  3. Map existing canonical keys to their `job_key`.
  4. For each distinct unmapped URL:
     - Canonicalize via `postingKeyFromUrl(url)`.
     - If canonical key exists in `jobs`: assign existing `job_key`.
     - If new: assign next `job_<N>`, queue `jobs` INSERT.
     - Queue `oracle_jobs` UPDATE.
  5. In non-dry-run mode: execute within a transaction.
  6. Return summary: `{ scannedCount, newJobsCount, backfilledCount, assignments: [] }`.

**Checklist:**
- [x] Write unit test for `getNextJobKey` handling numeric sorting (e.g. `job_9`, `job_10`, `job_412` -> `job_413`).
- [x] Write unit test with mock pg client testing canonical deduplication, existing key reuse, new key assignment, and dry-run flag.
- [x] Implement `src/jobs/job-sync.mjs`.
- [x] Run vitest: `corepack pnpm exec vitest run test/jobs/job-sync.test.ts`.

---

### Task 2: CLI Runner (`scripts/sync-jobs.mjs`)

**Files:**
- Create: `scripts/sync-jobs.mjs`
- Modify: `package.json` (add `"sync:jobs": "node scripts/sync-jobs.mjs"`)
- Create: `test/jobs/sync-cli.test.ts`

**Details:**
- CLI arguments:
  - `--dry-run`: Preview without writing to DB.
  - `--limit <n>`: Limit number of URLs to process.
- Loads `DATABASE_URL` from `.env`.
- Connects to Postgres and runs `syncOracleJobs()`.
- Prints summary table showing URL, company, canonical key, and assigned `job_key`.

**Checklist:**
- [x] Implement `scripts/sync-jobs.mjs`.
- [x] Add `"sync:jobs"` script to `package.json`.
- [x] Test CLI execution with `--dry-run`.

---

### Task 3: Support `--job-key` in Scanner and Resolver CLIs

**Files:**
- Modify: `scripts/oracle-scan-cli.mjs`
- Modify: `scripts/resolve-cli.mjs`

**Details:**
- When `--job-key <key>` is passed instead of `--url`:
  - Query `jobs` table: `SELECT job_url FROM public.jobs WHERE job_key = $1 LIMIT 1`.
  - Use the retrieved `job_url` for scanning or resolution.
  - Fail with clean error if `job_key` not found.

**Checklist:**
- [x] Update `scripts/oracle-scan-cli.mjs` argument parsing.
- [x] Update `scripts/resolve-cli.mjs` argument parsing.
- [x] Verify both CLIs report usage when neither `--url` nor `--job-key` is provided.

---

### Task 4: Verification & Handoff

**Details:**
- Run lint, typecheck, tests, and secret scan: `corepack pnpm verify`.
- Run `node scripts/check-docs.mjs`.
- Execute a dry-run check against the database: `pnpm sync:jobs --dry-run`.

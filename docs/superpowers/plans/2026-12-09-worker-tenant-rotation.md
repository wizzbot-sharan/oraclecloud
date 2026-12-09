Status: DRAFT

# Worker Tenant Rotation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Prevent a scan or fill worker from taking the same Oracle tenant (`tenantHost`) on two consecutive jobs whenever another worker in the pool can take it, forcing the worker to wait until another worker becomes free and claims it.

**Architecture:** Both `src/oracle/scan-queue.mjs` (`runScanQueue`) and `src/oracle/fill-queue.mjs` (`runFillQueue`) track `lastTenantByWorker` per worker slot. When claiming work, a worker prefers any eligible job with `host !== lastTenantByWorker[workerIndex]`. If the only eligible jobs match `lastTenantByWorker[workerIndex]` and at least one other worker has `lastTenant !== host`, the worker waits (`waitForNextTick`) until another worker finishes and claims it. If `workers === 1` or every worker's `lastTenant === host`, it falls back after normal cooldowns so the queue can never deadlock.

**Tech Stack:** Node.js `>=24` ESM (`.mjs`), Vitest, TypeScript (`checkJs`/`tsc --noEmit`), ESLint.

## Global Constraints

- Preserve all existing `tenantBufferMs` (`60s`), `accountCooldownMs` (`60s`), `clientCooldownMs` (`60s`), `workerCooldownMs` (`30s`), and circuit-breaker behavior.
- Never deadlock when `workers === 1` or when all workers in the pool have `lastTenant === host` (e.g., `N > workers` jobs all on the same tenant).
- No changes to database schema or external APIs.

## Review Focus

- **Two jobs on the same tenant with 2+ workers:** Worker 0 takes job 1 on `tenant-a`; Worker 1 finishes `tenant-b`; Worker 0 finishes `tenant-a` first and is free while job 2 (`tenant-a`) is the only item left — Worker 0 must **wait** for Worker 1 to finish and claim job 2.
- **Single-worker deadlock guard:** With `accounts.length === 1` (or `workersCount === 1`) and 2 jobs on `tenant-a`, Worker 0 must still complete both without hanging.
- **All-workers-same-tenant deadlock guard:** With 2 workers and 3 jobs all on `tenant-a`, Worker 0 takes job 1, Worker 1 takes job 2, and job 3 must still be claimed once cooldowns expire (no infinite wait).

---

### Task 1: Add Worker Tenant Rotation to `src/oracle/scan-queue.mjs`

**Files:**
- Modify: `src/oracle/scan-queue.mjs:148-353`
- Test: `test/oracle/scan-queue.test.ts`

**Interfaces:**
- Internal to `runScanQueue`: `lastTenantByWorker: Array<string | null>`, `claimEligibleJob(nowMs: number, workerIndex: number)`

- [ ] **Step 1: Write failing tests in `test/oracle/scan-queue.test.ts`**
  - Test 1: With 2 workers (`W0`, `W1`) and `[tenant-a, tenant-b, tenant-a]`, `W0` scans `tenant-a` first and finishes before `W1` finishes `tenant-b`; assert `W0` waits and `W1` (not `W0`) scans the second `tenant-a` job.
  - Test 2: With 2 workers and 3 jobs all on `tenant-a`, assert all 3 complete (deadlock-safe fallback).
  - Test 3: With 1 worker and 2 jobs on `tenant-a`, assert both complete.

- [ ] **Step 2: Run focused test to verify failure**
  - Run: `corepack pnpm exec vitest run test/oracle/scan-queue.test.ts`
  - Expected: FAIL (`W0` picks up the second `tenant-a` job).

- [ ] **Step 3: Implement `lastTenantByWorker` rotation in `src/oracle/scan-queue.mjs`**
  - Track `lastTenantByWorker = accounts.map(() => null)`.
  - Pass `workerIndex` into `claimEligibleJob(nowMs, workerIndex)`.
  - Prefer `host !== lastTenantByWorker[workerIndex]`; if only `lastTenant` matches and `accounts.some((_, idx) => idx !== workerIndex && lastTenantByWorker[idx] !== host)`, wait (`earliestWaitMs = Math.min(earliestWaitMs, 500)`) instead of claiming.
  - Set `lastTenantByWorker[workerIndex] = host` in `finally` before `notifyStateChange()`.

- [ ] **Step 4: Run `test/oracle/scan-queue.test.ts` to verify pass**
  - Run: `corepack pnpm exec vitest run test/oracle/scan-queue.test.ts`
  - Expected: PASS.

---

### Task 2: Add Worker Tenant Rotation to `src/oracle/fill-queue.mjs`

**Files:**
- Modify: `src/oracle/fill-queue.mjs:150-355`
- Test: `test/oracle/fill-queue.test.ts`

**Interfaces:**
- Internal to `runFillQueue`: `lastTenantByWorker: Array<string | null>`, `claimEligibleItem(nowMs: number, workerIndex: number)`

- [ ] **Step 1: Write failing test in `test/oracle/fill-queue.test.ts`**
  - Test with 2 workers and `[client1/tenant-a, client2/tenant-b, client3/tenant-a]`: `W0` fills `tenant-a` first and finishes before `W1`; assert `W1` fills the second `tenant-a` item (not `W0`), and test deadlock-safe fallback when all workers share `tenant-a`.

- [ ] **Step 2: Run focused test to verify failure**
  - Run: `corepack pnpm exec vitest run test/oracle/fill-queue.test.ts`
  - Expected: FAIL (`W0` claims the second `tenant-a` item).

- [ ] **Step 3: Implement `lastTenantByWorker` rotation in `src/oracle/fill-queue.mjs`**
  - Mirror the exact same two-pass / alternate-worker check and `finally` update in `runFillQueue`.

- [ ] **Step 4: Run verification**
  - Run: `corepack pnpm exec vitest run test/oracle/scan-queue.test.ts test/oracle/fill-queue.test.ts`
  - Run: `corepack pnpm lint && corepack pnpm typecheck && corepack pnpm secrets && corepack pnpm docs:check && corepack pnpm paths:check`
  - Expected: All pass cleanly.

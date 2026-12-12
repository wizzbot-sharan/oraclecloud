// Status: DRAFT
/* global setTimeout, clearTimeout, AbortController, AbortSignal */
import { isTenantBlockError } from './scan-queue.mjs';
import { safeSubmissionUrl } from './fill-db.mjs';
import { safeFillDiagnostic } from './fill-diagnostics.mjs';

/**
 * @typedef {import('./fill-db.mjs').FillQueueItem} FillQueueItem
 */

/**
 * @typedef {{
 *   resolvedAnswerId?: string | null,
 *   jobKey: string,
 *   applywizzId: string,
 *   jobUrl: string,
 *   tenantHost: string,
 *   workerIndex: number,
 *   status: string,
 *   filledCount: number,
 *   prefilledCount: number,
 *   skippedCount: number,
 *   unmappedCount: number,
 *   failingQuestionKey?: string | null,
 *   failingStage?: string | null,
 *   errorCode?: string | null,
 *   errorMessage?: string | null,
 *   reportPath?: string | null,
 *   capturesDir?: string | null,
 *   submissionOutcome?: string | null,
 *   submissionUrl?: string | null,
 *   submissionReason?: string | null,
 *   sections?: any[],
 *   diagnostic?: any,
 *   durationMs: number,
 *   startedAt: Date,
 *   finishedAt: Date,
 * }} FillItemResult
 */

/**
 * Round-robin interleaves items by `applywizzId` (and rotates by `tenantHost`
 * within each client bucket) so parallel workers spread across distinct clients
 * and distinct Oracle tenants immediately.
 * @param {FillQueueItem[]} items
 * @returns {FillQueueItem[]}
 */
export function interleaveByClientAndTenant(items) {
  /** @type {Map<string, FillQueueItem[]>} */
  const byClient = new Map();
  for (const item of items) {
    const clientKey = (item.applywizzId || '').toLowerCase();
    const list = byClient.get(clientKey);
    if (list) list.push(item);
    else byClient.set(clientKey, [item]);
  }

  const clientQueues = [...byClient.values()];
  /** @type {FillQueueItem[]} */
  const result = [];
  let remaining = items.length;
  while (remaining > 0) {
    for (const q of clientQueues) {
      const next = q.shift();
      if (next) {
        result.push(next);
        remaining -= 1;
      }
    }
  }
  return result;
}

/**
 * @param {unknown} err
 * @returns {string}
 */
function toErrorCode(err) {
  const msg = err instanceof Error ? err.message : String(err || 'fill_failed');
  const firstToken = msg.split(/[:\s]/)[0]?.trim();
  return firstToken || 'fill_failed';
}

/**
 * Runs a pool of dry-run fill workers over `items` enforcing:
 * - Round-robin client + tenant interleaving
 * - Staggered worker startup (`0s`, `10s`, `20s`)
 * - 30s worker gap (`workerCooldownMs`)
 * - 60s per-client cooling-off (`clientCooldownMs`) + max 1 active job per client
 * - 60s per-tenant buffer (`tenantBufferMs`) + max 1 active job per tenant
 * - 5m watchdog timeout (`jobTimeoutMs`)
 * - 2-strike host circuit breaker (`blockThreshold`)
 * - Graceful `abortSignal` cancellation
 *
 * @param {{
 *   items: FillQueueItem[],
 *   workersCount: number,
 *   fillItemFn: (item: FillQueueItem, workerIndex: number, signal?: AbortSignal, recordCheckpoint?:(value:any)=>void) => Promise<{
 *     status: string,
 *     filledCount?: number,
 *     prefilledCount?: number,
 *     skippedCount?: number,
 *     unmappedCount?: number,
 *     failingQuestionKey?: string | null,
 *     failingStage?: string | null,
 *     errorCode?: string | null,
 *     errorMessage?: string | null,
 *     reportPath?: string | null,
 *     capturesDir?: string | null,
 *     submissionOutcome?: string | null,
 *     submissionUrl?: string | null,
 *     submissionReason?: string | null,
 *     sections?: any[],
 *     diagnostic?: any,
 *   }>,
 *   options?: {
 *     staggerMs?: number,
 *     workerCooldownMs?: number,
 *     clientCooldownMs?: number,
 *     tenantBufferMs?: number,
 *     jobTimeoutMs?: number,
 *     blockThreshold?: number,
 *     now?: () => number,
 *     sleep?: (ms: number, signal?: AbortSignal) => Promise<void>,
 *     abortSignal?: AbortSignal,
 *     onItemComplete?: (item: FillItemResult) => Promise<void> | void,
 *     onTenantPaused?: (info: { tenantHost: string, reason: string, pausedJobsCount: number }) => void,
 *   }
 * }} params
 */
export async function runFillQueue({ items, workersCount, fillItemFn, options = {} }) {
  const staggerMs = options.staggerMs ?? 10_000;
  const workerCooldownMs = options.workerCooldownMs ?? 30_000;
  const clientCooldownMs = options.clientCooldownMs ?? 60_000;
  const tenantBufferMs = options.tenantBufferMs ?? 60_000;
  const jobTimeoutMs = options.jobTimeoutMs ?? 600_000;
  const blockThreshold = options.blockThreshold ?? 2;
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? ((/** @type {number} */ ms, /** @type {AbortSignal | undefined} */ signal) => /** @type {Promise<void>} */ (new Promise((resolve) => {
    if (signal?.aborted) {
      resolve(undefined);
      return;
    }
    const id = setTimeout(() => resolve(undefined), ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(id);
      resolve(undefined);
    }, { once: true });
  })));
  const abortSignal = options.abortSignal;

  const effectiveWorkers = Math.max(1, Math.min(workersCount, items.length || 1));
  const pending = interleaveByClientAndTenant(items);

  /** @type {Set<string>} */
  const activeClients = new Set();
  /** @type {Map<string, number>} */
  const clientReadyAt = new Map();
  /** @type {Set<string>} */
  const activeTenants = new Set();
  /** @type {Map<string, number>} */
  const tenantReadyAt = new Map();
  /** @type {Map<string, number>} */
  const consecutiveBlocks = new Map();
  /** @type {Set<string>} */
  const pausedTenants = new Set();
  /** @type {Array<string | null>} */
  const lastTenantByWorker = Array.from({ length: effectiveWorkers }, () => null);
  /** @type {FillItemResult[]} */
  const results = [];

  /** @type {Array<() => void>} */
  let stateWaiters = [];
  const notifyStateChange = () => {
    const current = stateWaiters;
    stateWaiters = [];
    for (const wake of current) wake();
  };

  /** @param {number} maxWaitMs */
  const waitForNextTick = async (maxWaitMs) => {
    if (maxWaitMs <= 0 || abortSignal?.aborted) return;
    await Promise.race([
      sleep(maxWaitMs, abortSignal),
      new Promise((resolve) => {
        stateWaiters.push(/** @type {() => void} */ (resolve));
      }),
    ]);
  };

  /** @param {FillItemResult} result */
  const recordResult = async (result) => {
    results.push(result);
    if (options.onItemComplete) {
      await options.onItemComplete(result);
    }
  };

  /** @param {string} tenantHost @param {string} reason */
  const pauseTenant = async (tenantHost, reason) => {
    if (pausedTenants.has(tenantHost)) return;
    pausedTenants.add(tenantHost);
    /** @type {FillQueueItem[]} */
    const removed = [];
    for (let i = pending.length - 1; i >= 0; i -= 1) {
      const candidate = pending[i];
      if (candidate && candidate.tenantHost.toLowerCase() === tenantHost) {
        pending.splice(i, 1);
        removed.unshift(candidate);
      }
    }
    const ts = new Date(now());
    for (const candidate of removed) {
      await recordResult({
        resolvedAnswerId: candidate.resolvedAnswerId ?? null,
        jobKey: candidate.jobKey,
        applywizzId: candidate.applywizzId,
        jobUrl: safeSubmissionUrl(candidate.jobUrl),
        tenantHost: candidate.tenantHost,
        workerIndex: -1,
        status: 'paused_tenant',
        filledCount: 0,
        prefilledCount: 0,
        skippedCount: 0,
        unmappedCount: 0,
        errorCode: 'tenant_paused',
        errorMessage: reason,
        durationMs: 0,
        startedAt: ts,
        finishedAt: ts,
      });
    }
    if (options.onTenantPaused) {
      options.onTenantPaused({ tenantHost, reason, pausedJobsCount: removed.length });
    }
  };

  /**
   * Returns true if another worker in the pool can take `host` without repeating its last tenant.
   * @param {number} workerIndex
   * @param {string} host
   */
  const hasAlternateWorkerForTenant = (workerIndex, host) => effectiveWorkers > 1
    && lastTenantByWorker.some((lastHost, idx) => idx !== workerIndex && lastHost !== host);

  /**
   * @param {number} nowMs
   * @param {number} workerIndex
   * @returns {{ item?: FillQueueItem, nextWaitMs: number }}
   */
  const claimEligibleItem = (nowMs, workerIndex) => {
    let earliestWaitMs = Infinity;
    const workerLastHost = lastTenantByWorker[workerIndex] ?? null;
    let fallbackIdx = -1;

    for (let i = 0; i < pending.length; i += 1) {
      const item = pending[i];
      if (!item) continue;
      const host = (item.tenantHost || 'unknown').toLowerCase();
      const clientKey = (item.applywizzId || '').toLowerCase();

      if (pausedTenants.has(host)) {
        pending.splice(i, 1);
        i -= 1;
        continue;
      }
      if (activeTenants.has(host) || activeClients.has(clientKey)) {
        earliestWaitMs = Math.min(earliestWaitMs, 1_000);
        continue;
      }
      const cReady = clientReadyAt.get(clientKey) ?? 0;
      if (nowMs < cReady) {
        earliestWaitMs = Math.min(earliestWaitMs, cReady - nowMs);
        continue;
      }
      const tReady = tenantReadyAt.get(host) ?? 0;
      if (nowMs < tReady) {
        earliestWaitMs = Math.min(earliestWaitMs, tReady - nowMs);
        continue;
      }
      if (workerLastHost === host) {
        if (hasAlternateWorkerForTenant(workerIndex, host)) {
          earliestWaitMs = Math.min(earliestWaitMs, 500);
        } else if (fallbackIdx === -1) {
          fallbackIdx = i;
        }
        continue;
      }

      pending.splice(i, 1);
      activeClients.add(clientKey);
      activeTenants.add(host);
      return { item, nextWaitMs: 0 };
    }

    if (fallbackIdx !== -1) {
      const [item] = pending.splice(fallbackIdx, 1);
      if (item) {
        activeClients.add((item.applywizzId || '').toLowerCase());
        activeTenants.add((item.tenantHost || 'unknown').toLowerCase());
        return { item, nextWaitMs: 0 };
      }
    }
    return { nextWaitMs: Number.isFinite(earliestWaitMs) ? earliestWaitMs : 500 };
  };

  /** @param {number} workerIndex */
  const runWorker = async (workerIndex) => {
    const initialDelay = workerIndex * staggerMs;
    if (initialDelay > 0 && !abortSignal?.aborted) {
      await sleep(initialDelay, abortSignal);
    }

    let workerReadyAt = 0;

    while (pending.length > 0 && !abortSignal?.aborted) {
      const nowMs = now();
      if (nowMs < workerReadyAt) {
        await sleep(workerReadyAt - nowMs, abortSignal);
        continue;
      }

      const { item, nextWaitMs } = claimEligibleItem(now(), workerIndex);
      if (!item) {
        if (pending.length === 0 || abortSignal?.aborted) break;
        await waitForNextTick(nextWaitMs);
        continue;
      }

      const host = (item.tenantHost || 'unknown').toLowerCase();
      const clientKey = (item.applywizzId || '').toLowerCase();
      const startedMs = now();
      const startedAt = new Date(startedMs);
      let timedOut = false;
      /** @type {any} */
      let checkpoint = null;
      /** @param {any} value */
      const recordCheckpoint = value => { checkpoint = safeFillDiagnostic({ ...value, code: 'fill_failed' }); };
      const timeoutAc = new AbortController();

      try {
        const outcome = await Promise.race([
          fillItemFn(item, workerIndex, abortSignal ? AbortSignal.any([timeoutAc.signal, abortSignal]) : timeoutAc.signal, recordCheckpoint),
          sleep(jobTimeoutMs, timeoutAc.signal).then(() => {
            if (timeoutAc.signal.aborted) return null;
            timedOut = true;
            timeoutAc.abort();
            throw new Error(`fill_timeout: exceeded ${jobTimeoutMs}ms`);
          }),
        ]);

        const finishedMs = now();
        const isSuccess = ['submit_visible', 'submitted_confirmed'].includes(outcome?.status || '');
        consecutiveBlocks.set(host, 0);

        await recordResult({
          resolvedAnswerId: item.resolvedAnswerId ?? null,
          jobKey: item.jobKey,
          applywizzId: item.applywizzId,
          jobUrl: safeSubmissionUrl(item.jobUrl),
          tenantHost: item.tenantHost,
          workerIndex,
          status: outcome?.status === 'submitted_confirmed' ? 'submitted_confirmed' : isSuccess ? 'submit_visible' : (outcome?.status || 'blocked'),
          submissionOutcome: outcome?.submissionOutcome ?? null,
          submissionUrl: outcome?.submissionUrl ?? null,
          submissionReason: outcome?.submissionReason ?? null,
          filledCount: outcome?.filledCount ?? 0,
          prefilledCount: outcome?.prefilledCount ?? 0,
          skippedCount: outcome?.skippedCount ?? 0,
          unmappedCount: outcome?.unmappedCount ?? 0,
          failingQuestionKey: outcome?.failingQuestionKey ?? null,
          failingStage: outcome?.failingStage ?? null,
          errorCode: outcome?.status === 'cancelled' ? 'aborted' : isSuccess ? null : (outcome?.errorCode ?? outcome?.submissionReason ?? 'fill_blocked'),
          errorMessage: outcome?.status === 'cancelled' ? 'aborted' : isSuccess ? null : (/^[a-z_]+$/.test(outcome?.errorCode || '') ? outcome?.errorCode : 'fill_blocked'),
          diagnostic: outcome?.diagnostic ? safeFillDiagnostic(outcome.diagnostic) : null,
          reportPath: outcome?.reportPath ?? null,
          capturesDir: outcome?.capturesDir ?? null,
          sections: outcome?.sections ?? [],
          durationMs: finishedMs - startedMs,
          startedAt,
          finishedAt: new Date(finishedMs),
        });
      } catch (err) {
        const finishedMs = now();
        const cancelled = Boolean(abortSignal?.aborted && !timedOut);
        const status = timedOut ? 'timed_out' : cancelled ? 'cancelled' : 'blocked';
        const rawCode = timedOut ? 'fill_timeout' : cancelled ? 'aborted' : toErrorCode(err);
        const errorCode = /^[a-z_]+$/.test(rawCode) ? rawCode : 'fill_failed';
        const last = /** @type {any} */ (checkpoint);
        const diagnostic = safeFillDiagnostic({ code: errorCode, failureSite: timedOut ? 'queue.item_timeout' : 'fill.unknown', lastActionSite: last?.failureSite, sectionKey: last?.sectionKey, questionKey: last?.questionKey, captureRef: last?.captureRef, captureStatus: last?.captureRef ? 'last_completed' : 'unavailable' });

        await recordResult({
          resolvedAnswerId: item.resolvedAnswerId ?? null,
          jobKey: item.jobKey,
          applywizzId: item.applywizzId,
          jobUrl: safeSubmissionUrl(item.jobUrl),
          tenantHost: item.tenantHost,
          workerIndex,
          status,
          filledCount: 0,
          prefilledCount: 0,
          skippedCount: 0,
          unmappedCount: 0,
          errorCode,
          errorMessage: errorCode,
          diagnostic,
          durationMs: finishedMs - startedMs,
          startedAt,
          finishedAt: new Date(finishedMs),
        });

        if (cancelled) {
          consecutiveBlocks.set(host, 0);
        } else if (isTenantBlockError(err)) {
          const strikes = (consecutiveBlocks.get(host) ?? 0) + 1;
          consecutiveBlocks.set(host, strikes);
          if (strikes >= blockThreshold) {
            await pauseTenant(host, `Paused after ${strikes} consecutive block errors (${errorCode})`);
          }
        } else {
          consecutiveBlocks.set(host, 0);
        }
      } finally {
        timeoutAc.abort();
        const doneMs = now();
        lastTenantByWorker[workerIndex] = host;
        activeClients.delete(clientKey);
        activeTenants.delete(host);
        clientReadyAt.set(clientKey, doneMs + clientCooldownMs);
        tenantReadyAt.set(host, doneMs + tenantBufferMs);
        workerReadyAt = doneMs + workerCooldownMs;
        notifyStateChange();
      }
    }
  };

  await Promise.all(Array.from({ length: effectiveWorkers }, (_, idx) => runWorker(idx)));

  if (abortSignal?.aborted && pending.length > 0) {
    while (pending.length > 0) {
      const remaining = pending.shift();
      if (!remaining) continue;
      const ts = new Date(now());
      await recordResult({
        resolvedAnswerId: remaining.resolvedAnswerId ?? null,
        jobKey: remaining.jobKey,
        applywizzId: remaining.applywizzId,
        jobUrl: safeSubmissionUrl(remaining.jobUrl),
        tenantHost: remaining.tenantHost,
        workerIndex: -1,
        status: 'cancelled',
        filledCount: 0,
        prefilledCount: 0,
        skippedCount: 0,
        unmappedCount: 0,
        errorCode: 'aborted',
        errorMessage: 'Fill batch aborted',
        durationMs: 0,
        startedAt: ts,
        finishedAt: ts,
      });
    }
  }

  return {
    results,
    succeededCount: results.filter(r => ['submit_visible', 'submitted_confirmed'].includes(r.status)).length,
    blockedCount: results.filter(r => ['blocked', 'submission_failed', 'submission_unknown'].includes(r.status)).length,
    timedOutCount: results.filter(r => r.status === 'timed_out').length,
    pausedCount: results.filter(r => r.status === 'paused_tenant').length,
    cancelledCount: results.filter(r => r.status === 'cancelled').length,
    pausedTenants: [...pausedTenants],
  };
}

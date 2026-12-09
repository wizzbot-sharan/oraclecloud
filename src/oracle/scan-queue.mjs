// Status: DRAFT
/* global setTimeout, clearTimeout, AbortController */
/**
 * @typedef {{
 *   jobKey?: string | null,
 *   jobUrl: string,
 *   tenantHost: string,
 * }} ScanQueueJob
 */

/**
 * @typedef {{
 *   index: number,
 *   email: string,
 *   surname?: string,
 * }} ScanAccount
 */

/**
 * @typedef {{
 *   jobKey?: string | null,
 *   jobUrl: string,
 *   tenantHost: string,
 *   workerIndex: number,
 *   status: 'succeeded' | 'failed' | 'timed_out' | 'paused_tenant' | 'cancelled',
 *   errorCode?: string | null,
 *   errorMessage?: string | null,
 *   durationMs: number,
 *   startedAt: Date,
 *   finishedAt: Date,
 * }} ScanItemResult
 */

/**
 * Round-robin interleaves queued jobs by `tenantHost` so parallel workers
 * immediately spread across distinct Oracle tenants.
 * @param {ScanQueueJob[]} jobs
 * @returns {ScanQueueJob[]}
 */
export function interleaveByTenant(jobs) {
  /** @type {Map<string, ScanQueueJob[]>} */
  const buckets = new Map();
  for (const job of jobs) {
    const host = (job.tenantHost || 'unknown').toLowerCase();
    const list = buckets.get(host);
    if (list) list.push(job);
    else buckets.set(host, [job]);
  }

  /** @type {ScanQueueJob[]} */
  const result = [];
  const queues = [...buckets.values()];
  let remaining = jobs.length;
  while (remaining > 0) {
    for (const q of queues) {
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
 * Classifies errors that indicate Oracle WAF/tenant blocking or service-level rejection.
 * @param {unknown} err
 * @returns {boolean}
 */
export function isTenantBlockError(err) {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /oracle_service_error|\b403\b|\b429\b|access denied|too many requests|blocked/i.test(msg);
}

/** Service or rate-limit signals that warrant pausing new claims across tenants. @param {unknown} err */
export function isOracleServiceError(err) {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /oracle_service_error|W4S-101|\b(?:HTTP )?(?:403|429)\b/i.test(msg) && !/captcha_detected/i.test(msg);
}

/**
 * Extracts a short, safe error code from an error instance.
 * @param {unknown} err
 * @returns {string}
 */
function toErrorCode(err) {
  const msg = err instanceof Error ? err.message : String(err || 'unknown_error');
  const firstToken = msg.split(/[:\s]/)[0]?.trim();
  return firstToken || 'unknown_error';
}

/**
 * Runs a pool of workers over `jobs` using `accounts`, enforcing:
 * - Round-robin tenant interleaving
 * - Staggered worker startup (`0s`, `10s`, `20s`)
 * - 1 active worker per `tenantHost` + post-finish `tenantBufferMs` (60s)
 * - Per-account `accountCooldownMs` (60s) between jobs
 * - Per-job watchdog timeout (`jobTimeoutMs`, 5m)
 * - Consecutive block-error circuit breaker per `tenantHost`
 * - Graceful `abortSignal` cancellation
 *
 * @param {{
 *   jobs: ScanQueueJob[],
 *   accounts: ScanAccount[],
 *   scanJobFn: (job: ScanQueueJob, account: ScanAccount, workerIndex: number, signal?: AbortSignal) => Promise<unknown>,
 *   options?: {
 *     staggerMs?: number,
 *     tenantBufferMs?: number,
 *     accountCooldownMs?: number,
 *     jobTimeoutMs?: number,
 *     blockThreshold?: number,
 *     serviceErrorPauseMs?: number,
 *     now?: () => number,
 *     sleep?: (ms: number, signal?: AbortSignal) => Promise<void>,
 *     abortSignal?: AbortSignal,
 *     onItemComplete?: (item: ScanItemResult) => Promise<void> | void,
 *     onTenantPaused?: (info: { tenantHost: string, reason: string, pausedJobsCount: number }) => void,
 *     onServiceErrorPause?: (info: { tenantHost: string, errorCode: string, pauseMs: number, resumeAt: Date }) => void,
 *   }
 * }} params
 */
export async function runScanQueue({ jobs, accounts, scanJobFn, options = {} }) {
  const staggerMs = options.staggerMs ?? 10_000;
  const tenantBufferMs = options.tenantBufferMs ?? 60_000;
  const accountCooldownMs = options.accountCooldownMs ?? 60_000;
  const jobTimeoutMs = options.jobTimeoutMs ?? 300_000;
  const blockThreshold = options.blockThreshold ?? 2;
  const serviceErrorPauseMs = options.serviceErrorPauseMs ?? 120_000;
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

  if (!Array.isArray(accounts) || accounts.length === 0) {
    throw new Error('missing_scan_accounts');
  }

  const pending = interleaveByTenant(jobs);
  /** @type {Set<string>} */
  const activeTenants = new Set();
  /** @type {Map<string, number>} */
  const tenantReadyAt = new Map();
  /** @type {Map<string, number>} */
  const consecutiveBlocks = new Map();
  /** @type {Set<string>} */
  const pausedTenants = new Set();
  /** @type {Array<string | null>} */
  const lastTenantByWorker = accounts.map(() => null);
  /** @type {ScanItemResult[]} */
  const results = [];
  let globalPauseUntil = 0;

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

  /** @param {ScanItemResult} item */
  const recordResult = async (item) => {
    results.push(item);
    if (options.onItemComplete) {
      await options.onItemComplete(item);
    }
  };

  /** @param {string} tenantHost @param {string} reason */
  const pauseTenant = async (tenantHost, reason) => {
    if (pausedTenants.has(tenantHost)) return;
    pausedTenants.add(tenantHost);
    /** @type {ScanQueueJob[]} */
    const removedItems = [];
    for (let i = pending.length - 1; i >= 0; i -= 1) {
      const candidate = pending[i];
      if (candidate && candidate.tenantHost.toLowerCase() === tenantHost) {
        pending.splice(i, 1);
        removedItems.unshift(candidate);
      }
    }
    const ts = new Date(now());
    for (const candidate of removedItems) {
      await recordResult({
        jobKey: candidate.jobKey ?? null,
        jobUrl: candidate.jobUrl,
        tenantHost: candidate.tenantHost,
        workerIndex: -1,
        status: 'paused_tenant',
        errorCode: 'tenant_paused',
        errorMessage: reason,
        durationMs: 0,
        startedAt: ts,
        finishedAt: ts,
      });
    }
    if (options.onTenantPaused) {
      options.onTenantPaused({ tenantHost, reason, pausedJobsCount: removedItems.length });
    }
  };

  /**
   * Returns true if another worker in the pool can take `host` without repeating its last tenant.
   * @param {number} workerIndex
   * @param {string} host
   */
  const hasAlternateWorkerForTenant = (workerIndex, host) => accounts.length > 1
    && lastTenantByWorker.some((lastHost, idx) => idx !== workerIndex && lastHost !== host);

  /**
   * Finds the first eligible job whose tenant is neither active, paused, nor in buffer,
   * preferring a tenant different from `lastTenantByWorker[workerIndex]` whenever another worker can take it.
   * @param {number} nowMs
   * @param {number} workerIndex
   * @returns {{ job?: ScanQueueJob, nextWaitMs: number }}
   */
  const claimEligibleJob = (nowMs, workerIndex) => {
    if (nowMs < globalPauseUntil) return { nextWaitMs: globalPauseUntil - nowMs };
    let earliestWaitMs = Infinity;
    const workerLastHost = lastTenantByWorker[workerIndex] ?? null;
    let fallbackIdx = -1;

    for (let i = 0; i < pending.length; i += 1) {
      const job = pending[i];
      if (!job) continue;
      const host = (job.tenantHost || 'unknown').toLowerCase();
      if (pausedTenants.has(host)) {
        pending.splice(i, 1);
        i -= 1;
        continue;
      }
      if (activeTenants.has(host)) {
        // Wait until another worker finishes on this host
        earliestWaitMs = Math.min(earliestWaitMs, 1_000);
        continue;
      }
      const readyAt = tenantReadyAt.get(host) ?? 0;
      if (nowMs < readyAt) {
        earliestWaitMs = Math.min(earliestWaitMs, readyAt - nowMs);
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
      activeTenants.add(host);
      return { job, nextWaitMs: 0 };
    }

    if (fallbackIdx !== -1) {
      const [job] = pending.splice(fallbackIdx, 1);
      if (job) {
        activeTenants.add((job.tenantHost || 'unknown').toLowerCase());
        return { job, nextWaitMs: 0 };
      }
    }
    return { nextWaitMs: Number.isFinite(earliestWaitMs) ? earliestWaitMs : 500 };
  };

  /**
   * @param {ScanAccount} account
   * @param {number} workerIndex
   */
  const runWorker = async (account, workerIndex) => {
    const initialDelay = workerIndex * staggerMs;
    if (initialDelay > 0 && !abortSignal?.aborted) {
      await sleep(initialDelay, abortSignal);
    }

    let accountReadyAt = 0;

    while (pending.length > 0 && !abortSignal?.aborted) {
      const nowMs = now();
      if (nowMs < accountReadyAt) {
        await sleep(accountReadyAt - nowMs, abortSignal);
        continue;
      }

      const { job, nextWaitMs } = claimEligibleJob(now(), workerIndex);
      if (!job) {
        if (pending.length === 0 || abortSignal?.aborted) break;
        await waitForNextTick(nextWaitMs);
        continue;
      }

      const host = (job.tenantHost || 'unknown').toLowerCase();
      const startedMs = now();
      const startedAt = new Date(startedMs);
      let timedOut = false;
      const timeoutAc = new AbortController();

      try {
        await Promise.race([
          scanJobFn(job, account, workerIndex, timeoutAc.signal),
          sleep(jobTimeoutMs, timeoutAc.signal).then(() => {
            if (timeoutAc.signal.aborted) return;
            timedOut = true;
            throw new Error(`scan_timeout: exceeded ${jobTimeoutMs}ms`);
          }),
        ]);

        const finishedMs = now();
        consecutiveBlocks.set(host, 0);
        await recordResult({
          jobKey: job.jobKey ?? null,
          jobUrl: job.jobUrl,
          tenantHost: job.tenantHost,
          workerIndex,
          status: 'succeeded',
          errorCode: null,
          errorMessage: null,
          durationMs: finishedMs - startedMs,
          startedAt,
          finishedAt: new Date(finishedMs),
        });
      } catch (err) {
        const finishedMs = now();
        const errMsg = err instanceof Error ? err.message : String(err);
        const status = timedOut ? 'timed_out' : 'failed';
        const errorCode = timedOut ? 'scan_timeout' : toErrorCode(err);

        if (isOracleServiceError(err)) {
          globalPauseUntil = Math.max(globalPauseUntil, finishedMs + serviceErrorPauseMs);
          options.onServiceErrorPause?.({ tenantHost: host, errorCode, pauseMs: serviceErrorPauseMs, resumeAt: new Date(globalPauseUntil) });
        }

        await recordResult({
          jobKey: job.jobKey ?? null,
          jobUrl: job.jobUrl,
          tenantHost: job.tenantHost,
          workerIndex,
          status,
          errorCode,
          errorMessage: errMsg.slice(0, 500),
          durationMs: finishedMs - startedMs,
          startedAt,
          finishedAt: new Date(finishedMs),
        });

        if (isTenantBlockError(err)) {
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
        activeTenants.delete(host);
        tenantReadyAt.set(host, doneMs + tenantBufferMs);
        accountReadyAt = doneMs + accountCooldownMs;
        notifyStateChange();
      }
    }
  };

  await Promise.all(accounts.map((account, idx) => runWorker(account, idx)));

  if (abortSignal?.aborted && pending.length > 0) {
    while (pending.length > 0) {
      const remaining = pending.shift();
      if (!remaining) continue;
      const ts = new Date(now());
      await recordResult({
        jobKey: remaining.jobKey ?? null,
        jobUrl: remaining.jobUrl,
        tenantHost: remaining.tenantHost,
        workerIndex: -1,
        status: 'cancelled',
        errorCode: 'aborted',
        errorMessage: 'Scan batch aborted',
        durationMs: 0,
        startedAt: ts,
        finishedAt: ts,
      });
    }
  }

  return {
    results,
    succeededCount: results.filter(r => r.status === 'succeeded').length,
    failedCount: results.filter(r => r.status === 'failed').length,
    timedOutCount: results.filter(r => r.status === 'timed_out').length,
    pausedCount: results.filter(r => r.status === 'paused_tenant').length,
    cancelledCount: results.filter(r => r.status === 'cancelled').length,
    pausedTenants: [...pausedTenants],
  };
}

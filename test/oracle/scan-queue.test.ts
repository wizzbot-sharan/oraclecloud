import { describe, it, expect } from 'vitest';
import { interleaveByTenant, isTenantBlockError, isOracleServiceError, runScanQueue } from '../../src/oracle/scan-queue.mjs';

/**
 * Creates a deterministic virtual clock + sleep pair for fast queue unit tests.
 */
function createVirtualClock() {
  let currentMs = 0;
  const waiters: Array<{ at: number; resolve: () => void }> = [];
  let pumpScheduled = false;

  const pump = () => {
    pumpScheduled = false;
    if (waiters.length === 0) return;
    waiters.sort((a, b) => a.at - b.at);
    const earliest = waiters[0]?.at ?? currentMs;
    if (earliest > currentMs) currentMs = earliest;
    while (waiters.length > 0 && (waiters[0]?.at ?? Infinity) <= currentMs) {
      const next = waiters.shift();
      next?.resolve();
    }
    if (waiters.length > 0 && !pumpScheduled) {
      pumpScheduled = true;
      setTimeout(pump, 0);
    }
  };

  const now = () => currentMs;
  const sleep = (ms: number, signal?: AbortSignal): Promise<void> => {
    if (ms <= 0 || signal?.aborted) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const entry = { at: currentMs + ms, resolve };
      waiters.push(entry);
      signal?.addEventListener('abort', () => {
        const idx = waiters.indexOf(entry);
        if (idx !== -1) waiters.splice(idx, 1);
        resolve();
      }, { once: true });
      if (!pumpScheduled) {
        pumpScheduled = true;
        setTimeout(pump, 0);
      }
    });
  };

  return { now, sleep };
}

describe('scan-queue', () => {
  it('interleaves jobs round-robin by tenantHost', () => {
    const input = [
      { jobKey: 'job_1', jobUrl: 'https://a.example/1', tenantHost: 'a.example' },
      { jobKey: 'job_2', jobUrl: 'https://a.example/2', tenantHost: 'a.example' },
      { jobKey: 'job_3', jobUrl: 'https://a.example/3', tenantHost: 'a.example' },
      { jobKey: 'job_4', jobUrl: 'https://b.example/1', tenantHost: 'b.example' },
      { jobKey: 'job_5', jobUrl: 'https://b.example/2', tenantHost: 'b.example' },
      { jobKey: 'job_6', jobUrl: 'https://c.example/1', tenantHost: 'c.example' },
    ];

    const interleaved = interleaveByTenant(input);
    expect(interleaved.map(j => j.jobKey)).toEqual([
      'job_1', 'job_4', 'job_6', 'job_2', 'job_5', 'job_3'
    ]);
  });

  it('classifies tenant block errors accurately', () => {
    expect(isTenantBlockError(new Error('oracle_service_error'))).toBe(true);
    expect(isTenantBlockError(new Error('HTTP 429 Too Many Requests'))).toBe(true);
    expect(isTenantBlockError(new Error('HTTP 403 Forbidden'))).toBe(true);
    expect(isTenantBlockError(new Error('unknown_otp_layout'))).toBe(false);
  });

  it('limits the global pause classifier to service errors', () => {
    for (const message of ['oracle_service_error', 'HTTP 403', 'HTTP 429', 'W4S-101']) expect(isOracleServiceError(new Error(message))).toBe(true);
    for (const message of ['captcha_detected', 'blocked', 'unknown_state', 'HTTP 500']) expect(isOracleServiceError(new Error(message))).toBe(false);
  });

  it('pauses new claims across tenants for 120 seconds after a service error', async () => {
    const clock = createVirtualClock();
    const starts: number[] = [];
    const pauses: number[] = [];
    await runScanQueue({
      jobs: [{ jobKey: 'job_1', jobUrl: 'https://a.example/1', tenantHost: 'a.example' }, { jobKey: 'job_2', jobUrl: 'https://b.example/2', tenantHost: 'b.example' }],
      accounts: [{ index: 0, email: 'synthetic@example.test' }],
      scanJobFn: async () => { starts.push(clock.now()); if (starts.length === 1) throw new Error('oracle_service_error'); },
      options: { now: clock.now, sleep: clock.sleep, staggerMs: 0, tenantBufferMs: 0, accountCooldownMs: 0, jobTimeoutMs: 300_000, onServiceErrorPause: info => pauses.push(info.pauseMs) },
    });
    expect(starts).toEqual([0, 120_000]);
    expect(pauses).toEqual([120_000]);
  });

  it('staggers 3 workers at 0s, 10s, 20s and assigns dedicated accounts', async () => {
    const clock = createVirtualClock();
    const starts: Array<{ jobKey: string | null | undefined; email: string; workerIndex: number; at: number }> = [];
    const accounts = [
      { index: 0, email: 'w1@example.test' },
      { index: 1, email: 'w2@example.test' },
      { index: 2, email: 'w3@example.test' },
    ];
    const jobs = [
      { jobKey: 'job_1', jobUrl: 'https://a.example/1', tenantHost: 'a.example' },
      { jobKey: 'job_2', jobUrl: 'https://b.example/1', tenantHost: 'b.example' },
      { jobKey: 'job_3', jobUrl: 'https://c.example/1', tenantHost: 'c.example' },
    ];

    const summary = await runScanQueue({
      jobs,
      accounts,
      scanJobFn: async (job, account, workerIndex) => {
        starts.push({ jobKey: job.jobKey, email: account.email, workerIndex, at: clock.now() });
        return { ok: true };
      },
      options: {
        staggerMs: 10_000,
        tenantBufferMs: 30_000,
        accountCooldownMs: 30_000,
        now: clock.now,
        sleep: clock.sleep,
      },
    });

    expect(summary.succeededCount).toBe(3);
    expect(starts).toEqual([
      { jobKey: 'job_1', email: 'w1@example.test', workerIndex: 0, at: 0 },
      { jobKey: 'job_2', email: 'w2@example.test', workerIndex: 1, at: 10_000 },
      { jobKey: 'job_3', email: 'w3@example.test', workerIndex: 2, at: 20_000 },
    ]);
  });

  it('enforces 30s tenant buffer and pulls ahead to ready tenants', async () => {
    const clock = createVirtualClock();
    const events: Array<{ jobKey: string | null | undefined; workerIndex: number; at: number }> = [];
    const accounts = [
      { index: 0, email: 'w1@example.test' },
      { index: 1, email: 'w2@example.test' },
    ];
    // Interleaved order will be: a1, b1, a2
    const jobs = [
      { jobKey: 'a1', jobUrl: 'https://a.example/1', tenantHost: 'a.example' },
      { jobKey: 'a2', jobUrl: 'https://a.example/2', tenantHost: 'a.example' },
      { jobKey: 'b1', jobUrl: 'https://b.example/1', tenantHost: 'b.example' },
    ];

    const summary = await runScanQueue({
      jobs,
      accounts,
      scanJobFn: async (job, _account, workerIndex) => {
        events.push({ jobKey: job.jobKey, workerIndex, at: clock.now() });
        return { ok: true };
      },
      options: {
        staggerMs: 10_000,
        tenantBufferMs: 30_000,
        accountCooldownMs: 30_000,
        now: clock.now,
        sleep: clock.sleep,
      },
    });

    expect(summary.succeededCount).toBe(3);
    // a1 at t=0 (finishes at t=0, tenantA ready at 30_000, w0 ready at 30_000)
    // b1 at t=10_000 on w1
    // a2 must wait until >= 30_000 on w0
    const a2Event = events.find(e => e.jobKey === 'a2');
    expect(a2Event?.at).toBeGreaterThanOrEqual(30_000);
  });

  it('enforces 30s account cooldown before a worker takes its next job', async () => {
    const clock = createVirtualClock();
    const starts: Array<{ jobKey: string | null | undefined; at: number }> = [];
    const accounts = [{ index: 0, email: 'w1@example.test' }];
    const jobs = [
      { jobKey: 'job_1', jobUrl: 'https://a.example/1', tenantHost: 'a.example' },
      { jobKey: 'job_2', jobUrl: 'https://b.example/1', tenantHost: 'b.example' },
    ];

    const summary = await runScanQueue({
      jobs,
      accounts,
      scanJobFn: async (job) => {
        starts.push({ jobKey: job.jobKey, at: clock.now() });
        return { ok: true };
      },
      options: {
        staggerMs: 0,
        tenantBufferMs: 30_000,
        accountCooldownMs: 30_000,
        now: clock.now,
        sleep: clock.sleep,
      },
    });

    expect(summary.succeededCount).toBe(2);
    expect(starts).toEqual([
      { jobKey: 'job_1', at: 0 },
      { jobKey: 'job_2', at: 30_000 },
    ]);
  });

  it('times out a stalled job at 5 minutes (300_000ms) and continues', async () => {
    const clock = createVirtualClock();
    const accounts = [{ index: 0, email: 'w1@example.test' }];
    const jobs = [
      { jobKey: 'hung', jobUrl: 'https://a.example/1', tenantHost: 'a.example' },
      { jobKey: 'ok', jobUrl: 'https://b.example/1', tenantHost: 'b.example' },
    ];
    let hungSignal: AbortSignal | undefined;

    const summary = await runScanQueue({
      jobs,
      accounts,
      scanJobFn: async (job, _account, _workerIndex, signal) => {
        if (job.jobKey === 'hung') {
          hungSignal = signal;
          await new Promise(() => {}); // never resolves
        }
        return { ok: true };
      },
      options: {
        staggerMs: 0,
        tenantBufferMs: 30_000,
        accountCooldownMs: 30_000,
        jobTimeoutMs: 300_000,
        now: clock.now,
        sleep: clock.sleep,
      },
    });

    expect(summary.timedOutCount).toBe(1);
    expect(summary.succeededCount).toBe(1);
    expect(hungSignal?.aborted).toBe(true);
    expect(summary.results.find(r => r.jobKey === 'hung')?.errorCode).toBe('scan_timeout');
  });

  it('pauses a tenant after 2 consecutive block errors and marks remaining tenant jobs paused_tenant', async () => {
    const clock = createVirtualClock();
    const pausedEvents: Array<{ tenantHost: string; reason: string; pausedJobsCount: number }> = [];
    const accounts = [{ index: 0, email: 'w1@example.test' }];
    const jobs = [
      { jobKey: 'a1', jobUrl: 'https://blocked.example/1', tenantHost: 'blocked.example' },
      { jobKey: 'a2', jobUrl: 'https://blocked.example/2', tenantHost: 'blocked.example' },
      { jobKey: 'a3', jobUrl: 'https://blocked.example/3', tenantHost: 'blocked.example' },
      { jobKey: 'b1', jobUrl: 'https://ok.example/1', tenantHost: 'ok.example' },
    ];

    const summary = await runScanQueue({
      jobs,
      accounts,
      scanJobFn: async (job) => {
        if (job.tenantHost === 'blocked.example') {
          throw new Error('oracle_service_error');
        }
        return { ok: true };
      },
      options: {
        staggerMs: 0,
        tenantBufferMs: 30_000,
        accountCooldownMs: 30_000,
        blockThreshold: 2,
        now: clock.now,
        sleep: clock.sleep,
        onTenantPaused: (info) => pausedEvents.push(info),
      },
    });

    expect(summary.failedCount).toBe(2);
    expect(summary.pausedCount).toBe(1);
    expect(summary.succeededCount).toBe(1);
    expect(summary.pausedTenants).toEqual(['blocked.example']);
    expect(pausedEvents).toHaveLength(1);
    expect(pausedEvents[0]?.pausedJobsCount).toBe(1);
    expect(summary.results.find(r => r.jobKey === 'a3')?.status).toBe('paused_tenant');
  });

  it('stops dequeuing on abortSignal and marks remaining jobs cancelled', async () => {
    const clock = createVirtualClock();
    const ac = new AbortController();
    const accounts = [{ index: 0, email: 'w1@example.test' }];
    const jobs = [
      { jobKey: 'job_1', jobUrl: 'https://a.example/1', tenantHost: 'a.example' },
      { jobKey: 'job_2', jobUrl: 'https://b.example/1', tenantHost: 'b.example' },
    ];

    const summary = await runScanQueue({
      jobs,
      accounts,
      scanJobFn: async () => {
        ac.abort();
        return { ok: true };
      },
      options: {
        staggerMs: 0,
        tenantBufferMs: 30_000,
        accountCooldownMs: 30_000,
        abortSignal: ac.signal,
        now: clock.now,
        sleep: clock.sleep,
      },
    });

    expect(summary.succeededCount).toBe(1);
    expect(summary.cancelledCount).toBe(1);
    expect(summary.results.find(r => r.jobKey === 'job_2')?.status).toBe('cancelled');
  });

  it('defaults to 60s tenantBufferMs and 60s accountCooldownMs when options are omitted', async () => {
    const clock = createVirtualClock();
    const starts: Array<{ jobKey: string | null | undefined; workerIndex: number; at: number }> = [];
    const accounts = [
      { index: 0, email: 'w1@example.test' },
      { index: 1, email: 'w2@example.test' },
    ];
    const jobs = [
      { jobKey: 'a1', jobUrl: 'https://a.example/1', tenantHost: 'a.example' },
      { jobKey: 'a2', jobUrl: 'https://a.example/2', tenantHost: 'a.example' },
      { jobKey: 'b1', jobUrl: 'https://b.example/1', tenantHost: 'b.example' },
    ];

    const summary = await runScanQueue({
      jobs,
      accounts,
      scanJobFn: async (job, _account, workerIndex) => {
        starts.push({ jobKey: job.jobKey, workerIndex, at: clock.now() });
        return { ok: true };
      },
      options: {
        staggerMs: 0,
        now: clock.now,
        sleep: clock.sleep,
      },
    });

    expect(summary.succeededCount).toBe(3);
    expect(starts.find(s => s.jobKey === 'a2')?.at).toBe(60_000);
  });

  it('prevents a worker from taking the same tenant consecutively when another worker can take it', async () => {
    const clock = createVirtualClock();
    const starts: Array<{ jobKey: string | null | undefined; workerIndex: number }> = [];
    const accounts = [
      { index: 0, email: 'w1@example.test' },
      { index: 1, email: 'w2@example.test' },
    ];
    const jobs = [
      { jobKey: 'a1', jobUrl: 'https://a.example/1', tenantHost: 'a.example' },
      { jobKey: 'b1', jobUrl: 'https://b.example/1', tenantHost: 'b.example' },
      { jobKey: 'a2', jobUrl: 'https://a.example/2', tenantHost: 'a.example' },
    ];

    const summary = await runScanQueue({
      jobs,
      accounts,
      scanJobFn: async (job, _account, workerIndex) => {
        starts.push({ jobKey: job.jobKey, workerIndex });
        // W0 finishes a1 quickly (100ms), while W1 takes 5000ms on b1.
        // W0 becomes free first, yet must wait for W1 to take a2.
        await clock.sleep(workerIndex === 0 ? 100 : 5_000);
        return { ok: true };
      },
      options: {
        staggerMs: 0,
        tenantBufferMs: 0,
        accountCooldownMs: 0,
        now: clock.now,
        sleep: clock.sleep,
      },
    });

    expect(summary.succeededCount).toBe(3);
    expect(starts.find(s => s.jobKey === 'a2')?.workerIndex).toBe(1);
  });

  it('does not deadlock when all workers share the same last tenant or only 1 worker runs', async () => {
    const clock = createVirtualClock();
    const summaryMulti = await runScanQueue({
      jobs: [
        { jobKey: 'a1', jobUrl: 'https://a.example/1', tenantHost: 'a.example' },
        { jobKey: 'a2', jobUrl: 'https://a.example/2', tenantHost: 'a.example' },
        { jobKey: 'a3', jobUrl: 'https://a.example/3', tenantHost: 'a.example' },
      ],
      accounts: [
        { index: 0, email: 'w1@example.test' },
        { index: 1, email: 'w2@example.test' },
      ],
      scanJobFn: async () => ({ ok: true }),
      options: { staggerMs: 0, tenantBufferMs: 1_000, accountCooldownMs: 1_000, now: clock.now, sleep: clock.sleep },
    });
    expect(summaryMulti.succeededCount).toBe(3);

    const summarySingle = await runScanQueue({
      jobs: [
        { jobKey: 'a1', jobUrl: 'https://a.example/1', tenantHost: 'a.example' },
        { jobKey: 'a2', jobUrl: 'https://a.example/2', tenantHost: 'a.example' },
      ],
      accounts: [{ index: 0, email: 'w1@example.test' }],
      scanJobFn: async () => ({ ok: true }),
      options: { staggerMs: 0, tenantBufferMs: 1_000, accountCooldownMs: 1_000, now: clock.now, sleep: clock.sleep },
    });
    expect(summarySingle.succeededCount).toBe(2);
  });
});

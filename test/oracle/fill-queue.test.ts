import { describe, it, expect } from 'vitest';
import { interleaveByClientAndTenant, runFillQueue } from '../../src/oracle/fill-queue.mjs';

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

const makeItem = (jobKey: string, applywizzId: string, tenantHost: string) => ({
  resolvedAnswerId: `ra-${jobKey}-${applywizzId}`,
  scanDigest: 'synthetic-scan-digest',
  answersDigest: 'synthetic-answer-digest',
  jobKey,
  applywizzId,
  jobUrl: `https://${tenantHost}/job/${jobKey}`,
  tenantHost,
  email: `${applywizzId.toLowerCase()}@company.test`,
  scanMap: { sections: [] },
  answers: [],
  status: 'ready',
});

describe('fill-queue', () => {
  it('counts a confirmed submission as success and an ambiguous outcome as attention required', async () => {
    const item = makeItem('job_410', 'CLIENT-1', 'tenant.example');
    const confirmed = await runFillQueue({ items: [item], workersCount: 1, fillItemFn: async () => ({ status: 'submitted_confirmed' }), options: { staggerMs: 0, workerCooldownMs: 0, clientCooldownMs: 0, tenantBufferMs: 0, jobTimeoutMs: 1000, sleep: async () => {} } });
    const unknown = await runFillQueue({ items: [item], workersCount: 1, fillItemFn: async () => ({ status: 'submission_unknown', submissionReason: 'confirmation_not_detected' }), options: { staggerMs: 0, workerCooldownMs: 0, clientCooldownMs: 0, tenantBufferMs: 0, jobTimeoutMs: 1000, sleep: async () => {} } });
    expect(confirmed).toMatchObject({ succeededCount: 1, blockedCount: 0, results: [{ status: 'submitted_confirmed' }] });
    expect(unknown).toMatchObject({ succeededCount: 0, blockedCount: 1, results: [{ status: 'submission_unknown', errorCode: 'confirmation_not_detected' }] });
  });

  it('interleaves items round-robin by client and tenant so consecutive items spread across clients', () => {
    const items = [
      makeItem('job_1', 'AWL-A', 't1.example'),
      makeItem('job_2', 'AWL-A', 't2.example'),
      makeItem('job_3', 'AWL-B', 't1.example'),
      makeItem('job_4', 'AWL-B', 't3.example'),
      makeItem('job_5', 'AWL-C', 't2.example'),
    ];
    const ordered = interleaveByClientAndTenant(items);
    expect(ordered.map(i => `${i.applywizzId}:${i.jobKey}`)).toEqual([
      'AWL-A:job_1',
      'AWL-B:job_3',
      'AWL-C:job_5',
      'AWL-A:job_2',
      'AWL-B:job_4',
    ]);
  });

  it('staggers 3 workers at 0s/10s/20s and enforces 30s worker gap', async () => {
    const clock = createVirtualClock();
    const starts: Array<{ key: string; worker: number; at: number }> = [];
    const items = [
      makeItem('job_1', 'AWL-A', 't1.example'),
      makeItem('job_2', 'AWL-B', 't2.example'),
      makeItem('job_3', 'AWL-C', 't3.example'),
      makeItem('job_4', 'AWL-D', 't4.example'),
    ];

    const summary = await runFillQueue({
      items,
      workersCount: 3,
      fillItemFn: async (item, workerIndex) => {
        starts.push({ key: item.jobKey, worker: workerIndex, at: clock.now() });
        return { status: 'submit_visible', filledCount: 5, prefilledCount: 0, skippedCount: 0, unmappedCount: 0 };
      },
      options: {
        staggerMs: 10_000,
        workerCooldownMs: 30_000,
        clientCooldownMs: 60_000,
        tenantBufferMs: 30_000,
        now: clock.now,
        sleep: clock.sleep,
      },
    });

    expect(summary.succeededCount).toBe(4);
    expect(starts.slice(0, 3)).toEqual([
      { key: 'job_1', worker: 0, at: 0 },
      { key: 'job_2', worker: 1, at: 10_000 },
      { key: 'job_3', worker: 2, at: 20_000 },
    ]);
    expect(starts[3]).toEqual({ key: 'job_4', worker: 0, at: 30_000 });
  });

  it('enforces 60s per-client cooling-off period while pulling ahead to ready clients', async () => {
    const clock = createVirtualClock();
    const starts: Array<{ key: string; client: string; at: number }> = [];
    const items = [
      makeItem('job_1', 'AWL-A', 't1.example'),
      makeItem('job_2', 'AWL-A', 't2.example'),
      makeItem('job_3', 'AWL-B', 't3.example'),
    ];

    const summary = await runFillQueue({
      items,
      workersCount: 2,
      fillItemFn: async (item) => {
        starts.push({ key: item.jobKey, client: item.applywizzId, at: clock.now() });
        return { status: 'submit_visible', filledCount: 1, prefilledCount: 0, skippedCount: 0, unmappedCount: 0 };
      },
      options: {
        staggerMs: 10_000,
        workerCooldownMs: 30_000,
        clientCooldownMs: 60_000,
        tenantBufferMs: 30_000,
        now: clock.now,
        sleep: clock.sleep,
      },
    });

    expect(summary.succeededCount).toBe(3);
    const secondA = starts.find(s => s.key === 'job_2');
    expect(secondA?.at).toBeGreaterThanOrEqual(60_000);
  });

  it('pauses tenant after 2 consecutive block errors and does not trip on captcha_detected', async () => {
    const clock = createVirtualClock();
    const items = [
      makeItem('job_1', 'AWL-A', 'blocked.example'),
      makeItem('job_2', 'AWL-B', 'blocked.example'),
      makeItem('job_3', 'AWL-C', 'blocked.example'),
      makeItem('job_4', 'AWL-D', 'cap.example'),
      makeItem('job_5', 'AWL-E', 'cap.example'),
    ];

    const summary = await runFillQueue({
      items,
      workersCount: 1,
      fillItemFn: async (item) => {
        if (item.tenantHost === 'blocked.example') throw new Error('oracle_service_error');
        throw new Error('captcha_detected');
      },
      options: {
        staggerMs: 0,
        workerCooldownMs: 30_000,
        clientCooldownMs: 60_000,
        tenantBufferMs: 30_000,
        blockThreshold: 2,
        now: clock.now,
        sleep: clock.sleep,
      },
    });

    expect(summary.pausedTenants).toEqual(['blocked.example']);
    expect(summary.pausedCount).toBe(1);
    expect(summary.blockedCount).toBe(4); // 2 on blocked.example + 2 captcha_detected on cap.example
  });

  it('aborts hung fill at 5m timeout and supports abortSignal cancellation', async () => {
    const clock = createVirtualClock();
    const ac = new AbortController();
    let hungAborted = false;
    const items = [
      makeItem('job_1', 'AWL-A', 't1.example'),
      makeItem('job_2', 'AWL-B', 't2.example'),
      makeItem('job_3', 'AWL-C', 't3.example'),
    ];

    const summary = await runFillQueue({
      items,
      workersCount: 1,
      fillItemFn: async (item, _workerIdx, signal, recordCheckpoint) => {
        if (item.jobKey === 'job_1') {
          recordCheckpoint?.({ failureSite: 'fill.repeater.write', sectionKey: 's1', questionKey: 's1:f1' });
          signal?.addEventListener('abort', () => { hungAborted = true; }, { once: true });
          await new Promise(() => {});
        }
        ac.abort();
        return { status: 'submit_visible', filledCount: 1, prefilledCount: 0, skippedCount: 0, unmappedCount: 0 };
      },
      options: {
        staggerMs: 0,
        workerCooldownMs: 30_000,
        clientCooldownMs: 60_000,
        tenantBufferMs: 30_000,
        jobTimeoutMs: 300_000,
        abortSignal: ac.signal,
        now: clock.now,
        sleep: clock.sleep,
      },
    });

    expect(hungAborted).toBe(true);
    expect(summary.timedOutCount).toBe(1);
    expect(summary.results.find(result => result.jobKey === 'job_1')?.diagnostic).toMatchObject({ failureSite: 'queue.item_timeout', lastActionSite: 'fill.repeater.write', sectionKey: 's1', questionKey: 's1:f1', captureStatus: 'unavailable' });
    expect(summary.succeededCount).toBe(1);
    expect(summary.cancelledCount).toBe(1);
  });

  it('keeps timeout checkpoints separate across workers', async () => {
    const clock = createVirtualClock();
    const summary = await runFillQueue({
      items: [makeItem('job_1', 'AWL-A', 't1.example'), makeItem('job_2', 'AWL-B', 't2.example')],
      workersCount: 2,
      fillItemFn: async (item, _worker, _signal, recordCheckpoint) => {
        recordCheckpoint?.({ failureSite: 'fill.repeater.write', questionKey: item.jobKey === 'job_1' ? 's1:f1' : 's2:f2', captureRef: item.jobKey === 'job_1' ? '00000000-0000-4000-8000-000000000000.png' : null });
        await new Promise(() => {});
        return { status: 'blocked' };
      },
      options: { staggerMs: 0, workerCooldownMs: 0, clientCooldownMs: 0, tenantBufferMs: 0, jobTimeoutMs: 1000, now: clock.now, sleep: clock.sleep },
    });
    expect(summary.timedOutCount).toBe(2);
    expect(summary.results.map(result => result.diagnostic?.questionKey).sort()).toEqual(['s1:f1', 's2:f2']);
    expect(summary.results.find(result => result.jobKey === 'job_1')?.diagnostic).toMatchObject({ captureStatus: 'last_completed', captureRef: '00000000-0000-4000-8000-000000000000.png' });
    expect(summary.results.find(result => result.jobKey === 'job_2')?.diagnostic).toMatchObject({ captureStatus: 'unavailable' });
    expect(summary.results.find(result => result.jobKey === 'job_2')?.diagnostic).not.toHaveProperty('captureRef');
  });

  it('does not expose raw browser errors in persisted queue results', async () => {
    const summary = await runFillQueue({
      items: [makeItem('job_1', 'AWL-A', 't1.example')],
      workersCount: 1,
      fillItemFn: async () => { throw new Error('locator.fill: Private answer person@example.test'); },
      options: { staggerMs: 0, workerCooldownMs: 0, clientCooldownMs: 0, tenantBufferMs: 0, jobTimeoutMs: 1000, sleep: async () => { await new Promise(() => {}); } },
    });
    expect(summary.results[0]).toMatchObject({ errorCode: 'fill_failed', errorMessage: 'fill_failed', diagnostic: { failureSite: 'fill.unknown' } });
    expect(JSON.stringify(summary.results[0])).not.toMatch(/Private answer|person@example.test|locator\.fill/);
  });

  it('aborts the active fill signal when the queue receives Ctrl-C', async () => {
    const ac = new AbortController();
    const summary = await runFillQueue({
      items: [makeItem('job_1', 'AWL-A', 't1.example')],
      workersCount: 1,
      fillItemFn: async (_item, _workerIdx, signal) => {
        ac.abort();
        await Promise.resolve();
        return { status: signal?.aborted ? 'cancelled' : 'submitted_confirmed' };
      },
      options: { staggerMs: 0, workerCooldownMs: 0, clientCooldownMs: 0, tenantBufferMs: 0, jobTimeoutMs: 1000, abortSignal: ac.signal, sleep: async () => {} },
    });
    expect(summary.results).toMatchObject([{ status: 'cancelled', errorCode: 'aborted' }]);
    expect(summary.cancelledCount).toBe(1);
    expect(summary.succeededCount).toBe(0);
  });

  it('defaults to 60s tenantBufferMs between same-tenant items even across different clients', async () => {
    const clock = createVirtualClock();
    const starts: Array<{ key: string; at: number }> = [];
    const items = [
      makeItem('job_1', 'AWL-A', 'shared.example'),
      makeItem('job_2', 'AWL-B', 'shared.example'),
    ];

    const summary = await runFillQueue({
      items,
      workersCount: 2,
      fillItemFn: async (item) => {
        starts.push({ key: item.jobKey, at: clock.now() });
        return { status: 'submit_visible', filledCount: 1, prefilledCount: 0, skippedCount: 0, unmappedCount: 0 };
      },
      options: {
        staggerMs: 0,
        workerCooldownMs: 0,
        now: clock.now,
        sleep: clock.sleep,
      },
    });

    expect(summary.succeededCount).toBe(2);
    expect(starts).toEqual([
      { key: 'job_1', at: 0 },
      { key: 'job_2', at: 60_000 },
    ]);
  });

  it('prevents a fill worker from taking the same tenant consecutively when another worker can take it', async () => {
    const clock = createVirtualClock();
    const starts: Array<{ key: string; workerIndex: number }> = [];
    const items = [
      makeItem('job_1', 'AWL-A', 'a.example'),
      makeItem('job_2', 'AWL-B', 'b.example'),
      makeItem('job_3', 'AWL-C', 'a.example'),
    ];

    const summary = await runFillQueue({
      items,
      workersCount: 2,
      fillItemFn: async (item, workerIndex) => {
        starts.push({ key: item.jobKey, workerIndex });
        await clock.sleep(workerIndex === 0 ? 100 : 5_000);
        return { status: 'submit_visible', filledCount: 1, prefilledCount: 0, skippedCount: 0, unmappedCount: 0 };
      },
      options: {
        staggerMs: 0,
        workerCooldownMs: 0,
        clientCooldownMs: 0,
        tenantBufferMs: 0,
        now: clock.now,
        sleep: clock.sleep,
      },
    });

    expect(summary.succeededCount).toBe(3);
    expect(starts.find(s => s.key === 'job_3')?.workerIndex).toBe(1);
  });

  it('does not deadlock fill queue when all workers share the same last tenant', async () => {
    const clock = createVirtualClock();
    const summary = await runFillQueue({
      items: [
        makeItem('job_1', 'AWL-A', 'a.example'),
        makeItem('job_2', 'AWL-B', 'a.example'),
        makeItem('job_3', 'AWL-C', 'a.example'),
      ],
      workersCount: 2,
      fillItemFn: async () => ({ status: 'submit_visible', filledCount: 1, prefilledCount: 0, skippedCount: 0, unmappedCount: 0 }),
      options: {
        staggerMs: 0,
        workerCooldownMs: 0,
        clientCooldownMs: 0,
        tenantBufferMs: 1_000,
        now: clock.now,
        sleep: clock.sleep,
      },
    });
    expect(summary.succeededCount).toBe(3);
  });
});

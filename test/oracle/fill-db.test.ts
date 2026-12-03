import { describe, it, expect, vi } from 'vitest';
import {
  getFillJobByClientAndKey,
  getFillJobsByRange,
  updateResolvedAnswerStatus,
  createFillRun,
  recordFillRunItem,
  finishFillRun,
} from '../../src/oracle/fill-db.mjs';
import { computeScanDigest } from '../../src/resolution/resolved-answers-store.mjs';

const sampleScanMap = {
  schemaVersion: 2,
  canonicalKey: 'acme.fa.us2.oraclecloud.com|1001',
  sections: [{ key: 's1', sectionTitle: 'Info', fields: [{ key: 's1:f1', label: 'First Name', type: 'text' }], conditionalBranches: [], repeatableGroups: [] }],
};

describe('fill-db', () => {
  it('loads a single fill job by client and jobKey, and rejects stale digest or missing company_email', async () => {
    const digest = computeScanDigest(sampleScanMap);
    const mockDb = {
      query: vi.fn()
        .mockResolvedValueOnce({
          rows: [{
            id: 'ra-1',
            job_key: 'job_413',
            applywizz_id: 'AWL-1',
            scan_digest: digest,
            answers: [{ questionKey: 's1:f1', value: 'Alex' }],
            status: 'needs_review',
            scan_metadata: sampleScanMap,
            job_url: 'https://acme.fa.us2.oraclecloud.com/job/1001',
            company_email: 'alex@company.test',
            last_name: 'Morgan',
          }],
        })
        .mockResolvedValueOnce({
          rows: [{
            id: 'ra-2',
            job_key: 'job_413',
            applywizz_id: 'AWL-1',
            scan_digest: 'old-digest',
            answers: [],
            status: 'ready',
            scan_metadata: sampleScanMap,
            job_url: 'https://acme.fa.us2.oraclecloud.com/job/1001',
            company_email: 'alex@company.test',
          }],
        })
        .mockResolvedValueOnce({
          rows: [{
            id: 'ra-3',
            job_key: 'job_413',
            applywizz_id: 'AWL-2',
            scan_digest: digest,
            answers: [],
            status: 'ready',
            scan_metadata: sampleScanMap,
            job_url: 'https://acme.fa.us2.oraclecloud.com/job/1001',
            company_email: '',
          }],
        }),
    };

    const ok = await getFillJobByClientAndKey(mockDb, { applywizzId: 'AWL-1', jobKey: 'job_413' });
    expect(ok).toMatchObject({
      resolvedAnswerId: 'ra-1',
      jobKey: 'job_413',
      applywizzId: 'AWL-1',
      email: 'alex@company.test',
      surname: 'Morgan',
      tenantHost: 'acme.fa.us2.oraclecloud.com',
    });

    await expect(getFillJobByClientAndKey(mockDb, { applywizzId: 'AWL-1', jobKey: 'job_413' })).rejects.toThrow('stale_scan_digest');
    await expect(getFillJobByClientAndKey(mockDb, { applywizzId: 'AWL-2', jobKey: 'job_413' })).rejects.toThrow('missing_company_email');
  });

  it('loads ready and needs_review jobs in range while skipping already-filled unless force is true', async () => {
    const digest = computeScanDigest(sampleScanMap);
    const mockDb = {
      query: vi.fn().mockResolvedValueOnce({
        rows: [
          {
            id: 'ra-1',
            job_key: 'job_410',
            applywizz_id: 'AWL-1',
            scan_digest: digest,
            answers: [{ questionKey: 's1:f1', value: 'Alex' }],
            status: 'ready',
            scan_metadata: sampleScanMap,
            job_url: 'https://acme.fa.us2.oraclecloud.com/job/1',
            company_email: 'a1@company.test',
            last_name: 'Morgan',
          },
          {
            id: 'ra-2',
            job_key: 'job_411',
            applywizz_id: 'AWL-2',
            scan_digest: digest,
            answers: [{ questionKey: 's1:f1', value: 'Sam' }],
            status: 'needs_review',
            scan_metadata: sampleScanMap,
            job_url: 'https://beta.fa.us2.oraclecloud.com/job/2',
            company_email: 'a2@company.test',
            last_name: 'Lee',
          },
        ],
      }),
    };

    const items = await getFillJobsByRange(mockDb, 'job_410..job_415');
    expect(items).toHaveLength(2);
    expect(items.map(i => i.jobKey)).toEqual(['job_410', 'job_411']);
    const [sql] = mockDb.query.mock.calls[0] as [string];
    expect(sql).toContain("ra.status IN ('ready', 'needs_review')");
  });

  it('updates resolved_answers status and records fill_runs / fill_run_items', async () => {
    const mockDb = { query: vi.fn().mockResolvedValue({ rows: [] }) };
    await updateResolvedAnswerStatus(mockDb, 'ra-1', 'filled');
    await createFillRun(mockDb, { runId: 'run-1', mode: 'range', argsSummary: '--range job_410..job_415', workersCount: 3, totalJobs: 2 });
    await recordFillRunItem(mockDb, {
      runId: 'run-1',
      resolvedAnswerId: 'ra-1',
      jobKey: 'job_410',
      applywizzId: 'AWL-1',
      jobUrl: 'https://acme.fa.us2.oraclecloud.com/job/1',
      tenantHost: 'acme.fa.us2.oraclecloud.com',
      workerIndex: 0,
      status: 'submit_visible',
      filledCount: 14,
      prefilledCount: 2,
      skippedCount: 1,
      unmappedCount: 0,
      durationMs: 45000,
    });
    await finishFillRun(mockDb, 'run-1', {
      succeededCount: 1,
      blockedCount: 0,
      timedOutCount: 0,
      pausedCount: 0,
      status: 'completed',
    });

    expect(mockDb.query).toHaveBeenCalledTimes(4);
    expect((mockDb.query.mock.calls[0] as [string])[0]).toContain('UPDATE public.resolved_answers');
    expect((mockDb.query.mock.calls[1] as [string])[0]).toContain('INSERT INTO public.fill_runs');
    expect((mockDb.query.mock.calls[2] as [string])[0]).toContain('INSERT INTO public.fill_run_items');
    expect((mockDb.query.mock.calls[3] as [string])[0]).toContain('UPDATE public.fill_runs');
  });
});

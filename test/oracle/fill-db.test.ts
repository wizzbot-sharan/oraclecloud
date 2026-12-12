import { describe, it, expect, vi } from 'vitest';
import {
  getFillJobByClientAndKey,
  getFillJobsByRange,
  updateResolvedAnswerStatus,
  createFillRun,
  createSubmissionAttempt,
  markSubmissionClicked,
  finishSubmissionAttempt,
  assertNoSubmissionAttempt,
  recordFillRunItem,
  finishFillRun,
} from '../../src/oracle/fill-db.mjs';
import { computeScanDigest, computeAnswersDigest } from '../../src/resolution/resolved-answers-store.mjs';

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
            status: 'ready',
            reviewed_at: new Date(), reviewed_scan_digest: digest,
            reviewed_answers_digest: computeAnswersDigest([{ questionKey: 's1:f1', value: 'Alex' }]),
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
            reviewed_at: new Date(), reviewed_scan_digest: 'old-digest',
            reviewed_answers_digest: computeAnswersDigest([]),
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
            reviewed_at: new Date(), reviewed_scan_digest: digest,
            reviewed_answers_digest: computeAnswersDigest([]),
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

  it('loads eligible unresolved=0 jobs in range across ready, filled, and blocked statuses', async () => {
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
            unresolved_questions: [],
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
            unresolved_questions: [{ key: 's1:f2' }],
            status: 'needs_review',
            scan_metadata: sampleScanMap,
            job_url: 'https://beta.fa.us2.oraclecloud.com/job/2',
            company_email: 'a2@company.test',
            last_name: 'Lee',
          },
          {
            id: 'ra-3',
            job_key: 'job_412',
            applywizz_id: 'AWL-3',
            scan_digest: digest,
            answers: [{ questionKey: 's1:f1', value: 'Pat' }],
            unresolved_questions: [],
            status: 'blocked',
            scan_metadata: sampleScanMap,
            job_url: 'https://gamma.fa.us2.oraclecloud.com/job/3',
            company_email: 'a3@company.test',
            last_name: 'Kim',
          },
        ],
      }),
    };

    const items = await getFillJobsByRange(mockDb, 'job_410..job_415');
    expect(items).toHaveLength(2);
    expect(items.map(i => i.jobKey)).toEqual(['job_410', 'job_412']);
    const [sql] = mockDb.query.mock.calls[0] as [string];
    expect(sql).toContain("ra.status IN ('ready', 'filled', 'blocked')");
    expect(sql).toContain('LEFT JOIN LATERAL');
    expect(sql).toContain('LOWER(fri.applywizz_id) = LOWER(ra.applywizz_id)');
    expect(sql).toContain('ORDER BY fri.finished_at DESC NULLS LAST, fri.id DESC LIMIT 1');
    expect(sql).toContain("latest_fill.error_code IS DISTINCT FROM 'already_applied'");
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

  it('persists submission lifecycle transitions without retaining URL query data', async () => {
    const scanDigest = computeScanDigest(sampleScanMap);
    const answersDigest = computeAnswersDigest([]);
    const db = { query: vi.fn()
      .mockResolvedValueOnce({ rows: [{ id: 'ra-1', status: 'filled', scan_digest: scanDigest, answers: [], reviewed_at: '2026-12-03', reviewed_scan_digest: scanDigest, reviewed_answers_digest: answersDigest, scan_metadata: sampleScanMap }] })
      .mockResolvedValue({ rows: [] }) };
    const id = await createSubmissionAttempt(db, {
      runId: 'run-1', resolvedAnswerId: 'ra-1', expectedScanDigest: scanDigest, expectedAnswersDigest: answersDigest,
      jobKey: 'job_410', applywizzId: 'CLIENT-1',
      postingUrl: 'https://tenant.example/job/410?token=secret', captureRef: 'capture.png',
    });
    await markSubmissionClicked(db, id, { resultUrl: 'https://tenant.example/job/410?session=secret' });
    await finishSubmissionAttempt(db, id, { outcome: 'success', resultUrl: 'https://tenant.example/confirmation?token=secret', reasonCode: null, captureRef: 'result.png' });
    expect(db.query).toHaveBeenNthCalledWith(1, expect.stringContaining('JOIN public.oracle_jobs'), ['ra-1', 'job_410', 'CLIENT-1']);
    expect(db.query).toHaveBeenNthCalledWith(2, expect.stringContaining("retry_reason='pre_click_retry'"), ['job_410', 'CLIENT-1']);
    expect(db.query).toHaveBeenNthCalledWith(3, expect.stringContaining("'submitting'"), [expect.any(String), 'run-1', 'job_410', 'CLIENT-1', 'https://tenant.example/job/410', 'capture.png']);
    expect(db.query).toHaveBeenNthCalledWith(4, expect.stringContaining("submission_outcome='submitted'"), [id, 'https://tenant.example/job/410']);
    expect(db.query).toHaveBeenNthCalledWith(5, expect.stringContaining('submission_outcome=$2'), [id, 'success', 'https://tenant.example/confirmation', null, 'result.png']);
  });

  it('refuses submission when the live pair or reviewed digests changed', async () => {
    const db = { query: vi.fn().mockResolvedValue({ rows: [] }) };
    await expect(createSubmissionAttempt(db, {
      runId: 'run-1', resolvedAnswerId: 'ra-1', expectedScanDigest: 'expected', expectedAnswersDigest: 'expected',
      jobKey: 'job_410', applywizzId: 'CLIENT-1', postingUrl: 'https://tenant.example/job/410', captureRef: null,
    })).rejects.toThrow('submission_eligibility_changed');
    expect(db.query).toHaveBeenCalledTimes(1);
    expect((db.query.mock.calls[0] as [string])[0]).toContain('public.oracle_jobs');
  });

  it('allows an unresolved=0 pair directly without reviewed_at, and still rejects unresolved or stale reviews', async () => {
    const digest = computeScanDigest(sampleScanMap);
    const db = {
      query: vi.fn()
        .mockResolvedValueOnce({ rows: [{ id: 'ra-1', job_key: 'job_410', applywizz_id: 'CLIENT-1', scan_digest: digest, answers: [], unresolved_questions: [], status: 'ready', scan_metadata: sampleScanMap, job_url: 'https://acme.fa.us2.oraclecloud.com/job/1', company_email: 'synthetic@example.test' }] })
        .mockResolvedValueOnce({ rows: [{ id: 'ra-2', job_key: 'job_410', applywizz_id: 'CLIENT-1', scan_digest: digest, answers: [], unresolved_questions: [{ key: 's1:f1' }], status: 'needs_review', scan_metadata: sampleScanMap, job_url: 'https://acme.fa.us2.oraclecloud.com/job/1', company_email: 'synthetic@example.test' }] })
        .mockResolvedValueOnce({ rows: [{ id: 'ra-3', job_key: 'job_410', applywizz_id: 'CLIENT-1', scan_digest: digest, answers: [{ questionKey: 's1:f1', value: 'New' }], unresolved_questions: [], status: 'ready', reviewed_at: '2026-12-03T00:00:00Z', reviewed_scan_digest: digest, reviewed_answers_digest: computeAnswersDigest([]), scan_metadata: sampleScanMap, job_url: 'https://acme.fa.us2.oraclecloud.com/job/1', company_email: 'synthetic@example.test' }] }),
    };
    await expect(getFillJobByClientAndKey(db, { applywizzId: 'CLIENT-1', jobKey: 'job_410' })).resolves.toMatchObject({ jobKey: 'job_410', status: 'ready' });
    await expect(getFillJobByClientAndKey(db, { applywizzId: 'CLIENT-1', jobKey: 'job_410' })).rejects.toThrow('required_answers_unresolved');
    await expect(getFillJobByClientAndKey(db, { applywizzId: 'CLIENT-1', jobKey: 'job_410' })).rejects.toThrow('answer_set_not_reviewed');
  });

  it('allows retrying filled/blocked pairs and auto-authorizes unclicked prior submission failures while blocking clicked submits', async () => {
    const digest = computeScanDigest(sampleScanMap);
    const answersDigest = computeAnswersDigest([]);
    const row = { id: 'ra-1', job_key: 'job_410', applywizz_id: 'CLIENT-1', scan_digest: digest, answers: [], unresolved_questions: [], status: 'filled', scan_metadata: sampleScanMap, job_url: 'https://acme.fa.us2.oraclecloud.com/job/1', company_email: 'synthetic@example.test' };
    const db = { query: vi.fn().mockResolvedValue({ rows: [row] }) };
    await expect(getFillJobByClientAndKey(db, { applywizzId: 'CLIENT-1', jobKey: 'job_410' })).resolves.toMatchObject({ status: 'filled' });

    const attemptDb = {
      query: vi.fn()
        .mockResolvedValueOnce({ rows: [] }) // assertNoSubmissionAttempt: no clicked attempt
        .mockResolvedValueOnce({ rows: [row] }) // createSubmissionAttempt current check
        .mockResolvedValueOnce({ rows: [] }) // auto-authorize pre-click retry
        .mockResolvedValueOnce({ rows: [] }) // INSERT
        .mockResolvedValueOnce({ rows: [{ '?column?': 1 }] }), // assertNoSubmissionAttempt: clicked exists
    };
    await expect(assertNoSubmissionAttempt(attemptDb, { jobKey: 'job_410', applywizzId: 'CLIENT-1' })).resolves.toBeUndefined();
    expect((attemptDb.query.mock.calls[0] as [string])[0]).toContain('clicked_at IS NOT NULL');

    await createSubmissionAttempt(attemptDb, {
      runId: 'run-2', resolvedAnswerId: 'ra-1', expectedScanDigest: digest, expectedAnswersDigest: answersDigest,
      jobKey: 'job_410', applywizzId: 'CLIENT-1', postingUrl: 'https://tenant.example/job/410', captureRef: 'cap.png',
    });
    expect((attemptDb.query.mock.calls[2] as [string])[0]).toContain("retry_reason='pre_click_retry'");

    await expect(assertNoSubmissionAttempt(attemptDb, { jobKey: 'job_410', applywizzId: 'CLIENT-1' })).rejects.toThrow('submission_attempt_exists');
  });
});

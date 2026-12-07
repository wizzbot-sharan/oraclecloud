import { describe, it, expect, vi } from 'vitest';
import {
  getNextJobKey,
  syncOracleJobs,
  getJobKeyByUrl,
  saveScannedFormTemplate,
  parseJobKeyRange,
  getJobsByRange,
  getUnscannedJobs,
  createScanRun,
  recordScanRunItem,
  finishScanRun,
  parseCsvRows,
  importOracleJobsCsv,
  dropJobKeyForSsn
} from '../../src/jobs/job-sync.mjs';

describe('Job Intake Synchronization', () => {
  it('computes next sequential job_key accurately', () => {
    expect(getNextJobKey([])).toBe('job_1');
    expect(getNextJobKey(['job_1', 'job_2', 'job_3'])).toBe('job_4');
    expect(getNextJobKey(['job_9', 'job_10', 'job_412'])).toBe('job_413');
    expect(getNextJobKey(['random_other', 'job_50'])).toBe('job_51');
  });

  it('reuses existing job_key if URL is already present in jobs', async () => {
    const mockDb = {
      query: vi.fn()
        // 1. unmapped rows from oracle_jobs
        .mockResolvedValueOnce({
          rows: [
            { id: 1, job_url: 'https://ejov.fa.ca2.oraclecloud.com/hcmUI/job/376', company_name: 'Acme' },
            { id: 2, job_url: 'https://ejov.fa.ca2.oraclecloud.com/hcmUI/job/376', company_name: 'Acme' }
          ]
        })
        // 2. existing rows from jobs
        .mockResolvedValueOnce({
          rows: [
            { job_key: 'job_376', job_url: 'https://ejov.fa.ca2.oraclecloud.com/hcmUI/job/376' }
          ]
        })
        // 3. BEGIN
        .mockResolvedValueOnce({})
        // 4. UPDATE oracle_jobs
        .mockResolvedValueOnce({})
        // 5. COMMIT
        .mockResolvedValueOnce({})
    };

    const result = await syncOracleJobs(mockDb, { dryRun: false });
    expect(result.unmappedCount).toBe(2);
    expect(result.distinctUrlsCount).toBe(1);
    expect(result.newJobsCount).toBe(0); // reused existing!
    expect(result.assignments[0]?.jobKey).toBe('job_376');
    expect(result.assignments[0]?.isNew).toBe(false);
  });

  it('assigns new job_key and inserts into jobs when URL is new', async () => {
    const mockDb = {
      query: vi.fn()
        // 1. unmapped rows from oracle_jobs
        .mockResolvedValueOnce({
          rows: [
            { id: 10, job_url: 'https://novel.fa.us2.oraclecloud.com/hcmUI/job/99999', company_name: 'NewCorp' }
          ]
        })
        // 2. existing rows from jobs
        .mockResolvedValueOnce({
          rows: [
            { job_key: 'job_412', job_url: 'https://existing.oraclecloud.com/job/1' }
          ]
        })
        // 3. BEGIN
        .mockResolvedValueOnce({})
        // 4. INSERT into jobs
        .mockResolvedValueOnce({})
        // 5. UPDATE oracle_jobs
        .mockResolvedValueOnce({})
        // 6. COMMIT
        .mockResolvedValueOnce({})
    };

    const result = await syncOracleJobs(mockDb, { dryRun: false });
    expect(result.unmappedCount).toBe(1);
    expect(result.newJobsCount).toBe(1);
    expect(result.assignments[0]?.jobKey).toBe('job_413');
    expect(result.assignments[0]?.isNew).toBe(true);

    // Verify transaction and insert called
    expect(mockDb.query).toHaveBeenCalledWith('BEGIN');
    const insertCall = mockDb.query.mock.calls.find((c: unknown[]) => typeof c[0] === 'string' && c[0].includes('INSERT INTO public.jobs'));
    expect(insertCall).toBeDefined();
    expect(mockDb.query).toHaveBeenCalledWith('COMMIT');
  });

  it('does not execute mutations when dryRun is true', async () => {
    const mockDb = {
      query: vi.fn()
        .mockResolvedValueOnce({
          rows: [
            { id: 10, job_url: 'https://novel.fa.us2.oraclecloud.com/hcmUI/job/99999', company_name: 'NewCorp' }
          ]
        })
        .mockResolvedValueOnce({
          rows: [{ job_key: 'job_412', job_url: 'https://existing.oraclecloud.com/job/1' }]
        })
    };

    const result = await syncOracleJobs(mockDb, { dryRun: true });
    expect(result.newJobsCount).toBe(1);
    expect(result.assignments[0]?.jobKey).toBe('job_413');

    // Never started transaction or executed write queries
    expect(mockDb.query).not.toHaveBeenCalledWith('BEGIN');
    expect(mockDb.query).not.toHaveBeenCalledWith('COMMIT');
  });

  it('looks up job_key by URL directly or via canonical tenant match', async () => {
    const mockDb = {
      query: vi.fn()
        // First test: exact match
        .mockResolvedValueOnce({ rows: [{ job_key: 'job_42' }] })
        // Second test: direct fails, canonical query succeeds
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({
          rows: [
            { job_key: 'job_99', job_url: 'https://tenant.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/requisitions/preview/555' }
          ]
        })
    };

    const directKey = await getJobKeyByUrl(mockDb, 'https://tenant.fa.us2.oraclecloud.com/hcmUI/job/1');
    expect(directKey).toBe('job_42');

    const canonicalKey = await getJobKeyByUrl(mockDb, 'https://tenant.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/requisitions/preview/555?param=1');
    expect(canonicalKey).toBe('job_99');
  });

  it('upserts scanned FormMap into public.form_templates', async () => {
    const mockDb = {
      query: vi.fn().mockResolvedValueOnce({})
    };

    const mockFormMap = {
      topology: 'multi_section_tabbed',
      canonicalKey: 'tenant-preview-555',
      totalSections: 2,
      totalFields: 3,
      sections: [
        {
          stepNumber: 1,
          sectionTitle: 'Contact',
          fields: [{ questionId: 'email', label: 'Email' }, { questionId: 'phone', label: 'Phone' }],
          conditionalBranches: [],
          repeatableGroups: []
        },
        {
          stepNumber: 2,
          sectionTitle: 'Experience',
          fields: [{ questionId: 'employer', label: 'Company' }],
          conditionalBranches: [{ sourceField: 'has_exp', triggerValue: 'Yes' }],
          repeatableGroups: [{ groupId: 'work_history' }]
        }
      ]
    };

    const res = await saveScannedFormTemplate(mockDb, 'job_555', mockFormMap);
    expect(res.jobKey).toBe('job_555');
    expect(res.templateId).toBe('tenant-preview-555');
    expect(res.fieldsCount).toBe(3);
    expect(res.branchesCount).toBe(1);
    expect(res.repeatableGroupsCount).toBe(1);

    expect(mockDb.query).toHaveBeenCalledTimes(1);
    const [sql, params] = mockDb.query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('INSERT INTO public.form_templates');
    expect(sql).toContain('ON CONFLICT (job_key) DO UPDATE');
    expect(params[0]).toBe('job_555');
    expect(params[1]).toBe('tenant-preview-555');
    expect(params[2]).toBe(3);
    expect(params[3]).toBe(1);
    expect(params[4]).toBe(1);

    // Verify fields were flattened
    const parsedFields = JSON.parse(params[5] as string);
    expect(parsedFields).toHaveLength(3);
    expect(parsedFields[0].sectionTitle).toBe('Contact');

    // Verify scan_metadata preserved full FormMap and injected jobKey
    const parsedMeta = JSON.parse(params[8] as string);
    expect(parsedMeta.jobKey).toBe('job_555');
    expect(parsedMeta.topology).toBe('multi_section_tabbed');
  });

  it('parses valid job_key ranges and rejects malformed or reversed ranges', () => {
    expect(parseJobKeyRange('job_100..job_150')).toEqual({ startNum: 100, endNum: 150 });
    expect(parseJobKeyRange('job_42..job_42')).toEqual({ startNum: 42, endNum: 42 });
    expect(() => parseJobKeyRange('job_150..job_100')).toThrow('invalid_job_range');
    expect(() => parseJobKeyRange('bad_range')).toThrow('invalid_job_range');
  });

  it('queries jobs within a numeric range and excludes already-scanned unless force is true', async () => {
    const mockDb = {
      query: vi.fn().mockResolvedValueOnce({
        rows: [
          { job_key: 'job_102', job_url: 'https://b.fa.ocs.oraclecloud.com/job/2', tenant_host: null, has_template: false },
          { job_key: 'job_100', job_url: 'https://a.fa.ocs.oraclecloud.com/job/1', tenant_host: 'a.fa.ocs.oraclecloud.com', has_template: false },
          { job_key: 'job_101', job_url: 'https://a.fa.ocs.oraclecloud.com/job/3', tenant_host: 'a.fa.ocs.oraclecloud.com', has_template: true },
          { job_key: 'job_99', job_url: 'https://a.fa.ocs.oraclecloud.com/job/0', tenant_host: 'a.fa.ocs.oraclecloud.com', has_template: false }
        ]
      })
    };

    const jobs = await getJobsByRange(mockDb, 'job_100..job_105');
    expect(jobs).toEqual([
      { jobKey: 'job_100', jobUrl: 'https://a.fa.ocs.oraclecloud.com/job/1', tenantHost: 'a.fa.ocs.oraclecloud.com' },
      { jobKey: 'job_102', jobUrl: 'https://b.fa.ocs.oraclecloud.com/job/2', tenantHost: 'b.fa.ocs.oraclecloud.com' }
    ]);

    mockDb.query.mockResolvedValueOnce({
      rows: [
        { job_key: 'job_101', job_url: 'https://a.fa.ocs.oraclecloud.com/job/3', tenant_host: 'a.fa.ocs.oraclecloud.com', has_template: true }
      ]
    });
    const forced = await getJobsByRange(mockDb, 'job_100..job_105', { force: true });
    expect(forced).toHaveLength(1);
    expect(forced[0]?.jobKey).toBe('job_101');
  });

  it('queries unscanned jobs with optional limit and skipFailed filter', async () => {
    const mockDb = {
      query: vi.fn().mockResolvedValueOnce({
        rows: [
          { job_key: 'job_10', job_url: 'https://t1.fa.ocs.oraclecloud.com/job/10', tenant_host: 't1.fa.ocs.oraclecloud.com' },
          { job_key: 'job_2', job_url: 'https://t2.fa.ocs.oraclecloud.com/job/2', tenant_host: null }
        ]
      })
    };

    const rows = await getUnscannedJobs(mockDb, { limit: 2, skipFailed: true });
    expect(mockDb.query).toHaveBeenCalledTimes(1);
    const [sql, params] = mockDb.query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('LEFT JOIN public.form_templates');
    expect(sql).toContain('scan_run_items');
    expect(params).toEqual([2]);
    expect(rows.map(r => r.jobKey)).toEqual(['job_2', 'job_10']);
  });

  it('inserts scan_runs, scan_run_items, and updates finishScanRun', async () => {
    const mockDb = { query: vi.fn().mockResolvedValue({ rows: [] }) };
    await createScanRun(mockDb, {
      runId: '11111111-1111-4111-8111-111111111111',
      mode: 'unscanned',
      argsSummary: '--unscanned --limit 10',
      workersCount: 3,
      totalJobs: 10
    });
    await recordScanRunItem(mockDb, {
      runId: '11111111-1111-4111-8111-111111111111',
      jobKey: 'job_10',
      jobUrl: 'https://t1.fa.ocs.oraclecloud.com/job/10',
      tenantHost: 't1.fa.ocs.oraclecloud.com',
      workerIndex: 0,
      status: 'succeeded',
      durationMs: 12345
    });
    await finishScanRun(mockDb, '11111111-1111-4111-8111-111111111111', {
      succeededCount: 9,
      failedCount: 1,
      pausedCount: 0,
      status: 'completed_with_errors'
    });

    expect(mockDb.query).toHaveBeenCalledTimes(3);
    expect((mockDb.query.mock.calls[0] as [string])[0]).toContain('INSERT INTO public.scan_runs');
    expect((mockDb.query.mock.calls[1] as [string])[0]).toContain('INSERT INTO public.scan_run_items');
    expect((mockDb.query.mock.calls[2] as [string])[0]).toContain('UPDATE public.scan_runs');
  });

  it('parses UTF-8 BOM + CRLF CSV rows with quoted commas', () => {
    const csv = '\uFEFFcompany_name,job_url,score,client_name,applywizz_id\r\n"Acme, Inc.",https://acme.fa.us2.oraclecloud.com/job/1,0.95,Alex Morgan,AWL-100\r\n';
    const rows = parseCsvRows(csv);
    expect(rows).toEqual([
      {
        company_name: 'Acme, Inc.',
        job_url: 'https://acme.fa.us2.oraclecloud.com/job/1',
        score: '0.95',
        client_name: 'Alex Morgan',
        applywizz_id: 'AWL-100',
      },
    ]);
  });

  it('imports only new (applywizz_id, job_url) rows from CSV into oracle_jobs', async () => {
    const csv = [
      'company_name,job_url,score,client_name,applywizz_id',
      'Acme,https://acme.fa.us2.oraclecloud.com/job/1,90,Alex Morgan,AWL-100',
      'Beta,https://beta.fa.us2.oraclecloud.com/job/2,85,Alex Morgan,AWL-100',
      'Beta,https://beta.fa.us2.oraclecloud.com/job/2,85,Alex Morgan,AWL-100',
    ].join('\n');

    const mockDb = {
      query: vi.fn()
        .mockResolvedValueOnce({
          rows: [{ applywizz_id: 'awl-100', job_url: 'https://acme.fa.us2.oraclecloud.com/job/1' }],
        })
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({}) // INSERT
        .mockResolvedValueOnce({}), // COMMIT
    };

    const res = await importOracleJobsCsv(mockDb, csv, { dryRun: false });
    expect(res.totalCsvRows).toBe(3);
    expect(res.skippedExistingCount).toBe(2); // 1 in DB + 1 duplicate in CSV
    expect(res.insertedCount).toBe(1);
    const insertCall = mockDb.query.mock.calls[2] as [string, unknown[]];
    expect(insertCall[0]).toContain('INSERT INTO public.oracle_jobs');
    expect(insertCall[1]).toEqual(['Beta', 'https://beta.fa.us2.oraclecloud.com/job/2', 85, 'Alex Morgan', 'AWL-100']);
  });

  it('drops a job_key across resolved_answers, form_templates, oracle_jobs, and jobs', async () => {
    const mockDb = { query: vi.fn().mockResolvedValue({ rows: [] }) };
    const dropped = await dropJobKeyForSsn(mockDb, 'job_444');
    expect(dropped).toBe(true);
    expect(mockDb.query).toHaveBeenCalledTimes(4);
    expect(mockDb.query.mock.calls.map(c => String(c[0]))).toEqual([
      'DELETE FROM public.resolved_answers WHERE job_key = $1',
      'DELETE FROM public.form_templates WHERE job_key = $1',
      'DELETE FROM public.oracle_jobs WHERE job_key = $1',
      'DELETE FROM public.jobs WHERE job_key = $1',
    ]);
  });
});

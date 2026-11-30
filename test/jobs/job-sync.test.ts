import { describe, it, expect, vi } from 'vitest';
import { getNextJobKey, syncOracleJobs, getJobKeyByUrl, saveScannedFormTemplate } from '../../src/jobs/job-sync.mjs';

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
});

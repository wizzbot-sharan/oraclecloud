import { describe, it, expect, vi } from 'vitest';
import {
  computeScanDigest,
  upsertResolvedAnswers,
  listResolvedAnswers,
  getResolvedAnswerSet,
  updateResolvedAnswerSetInPlace,
} from '../../src/resolution/resolved-answers-store.mjs';

const sampleScanMap = {
  schemaVersion: 2,
  canonicalKey: 'acme.fa.us2.oraclecloud.com|1001',
  sections: [
    {
      key: 's1',
      stepNumber: 1,
      sectionTitle: 'Application',
      fields: [
        { key: 's1:f1', label: 'First Name', type: 'text', required: true },
        { key: 's1:f2', label: 'Are you eligible to work in the US?', type: 'radio', options: ['Yes', 'No'], required: true },
        { key: 's1:f3', label: 'How did you hear about us?', type: 'select', options: ['LinkedIn', 'Other'], required: true },
      ],
      conditionalBranches: [],
      repeatableGroups: [
        {
          groupId: 'experience',
          subFields: [{ key: 's1:f4', label: 'Employer', type: 'text', required: false }],
        },
      ],
    },
  ],
};

describe('resolved-answers-store', () => {
  it('computes a deterministic SHA-256 scan digest', () => {
    const d1 = computeScanDigest(sampleScanMap);
    const d2 = computeScanDigest(JSON.parse(JSON.stringify(sampleScanMap)));
    expect(d1).toMatch(/^[a-f0-9]{64}$/);
    expect(d1).toBe(d2);
  });

  it('upserts resolved_answers with status ready vs needs_review', async () => {
    const mockDb = {
      query: vi.fn()
        .mockResolvedValueOnce({ rows: [{ id: 'row-1', status: 'needs_review' }] })
        .mockResolvedValueOnce({ rows: [{ id: 'row-2', status: 'ready' }] }),
    };

    const r1 = await upsertResolvedAnswers(mockDb, {
      jobKey: 'job_413',
      applywizzId: 'AWL-1',
      templateId: 'acme|1001',
      scanDigest: 'abc',
      answers: [{ questionKey: 's1:f1', value: 'Alex' }],
      unresolvedQuestions: [{ key: 's1:f2', label: 'Are you eligible to work in the US?' }],
      tierSummary: { tier1: 1, tier2: 0, tier3: 0, unresolved: 1 },
    });
    expect(r1).toEqual({ id: 'row-1', status: 'needs_review' });

    const r2 = await upsertResolvedAnswers(mockDb, {
      jobKey: 'job_414',
      applywizzId: 'AWL-1',
      templateId: 'acme|1002',
      scanDigest: 'def',
      answers: [{ questionKey: 's1:f1', value: 'Alex' }],
      unresolvedQuestions: [],
      tierSummary: { tier1: 1, tier2: 0, tier3: 0, unresolved: 0 },
    });
    expect(r2).toEqual({ id: 'row-2', status: 'ready' });
  });

  it('lists resolved_answers with optional filters', async () => {
    const mockDb = { query: vi.fn().mockResolvedValueOnce({ rows: [{ id: 'row-1', status: 'needs_review' }] }) };
    const rows = await listResolvedAnswers(mockDb, { status: 'needs_review', applywizzId: 'AWL-1', limit: 20 });
    expect(rows).toHaveLength(1);
    const [sql, params] = mockDb.query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('FROM public.resolved_answers');
    expect(params).toEqual(['needs_review', 'AWL-1', 20]);
  });

  it('gets a resolved answer set with form_templates and flags stale scan_digest', async () => {
    const currentDigest = computeScanDigest(sampleScanMap);
    const mockDb = {
      query: vi.fn()
        .mockResolvedValueOnce({
          rows: [{
            id: 'row-1',
            job_key: 'job_413',
            applywizz_id: 'AWL-1',
            scan_digest: currentDigest,
            answers: [{ questionKey: 's1:f1', value: 'Alex' }],
            unresolved_questions: [{ key: 's1:f2' }],
            status: 'needs_review',
            scan_metadata: sampleScanMap,
            job_url: 'https://acme.fa.us2.oraclecloud.com/job/1001',
          }],
        })
        .mockResolvedValueOnce({
          rows: [{
            id: 'row-1',
            job_key: 'job_413',
            applywizz_id: 'AWL-1',
            scan_digest: 'old-digest',
            answers: [],
            unresolved_questions: [],
            status: 'ready',
            scan_metadata: sampleScanMap,
            job_url: 'https://acme.fa.us2.oraclecloud.com/job/1001',
          }],
        }),
    };

    const fresh = await getResolvedAnswerSet(mockDb, 'row-1');
    expect(fresh?.stale).toBe(false);
    expect(fresh?.scanMap).toEqual(sampleScanMap);

    const stale = await getResolvedAnswerSet(mockDb, 'row-1');
    expect(stale?.stale).toBe(true);
  });

  it('updates resolved_answers in place, flips status to ready, and upserts changed non-repeatable fields to question_bank', async () => {
    const currentDigest = computeScanDigest(sampleScanMap);
    const mockDb = {
      query: vi.fn()
        // 1. getResolvedAnswerSet
        .mockResolvedValueOnce({
          rows: [{
            id: 'row-1',
            job_key: 'job_413',
            applywizz_id: 'AWL-1',
            scan_digest: currentDigest,
            answers: [{ questionKey: 's1:f1', value: 'Alex' }],
            unresolved_questions: [
              { key: 's1:f2', label: 'Are you eligible to work in the US?', type: 'radio', options: ['Yes', 'No'], required: true },
              { key: 's1:f3', label: 'How did you hear about us?', type: 'select', options: ['LinkedIn', 'Other'], required: true },
            ],
            status: 'needs_review',
            scan_metadata: sampleScanMap,
            job_url: 'https://acme.fa.us2.oraclecloud.com/job/1001',
          }],
        })
        // 2. saveBankUpserts SELECT for s1:f2
        .mockResolvedValueOnce({ rows: [] })
        // 3. saveBankUpserts INSERT for s1:f2
        .mockResolvedValueOnce({ rows: [] })
        // 4. saveBankUpserts SELECT for s1:f3
        .mockResolvedValueOnce({ rows: [] })
        // 5. saveBankUpserts INSERT for s1:f3
        .mockResolvedValueOnce({ rows: [] })
        // 6. UPDATE public.resolved_answers
        .mockResolvedValueOnce({
          rows: [{
            id: 'row-1',
            job_key: 'job_413',
            applywizz_id: 'AWL-1',
            status: 'ready',
            answers: [
              { questionKey: 's1:f1', value: 'Alex' },
              { questionKey: 's1:f2', value: 'Yes' },
              { questionKey: 's1:f3', value: 'LinkedIn' },
              { questionKey: 's1:f4', entryKey: 'exp-1', value: 'Acme Corp' },
            ],
            unresolved_questions: [],
          }],
        }),
    };

    const result = await updateResolvedAnswerSetInPlace(mockDb, {
      id: 'row-1',
      answers: [
        { questionKey: 's1:f1', value: 'Alex' }, // unchanged -> should NOT upsert to question_bank
        { questionKey: 's1:f2', value: 'Yes' }, // newly answered -> upsert to question_bank
        { questionKey: 's1:f3', value: 'LinkedIn' }, // newly answered -> upsert to question_bank
        { questionKey: 's1:f4', entryKey: 'exp-1', value: 'Acme Corp' }, // repeatable -> should NOT upsert to question_bank
      ],
    });

    expect(result.record.status).toBe('ready');
    expect(result.record.unresolved_questions).toEqual([]);
    // Only s1:f2 and s1:f3 upserted (2 bank upserts)
    expect(result.bankUpsertsCount).toBe(2);
  });
});

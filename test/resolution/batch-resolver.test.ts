import { describe, it, expect, vi } from 'vitest';
import {
  getLinkedPairsForResolution,
  deduplicateTier3Questions,
  resolveClientBatch,
  resolveLinkedBatch,
} from '../../src/resolution/batch-resolver.mjs';
import { mockSyntheticCandidateData } from './fixtures/mock-candidate.mjs';

const makeScanMap = (canonicalKey: string, extraQuestions: unknown[] = []) => ({
  schemaVersion: 2,
  canonicalKey,
  sections: [
    {
      key: 's1',
      stepNumber: 1,
      sectionTitle: 'Questions',
      fields: [
        { key: 's1:f1', label: 'First Name *', type: 'text', required: true },
        ...extraQuestions,
      ],
      conditionalBranches: [],
      repeatableGroups: [],
    },
  ],
});

describe('batch-resolver', () => {
  it('deduplicates identical Tier 3 questions across jobs while keeping differing options separate', () => {
    const { uniqueQuestions, keyMap } = deduplicateTier3Questions([
      {
        jobKey: 'job_410',
        question: { key: 's1:f2', label: 'Are you willing to relocate?', type: 'radio', options: ['Yes', 'No'], required: true },
      },
      {
        jobKey: 'job_411',
        question: { key: 's1:f5', label: 'Are you willing to relocate?', type: 'radio', options: ['Yes', 'No'], required: true },
      },
      {
        jobKey: 'job_412',
        question: { key: 's1:f5', label: 'Are you willing to relocate?', type: 'radio', options: ['Yes', 'No', 'Maybe'], required: true },
      },
    ]);

    expect(uniqueQuestions).toHaveLength(2);
    expect(keyMap.get(uniqueQuestions[0].key)).toEqual([
      { jobKey: 'job_410', questionKey: 's1:f2' },
      { jobKey: 'job_411', questionKey: 's1:f5' },
    ]);
    expect(keyMap.get(uniqueQuestions[1].key)).toEqual([
      { jobKey: 'job_412', questionKey: 's1:f5' },
    ]);
  });

  it('chunks >35 unique Tier 3 questions into multiple Claude calls and upserts resolved_answers', async () => {
    const extraFields = Array.from({ length: 40 }, (_, i) => ({
      key: `s1:q${i + 1}`,
      label: `Custom screening question ${i + 1}? *`,
      type: 'radio',
      options: ['Yes', 'No'],
      required: true,
    }));

    const scan1 = makeScanMap('acme|1', extraFields);
    const scan2 = makeScanMap('beta|2', [extraFields[0]]); // overlaps with q1

    let claudeCalls = 0;
    const mockFetch = vi.fn().mockImplementation(async (_url, init) => {
      claudeCalls += 1;
      const body = JSON.parse(String(init.body));
      const userText = body.messages[0].content as string;
      const match = userText.match(/<untrusted_questions>\n([\s\S]*?)\n<\/untrusted_questions>/);
      const qs = JSON.parse(match?.[1] || '[]') as Array<{ id: string }>;
      return {
        ok: true,
        json: async () => ({
          content: [{
            type: 'text',
            text: JSON.stringify({
              resolutions: qs.map(q => ({
                questionId: q.id,
                answer: 'Yes',
                confidence: 0.92,
                evidence: 'Candidate profile',
              })),
            }),
          }],
        }),
      };
    });

    const mockDb = {
      query: vi.fn().mockImplementation(async (sql: string) => {
        if (sql.includes('FROM public.resume_parsed')) {
          return { rows: [mockSyntheticCandidateData.resumeParsed] };
        }
        if (sql.includes('FROM public.client_onboarding_details')) {
          return { rows: [mockSyntheticCandidateData.clientProfile] };
        }
        if (sql.includes('FROM public.question_bank')) {
          return { rows: [] };
        }
        if (sql.includes('FROM public.reference_metadata')) {
          return { rows: [{ payload: {} }] };
        }
        if (sql.includes('INSERT INTO public.resolved_answers')) {
          return { rows: [{ id: 'ra-uuid', status: 'ready' }] };
        }
        return { rows: [] };
      }),
    };

    vi.stubGlobal('fetch', mockFetch);
    try {
      const res = await resolveClientBatch({
        dbClient: mockDb,
        applywizzId: 'AWL-TEST-001',
        jobItems: [
          { jobKey: 'job_410', jobUrl: 'https://acme.fa.us2.oraclecloud.com/job/1', templateId: 'acme|1', scanMap: scan1 },
          { jobKey: 'job_411', jobUrl: 'https://beta.fa.us2.oraclecloud.com/job/2', templateId: 'beta|2', scanMap: scan2 },
        ],
        aiOptions: { apiKey: 'sk-test' },
        chunkSize: 35,
      });

      expect(claudeCalls).toBe(2); // 40 unique questions -> 35 + 5
      expect(res.claudeCalls).toBe(2);
      expect(res.results).toHaveLength(2);
      expect(res.results.every(r => r.status === 'ready')).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('isolates candidate missing resume_parsed without aborting other clients', async () => {
    const scan1 = makeScanMap('acme|1');
    const mockDb = {
      query: vi.fn().mockImplementation(async (sql: string, params: unknown[]) => {
        const id = String(params?.[0] || '');
        if (sql.includes('FROM public.resume_parsed')) {
          return { rows: id === 'AWL-MISSING' ? [] : [mockSyntheticCandidateData.resumeParsed] };
        }
        if (sql.includes('FROM public.client_onboarding_details')) {
          return { rows: [mockSyntheticCandidateData.clientProfile] };
        }
        if (sql.includes('FROM public.question_bank')) return { rows: [] };
        if (sql.includes('FROM public.reference_metadata')) return { rows: [{ payload: {} }] };
        if (sql.includes('INSERT INTO public.resolved_answers')) return { rows: [{ id: 'ra-ok', status: 'ready' }] };
        return { rows: [] };
      }),
    };

    const summary = await resolveLinkedBatch({
      dbClient: mockDb,
      pairs: [
        { applywizzId: 'AWL-MISSING', jobKey: 'job_410', jobUrl: 'https://acme.fa.us2.oraclecloud.com/job/1', templateId: 'acme|1', scanMap: scan1 },
        { applywizzId: 'AWL-OK', jobKey: 'job_410', jobUrl: 'https://acme.fa.us2.oraclecloud.com/job/1', templateId: 'acme|1', scanMap: scan1 },
      ],
    });

    expect(summary.totalPairs).toBe(2);
    expect(summary.succeededClients).toBe(1);
    expect(summary.failedClients).toEqual([{ applywizzId: 'AWL-MISSING', error: 'missing_resume_parsed: AWL-MISSING' }]);
  });

  it('queries linked pairs from oracle_jobs + form_templates excluding existing resolved_answers unless force is true', async () => {
    const mockDb = {
      query: vi.fn().mockResolvedValueOnce({
        rows: [
          { applywizz_id: 'AWL-1', job_key: 'job_410', job_url: 'https://a/1', template_id: 'a|1', scan_metadata: makeScanMap('a|1') },
        ],
      }),
    };

    const pairs = await getLinkedPairsForResolution(mockDb, { mode: 'range', range: 'job_410..job_415', force: false });
    expect(pairs).toHaveLength(1);
    const [sql] = mockDb.query.mock.calls[0] as [string];
    expect(sql).toContain('FROM public.oracle_jobs oj');
    expect(sql).toContain('JOIN public.form_templates ft');
    expect(sql).toContain('LEFT JOIN public.resolved_answers ra');
    expect(sql).toContain('ra.id IS NULL');
  });
});

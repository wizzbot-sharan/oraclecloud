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

  it('sends only Haiku leftovers and their options to Sonnet before saving the pair', async () => {
    const calls: Array<{ model: string, questions: Array<{ id: string, options: string[] }> }> = [];
    const events: Array<{ stage: string, status: string, details?: Record<string, number> }> = [];
    const mockFetch = vi.fn().mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init.body));
      const match = String(body.messages[0].content).match(/<untrusted_questions>\n([\s\S]*?)\n<\/untrusted_questions>/);
      const questions = JSON.parse(match?.[1] || '[]') as Array<{ id: string, options: string[] }>;
      calls.push({ model: body.model, questions });
      const selected = body.model === 'claude-sonnet-5-5' ? questions : questions.slice(0, 1);
      return { ok: true, json: async () => ({ content: [{ type: 'text', text: JSON.stringify({ resolutions: selected.map(q => ({ questionId: q.id, answer: 'Yes', confidence: 0.9, evidence: 'Explicit candidate fact' })) }) }] }) };
    });
    const db = { query: vi.fn().mockImplementation(async (sql: string) => {
      if (sql.includes('FROM public.resume_parsed')) return { rows: [mockSyntheticCandidateData.resumeParsed] };
      if (sql.includes('FROM public.client_onboarding_details')) return { rows: [mockSyntheticCandidateData.clientProfile] };
      if (sql.includes('FROM public.reference_metadata')) return { rows: [{ payload: {} }] };
      if (sql.includes('INSERT INTO public.resolved_answers')) return { rows: [{ id: 'ra-1', status: 'ready' }] };
      return { rows: [] };
    }) };
    vi.stubGlobal('fetch', mockFetch);
    try {
      const result = await resolveClientBatch({
        dbClient: db, applywizzId: 'AWL-TEST-001',
        jobItems: [{ jobKey: 'job_1', jobUrl: 'https://example.invalid/1', scanMap: makeScanMap('example|1', [
          { key: 's1:f2', label: 'Question A?', type: 'radio', required: true, options: ['Yes', 'No'] },
          { key: 's1:f3', label: 'Question B?', type: 'radio', required: true, options: ['Yes', 'No'] },
        ]) }],
        aiOptions: { apiKey: 'synthetic-key', model: 'claude-haiku-5-5', fallbackModel: 'claude-sonnet-5-5' },
        onEvent: async event => { events.push(event); },
      });
      expect(calls).toHaveLength(2);
      expect(calls[0]?.questions).toHaveLength(2);
      expect(calls[1]?.model).toBe('claude-sonnet-5-5');
      expect(calls[1]?.questions).toHaveLength(1);
      expect(calls[1]?.questions[0]?.options).toEqual(['Yes', 'No']);
      expect(result.results[0]?.tierSummary).toMatchObject({ tier3: 1, sonnet: 1, unresolved: 0 });
      expect(result.sonnetCalls).toBe(1);
      expect(events.find(e => e.stage === 'ai_batch')).toMatchObject({ status: 'completed', details: { questions: 2, returned: 1, accepted: 1, unresolved: 1, missing_result: 1 } });
      expect(events.find(e => e.stage === 'sonnet_batch')).toMatchObject({ status: 'completed', details: { questions: 1, returned: 1, accepted: 1, unresolved: 0 } });
      expect(JSON.stringify(events.filter(e => e.stage.endsWith('_batch')))).not.toContain('Question A?');
    } finally { vi.unstubAllGlobals(); }
  });

  it('records a safe Sonnet HTTP error without marking the batch completed', async () => {
    const events: Array<{ stage: string, status: string, errorCode?: string, details?: Record<string, number> }> = [];
    const fetchMock = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ content: [{ type: 'text', text: '{"resolutions":[]}' }] }) })
      .mockResolvedValueOnce({ ok: false, status: 400 });
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const db = { query: vi.fn().mockImplementation(async (sql: string) => {
      if (sql.includes('FROM public.resume_parsed')) return { rows: [mockSyntheticCandidateData.resumeParsed] };
      if (sql.includes('FROM public.client_onboarding_details')) return { rows: [mockSyntheticCandidateData.clientProfile] };
      if (sql.includes('FROM public.reference_metadata')) return { rows: [{ payload: {} }] };
      if (sql.includes('INSERT INTO public.resolved_answers')) return { rows: [{ id: 'ra-1', status: 'needs_review' }] };
      return { rows: [] };
    }) };
    vi.stubGlobal('fetch', fetchMock);
    try {
      const result = await resolveClientBatch({
        dbClient: db, applywizzId: 'AWL-TEST-001',
        jobItems: [{ jobKey: 'job_1', jobUrl: 'https://example.invalid/1', scanMap: makeScanMap('example|1', [
          { key: 's1:f2', label: 'Synthetic question?', type: 'radio', required: true, options: ['Yes', 'No'] },
        ]) }],
        aiOptions: { apiKey: 'synthetic-key', fallbackModel: 'claude-sonnet-5-5' },
        onEvent: async event => { events.push(event); },
      });
      expect(result.results[0]?.tierSummary.unresolved).toBe(1);
      expect(events.find(e => e.stage === 'sonnet_batch')).toMatchObject({ status: 'failed', errorCode: 'http_400', details: { questions: 1, accepted: 0, unresolved: 1 } });
      expect(JSON.stringify(events)).not.toContain('Synthetic question?');
    } finally { vi.unstubAllGlobals(); errorLog.mockRestore(); }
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

  it('drops job_key completely during batch resolution when form requires SSN or last 4 digits', async () => {
    const ssnScanMap = makeScanMap('ssn|1', [
      { key: 's1:f9', label: 'Please provide the last 4 digits of your social security number.', type: 'textarea', required: true },
    ]);
    const deletedSql: string[] = [];
    const mockDb = {
      query: vi.fn().mockImplementation(async (sql: string) => {
        if (sql.includes('DELETE FROM')) deletedSql.push(sql);
        if (sql.includes('FROM public.resume_parsed')) return { rows: [mockSyntheticCandidateData.resumeParsed] };
        if (sql.includes('FROM public.client_onboarding_details')) return { rows: [mockSyntheticCandidateData.clientProfile] };
        if (sql.includes('FROM public.question_bank')) return { rows: [] };
        if (sql.includes('FROM public.reference_metadata')) return { rows: [{ payload: {} }] };
        return { rows: [] };
      }),
    };
    const events: unknown[] = [];
    const res = await resolveClientBatch({
      dbClient: mockDb,
      applywizzId: 'AWL-TEST-001',
      jobItems: [{ jobKey: 'job_444', jobUrl: 'https://ssn.example.invalid/1', scanMap: ssnScanMap }],
      onEvent: async ev => { events.push(ev); },
    });
    expect(res.results).toHaveLength(0);
    expect(deletedSql).toHaveLength(4);
    expect(events).toContainEqual(expect.objectContaining({ jobKey: 'job_444', stage: 'ssn_drop', status: 'dropped_ssn' }));
  });
});

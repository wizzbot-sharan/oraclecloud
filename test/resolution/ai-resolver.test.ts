import { describe, it, expect, vi } from 'vitest';
import { resolveWithClaude, resolveWithClaudeFallback, buildResolutionPrompt, saveBankUpserts, SONNET_FALLBACK_PROMPT, STATIC_SYSTEM_PROMPT } from '../../src/resolution/ai-resolver.mjs';
import { aggregateCandidate } from '../../src/resolution/client-aggregator.mjs';
import { mockSyntheticCandidateData } from './fixtures/mock-candidate.mjs';

describe('Claude AI Resolver (Tier 3)', () => {
  const candidate = aggregateCandidate(mockSyntheticCandidateData);

  const mockQuestions = [
    {
      key: 's3:f1',
      label: 'Do you currently have an active Security Clearance?',
      type: 'radio_pills',
      required: true,
      options: ['Yes', 'No']
    },
    {
      key: 's3:f2',
      label: 'Are you willing to travel domestically up to 25%?',
      type: 'radio_pills',
      required: true,
      options: ['Yes', 'No']
    },
    {
      key: 's3:f3',
      label: 'Secret clearance level details (if applicable)',
      type: 'input',
      required: true
    }
  ];

  it('builds untrusted question prompt with isolated tags and enriched 69-column context', () => {
    const enriched = aggregateCandidate({
      resumeParsed: mockSyntheticCandidateData.resumeParsed,
      clientOnboarding: {
        ...mockSyntheticCandidateData.clientProfile,
        ...mockSyntheticCandidateData.clientAdditionalInfo,
        salary_range: '$130,000',
        salary_period: 'Annual',
        financial_licenses: 'Series 7',
        employment_status: 'Employed',
        date_of_birth: '1990-01-01',
        religion: 'Private'
      }
    });
    const prompt = buildResolutionPrompt(mockQuestions, enriched);
    expect(prompt).toContain('<candidate_facts>');
    expect(prompt).toContain('<untrusted_questions>');
    expect(prompt).toContain('$130,000');
    expect(prompt).toContain('Series 7');
    expect(prompt).toContain('Employed');
    expect(prompt).not.toContain('1990-01-01');
    expect(prompt).not.toContain('Private');
  });

  it('validates and reconciles array answers for select fields with multiple: true', async () => {
    const multiQuestion = [
      {
        key: 's2:f15',
        label: 'Do any of the following apply to you?',
        type: 'select',
        multiple: true,
        required: true,
        options: ['CPA', 'CFA', 'None of the above']
      }
    ];
    const result = await resolveWithClaude(multiQuestion, candidate, {
      mockResponse: {
        resolutions: [
          { questionId: 's2:f15', answer: ['CPA', 'CFA'], confidence: 0.92, evidence: 'Licenses match.' }
        ]
      }
    });
    expect(result.resolvedAnswers[0]?.value).toEqual(['CPA', 'CFA']);
    expect(result.bankUpserts[0]?.fieldType).toBe('multi_select');
  });

  it('accepts answers with confidence > 0.70 and valid options', async () => {
    const mockResponse = {
      resolutions: [
        {
          questionId: 's3:f1',
          answer: 'No',
          confidence: 0.95,
          evidence: 'Candidate profile lists no security clearances.'
        },
        {
          questionId: 's3:f2',
          answer: 'Yes',
          confidence: 0.85,
          evidence: 'Profile states willing_to_relocate is true.'
        },
        {
          questionId: 's3:f3',
          answer: 'Top Secret',
          confidence: 0.60, // <= 0.70 -> must be rejected
          evidence: 'Guessing based on title.'
        }
      ]
    };

    const result = await resolveWithClaude(mockQuestions, candidate, { mockResponse });
    expect(result.resolvedAnswers.length).toBe(2);

    const q1 = result.resolvedAnswers.find(a => a.questionKey === 's3:f1');
    expect(q1?.value).toBe('No');
    expect(q1?.source).toBe('tier3_ai_claude');
    expect(q1?.confidence).toBe(0.95);

    const q2 = result.resolvedAnswers.find(a => a.questionKey === 's3:f2');
    expect(q2?.value).toBe('Yes');

    // s3:f3 was confidence 0.60 -> must be in remainingUnresolved
    expect(result.remainingUnresolved.length).toBe(1);
    expect(result.remainingUnresolved[0].key).toBe('s3:f3');

    // Bank upserts generated for high confidence answers
    expect(result.bankUpserts.length).toBe(2);
    expect(result.bankUpserts[0]?.applywizzId).toBe(candidate.applywizzId);
    expect(result.bankUpserts[0]?.source).toBe('ai');
    expect(result.bankUpserts[0]?.value).toBe('No');
  });

  it('rejects AI answer when choice is not in field options', async () => {
    const mockResponse = {
      resolutions: [
        {
          questionId: 's3:f1',
          answer: 'Maybe / In Progress', // not in ['Yes', 'No']
          confidence: 0.95,
          evidence: 'Candidate in process.'
        }
      ]
    };

    const result = await resolveWithClaude([mockQuestions[0]], candidate, { mockResponse });
    expect(result.resolvedAnswers.length).toBe(0);
    expect(result.remainingUnresolved.length).toBe(1);
    expect(result.bankUpserts.length).toBe(0);
  });

  it('generates and executes database upserts into question_bank', async () => {
    const mockDb = {
      query: vi.fn().mockResolvedValue({ rowCount: 1 })
    };

    const bankUpserts = [
      {
        applywizzId: 'AWL-TEST-001',
        questionLabel: 'Do you currently have an active Security Clearance?',
        fieldType: 'radio_pills',
        value: 'No',
        source: 'ai',
        confidence: 0.95
      }
    ];

    const saved = await saveBankUpserts(mockDb, bankUpserts);
    expect(saved).toBe(1);
    expect(mockDb.query).toHaveBeenCalledTimes(2);
    const selectSql = (mockDb.query.mock.calls[0] as unknown as string[])[0];
    const insertSql = (mockDb.query.mock.calls[1] as unknown as string[])[0];
    expect(selectSql).toContain('SELECT id, source FROM public.question_bank');
    expect(insertSql).toContain('INSERT INTO public.question_bank');
  });

  it('does not infer answers from absent candidate facts and requires evidence above 0.70', async () => {
    expect(STATIC_SYSTEM_PROMPT).toContain('Missing information is not evidence');
    expect(STATIC_SYSTEM_PROMPT).not.toContain('default to "No"');
    const result = await resolveWithClaude(mockQuestions.slice(0, 2), candidate, { mockResponse: { resolutions: [
      { questionId: 's3:f1', answer: 'No', confidence: 0.70, evidence: 'Fact' },
      { questionId: 's3:f2', answer: 'Yes', confidence: 0.95, evidence: '' },
    ] } });
    expect(result.resolvedAnswers).toHaveLength(0);
    expect(result.remainingUnresolved).toHaveLength(2);
  });

  it('rejects choice answers when options are missing and invalid checkbox answers', async () => {
    const questions = [
      { key: 'choice', label: 'Choose one', type: 'select', required: true },
      { key: 'check', label: 'Confirm', type: 'checkbox', required: true },
    ];
    const result = await resolveWithClaude(questions, candidate, { mockResponse: { resolutions: [
      { questionId: 'choice', answer: 'Unlisted', confidence: 0.95, evidence: 'Fact' },
      { questionId: 'check', answer: 'Maybe', confidence: 0.95, evidence: 'Fact' },
    ] } });
    expect(result.resolvedAnswers).toHaveLength(0);
    expect(result.remainingUnresolved).toHaveLength(2);
    expect(result.diagnostics.rejected).toMatchObject({ missingOptions: 1, invalidValue: 1 });
  });

  it('counts model abstentions and validation rejections without storing answer text', async () => {
    const result = await resolveWithClaude(mockQuestions, candidate, { mockResponse: { resolutions: [
      { questionId: 's3:f1', answer: null, confidence: 0, evidence: 'No fact' },
      { questionId: 's3:f2', answer: 'Yes', confidence: 0.69, evidence: 'Fact' },
      { questionId: 'unknown', answer: 'Secret', confidence: 0.99, evidence: 'Fact' },
      null,
    ] } });
    expect(result.diagnostics).toMatchObject({ requestStatus: 'ok', returned: 4, accepted: 0, unknownQuestionIds: 2,
      rejected: { noAnswer: 1, lowConfidence: 1, missingResult: 1 } });
    expect(JSON.stringify(result.diagnostics)).not.toContain('Secret');
  });

  it('distinguishes HTTP and malformed-response failures', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({ ok: false, status: 400, json: async () => ({ error: { type: 'invalid_request_error', message: 'Do not log this message' } }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ content: [{ type: 'text', text: 'not json' }] }) })
      .mockResolvedValueOnce({ ok: true, json: async () => { throw new SyntaxError('synthetic JSON error'); } });
    const warn = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', fetchMock);
    try {
      const http = await resolveWithClaude([mockQuestions[0]], candidate, { apiKey: 'synthetic-key' });
      const parse = await resolveWithClaude([mockQuestions[0]], candidate, { apiKey: 'synthetic-key' });
      const apiJson = await resolveWithClaude([mockQuestions[0]], candidate, { apiKey: 'synthetic-key' });
      expect(http.diagnostics).toMatchObject({ requestStatus: 'http_error', httpStatus: 400, apiErrorType: 'invalid_request_error', accepted: 0 });
      expect(JSON.stringify(http.diagnostics)).not.toContain('Do not log this message');
      expect(parse.diagnostics).toMatchObject({ requestStatus: 'invalid_json', accepted: 0 });
      expect(apiJson.diagnostics).toMatchObject({ requestStatus: 'invalid_api_json', accepted: 0 });
      expect(http.remainingUnresolved).toHaveLength(1);
      expect(parse.remainingUnresolved).toHaveLength(1);
      expect(apiJson.remainingUnresolved).toHaveLength(1);
    } finally { vi.unstubAllGlobals(); warn.mockRestore(); }
  });

  it('sends only Haiku leftovers to Sonnet with choices and repeatable context', async () => {
    const questions = [mockQuestions[0], { ...mockQuestions[1], entryContext: 'Example Employer' }];
    const result = await resolveWithClaudeFallback(questions, candidate, {
      mockResponse: { resolutions: [{ questionId: 's3:f1', answer: 'No', confidence: 0.9, evidence: 'Explicit fact' }] },
      fallbackModel: 'claude-sonnet-5-5',
      fallbackMockResponse: { resolutions: [{ questionId: 's3:f2', answer: 'Yes', confidence: 0.9, evidence: 'Explicit fact' }] },
    });
    expect(result.haiku.resolvedAnswers).toHaveLength(1);
    expect(result.sonnet.resolvedAnswers).toHaveLength(1);
    expect(result.sonnet.bankUpserts[0]?.questionLabel).toBe('Example Employer :: Are you willing to travel domestically up to 25%?');
    const prompt = buildResolutionPrompt(result.haiku.remainingUnresolved, candidate);
    expect(prompt).toContain('Example Employer');
    expect(prompt).toContain('"options": [');
    expect(prompt).toContain('"Yes"');
    expect(prompt).toContain('"No"');
    expect(prompt).not.toContain('Do you currently have an active Security Clearance?');
  });

  it('preserves a manual question-bank correction against AI upserts', async () => {
    const db = { query: vi.fn().mockResolvedValue({ rows: [{ id: 'manual-1', source: 'manual' }] }) };
    expect(await saveBankUpserts(db, [{ applywizzId: 'AWL-TEST-001', questionLabel: 'Question', value: 'Yes', source: 'ai', confidence: 0.9 }])).toBe(0);
    expect(db.query).toHaveBeenCalledTimes(1);
  });

  it('skips Sonnet when Haiku resolves everything and keeps leftovers on Sonnet failure', async () => {
    const create = vi.fn()
      .mockResolvedValueOnce({ content: [{ type: 'text', text: JSON.stringify({ resolutions: [{ questionId: 's3:f1', answer: 'No', confidence: 0.9, evidence: 'Explicit fact' }] }) }] })
      .mockResolvedValueOnce({ content: [{ type: 'text', text: '{"resolutions":[]}' }] })
      .mockRejectedValueOnce(new Error('synthetic failure'));
    const options = { client: { messages: { create } }, fallbackModel: 'claude-sonnet-5-5' };
    const complete = await resolveWithClaudeFallback([mockQuestions[0]], candidate, options);
    expect(complete.sonnet.remainingUnresolved).toHaveLength(0);
    expect(create).toHaveBeenCalledTimes(1);
    const failed = await resolveWithClaudeFallback([mockQuestions[0]], candidate, options);
    expect(failed.sonnet.remainingUnresolved).toHaveLength(1);
    expect(create).toHaveBeenCalledTimes(3);
  });

  it('includes inline schema in SONNET_FALLBACK_PROMPT, disables thinking on Sonnet fetch calls, and passes resumeExcerpt + computedExperienceYears', async () => {
    expect(SONNET_FALLBACK_PROMPT).toContain('"resolutions"');
    expect(STATIC_SYSTEM_PROMPT).toContain('resumeExcerpt');
    const prompt = buildResolutionPrompt(mockQuestions, {
      ...candidate,
      experienceYears: null,
      computedExperienceYears: '5',
      resumeExcerpt: 'Coursework: C++ and simulation modeling.',
    });
    expect(prompt).toContain('"experienceYears": "5"');
    expect(prompt).toContain('Coursework: C++ and simulation modeling.');

    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({ content: [{ type: 'text', text: '{"resolutions":[]}' }] }),
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
      await resolveWithClaude([mockQuestions[0]], candidate, {
        apiKey: 'synthetic-key',
        model: 'claude-sonnet-5-5',
        systemPrompt: SONNET_FALLBACK_PROMPT,
      });
      const reqBody = JSON.parse(String((fetchMock.mock.calls[0]?.[1] as { body: string }).body));
      expect(reqBody.thinking).toEqual({ type: 'between_tools' });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('includes structured certifications in candidateSummary and preserves entryKey and entryContext on resolved answers', async () => {
    const certCandidate = { ...candidate, certifications: ['AWS Solutions Architect'] };
    const repeatableQuestion = {
      key: 's1:r2:f3',
      label: 'Issuing Authority *',
      type: 'text',
      required: true,
      options: null,
      entryKey: 'lic-1',
      entryContext: 'AWS Solutions Architect',
    };
    const prompt = buildResolutionPrompt([repeatableQuestion], certCandidate);
    expect(prompt).toContain('"certifications"');
    expect(prompt).toContain('AWS Solutions Architect');

    const result = await resolveWithClaude([repeatableQuestion], certCandidate, {
      mockResponse: {
        resolutions: [
          { questionId: 's1:r2:f3', answer: 'Amazon Web Services', confidence: 0.9, evidence: 'Certification AWS Solutions Architect' },
        ],
      },
    });
    expect(result.resolvedAnswers[0]).toMatchObject({
      questionKey: 's1:r2:f3',
      entryKey: 'lic-1',
      entryContext: 'AWS Solutions Architect',
      value: 'Amazon Web Services',
    });
  });
});

import { describe, it, expect, vi } from 'vitest';
import { resolveWithClaude, buildResolutionPrompt, saveBankUpserts } from '../../src/resolution/ai-resolver.mjs';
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

  it('accepts answers with confidence > 0.80 and valid options', async () => {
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
          confidence: 0.60, // <= 0.80 -> must be rejected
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
    expect(selectSql).toContain('SELECT id FROM public.question_bank');
    expect(insertSql).toContain('INSERT INTO public.question_bank');
  });
});

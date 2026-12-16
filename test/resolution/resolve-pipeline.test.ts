import { describe, it, expect } from 'vitest';
import { resolveApplicationPipeline } from '../../src/resolution/resolve-pipeline.mjs';
import { mockSyntheticCandidateData } from './fixtures/mock-candidate.mjs';

describe('Resolution Pipeline Orchestrator', () => {
  const mockScanMap = {
    schemaVersion: 2,
    sections: [
      {
        key: 's1',
        sectionTitle: 'Contact',
        fields: [
          { key: 's1:f1', label: 'First Name *', type: 'input', required: true },
          { key: 's1:f2', label: 'Last Name *', type: 'input', required: true },
          { key: 's1:f3', label: 'Email *', type: 'email', required: true },
          { key: 's1:f4', label: 'Address Line 1 *', type: 'input', required: true },
          { key: 's1:f5', label: 'City *', type: 'select', required: true }
        ]
      },
      {
        key: 's2',
        sectionTitle: 'Experience',
        repeatableGroups: [
          {
            key: 's2:r1',
            triggerButtonText: 'Add Experience',
            containerType: 'timeline-form',
            subFields: [
              { key: 's2:r1:f1', label: 'Employer *', type: 'input', required: true },
              { key: 's2:r1:f2', label: 'Job Title *', type: 'input', required: true }
            ]
          }
        ],
        fields: []
      },
      {
        key: 's3',
        sectionTitle: 'Custom Questions',
        fields: [
          {
            key: 's3:f1',
            label: 'Do you have an active security clearance?',
            type: 'radio_pills',
            required: true,
            options: ['Yes', 'No']
          },
          {
            key: 's3:f2',
            label: 'Provide an example of an AI application you built',
            type: 'textarea',
            required: true
          }
        ]
      }
    ]
  };

  const mockBankRows = [
    {
      id: 'qb-1',
      applywizz_id: 'AWL-TEST-001',
      question_label: 'Do you have an active security clearance?',
      field_type: 'select',
      value: 'No',
      source: 'manual',
      confidence: 1.0
    }
  ];

  const mockAiOptions = {
    mockResponse: {
      resolutions: [
        {
          questionId: 's3:f2',
          answer: 'I built a distributed RAG pipeline with Node.js and vector embeddings.',
          confidence: 0.92,
          evidence: 'Resume lists Node.js and distributed workflow systems.'
        }
      ]
    }
  };

  it('runs Tiers 1, 2, and 3 seamlessly and formats output for filler', async () => {
    const pipeline = await resolveApplicationPipeline({
      scanMap: mockScanMap,
      rawCandidateData: mockSyntheticCandidateData,
      candidateBankRows: mockBankRows,
      locationMetadata: {
        cities: ['Falls Church, Falls Church City, VA'],
        states: ['VA']
      },
      aiOptions: mockAiOptions
    });

    // Breakdown check
    expect(pipeline.breakdown.tier1Count).toBeGreaterThan(5); // Contact + 2 Experience cards
    expect(pipeline.breakdown.tier2Count).toBe(1); // Security clearance from bank
    expect(pipeline.breakdown.tier3Count).toBe(1); // AI essay from Claude
    expect(pipeline.breakdown.unresolvedCount).toBe(0);

    // Answers structure check (must match filler expectations)
    expect(Array.isArray(pipeline.answers)).toBe(true);
    for (const ans of pipeline.answers) {
      expect(typeof ans.questionKey).toBe('string');
      expect(ans.value).toBeDefined();
    }

    // Verify Experience repeatables have entryKey
    const expAnswers = pipeline.answers.filter(a => a.questionKey.startsWith('s2:r1'));
    expect(expAnswers.some(a => (a as { entryKey?: string }).entryKey === 'exp-1')).toBe(true);
    expect(expAnswers.some(a => (a as { entryKey?: string }).entryKey === 'exp-2')).toBe(true);

    // Verify Claude auto-save upsert was generated
    expect(pipeline.bankUpserts.length).toBe(1);
    expect(pipeline.bankUpserts[0].questionLabel).toBe('Provide an example of an AI application you built');
    expect(pipeline.bankUpserts[0].source).toBe('ai');
  });

  it('uses Sonnet for Haiku leftovers in the single-form path', async () => {
    const pipeline = await resolveApplicationPipeline({
      scanMap: mockScanMap,
      rawCandidateData: mockSyntheticCandidateData,
      candidateBankRows: mockBankRows,
      locationMetadata: { cities: ['Falls Church, Falls Church City, VA'], states: ['VA'] },
      aiOptions: {
        mockResponse: { resolutions: [] },
        fallbackModel: 'claude-sonnet-5-5',
        fallbackMockResponse: mockAiOptions.mockResponse,
      },
    });
    expect(pipeline.breakdown.tier3Count).toBe(0);
    expect(pipeline.breakdown.sonnetCount).toBe(1);
    expect(pipeline.breakdown.unresolvedCount).toBe(0);
    expect(pipeline.bankUpserts).toHaveLength(1);
  });

  it('leaves a required select unresolved when its answer is absent from 500 captured options', async () => {
    const truncatedOptions = Array.from({ length: 500 }, (_, i) => `Opt ${i}`);
    const scanMap = {
      schemaVersion: 2,
      sections: [
        {
          key: 's1',
          fields: [],
          repeatableGroups: [
            {
              key: 's1:r3',
              triggerButtonText: 'Add Education',
              containerType: 'timeline-form',
              subFields: [
                { key: 's1:r3:f4', label: 'School', type: 'select', required: true, options: truncatedOptions }
              ]
            }
          ]
        }
      ]
    };
    const noSchoolData = {
      ...mockSyntheticCandidateData,
      resumeParsed: {
        ...mockSyntheticCandidateData.resumeParsed,
        education: [{ degree: "Bachelor's Degree", school: '', field_of_study: 'CS' }]
      }
    };

    const pipeline = await resolveApplicationPipeline({
      scanMap,
      rawCandidateData: noSchoolData,
      candidateBankRows: [],
      locationMetadata: {},
      aiOptions: {
        mockResponse: {
          resolutions: [
            { questionId: 's1:r3:f4', answer: 'University of Texas', confidence: 0.95, evidence: 'From test mock' }
          ]
        }
      }
    });

    expect(pipeline.answers).not.toContainEqual(expect.objectContaining({ questionKey: 's1:r3:f4', value: 'University of Texas' }));
    expect(pipeline.unresolvedQuestions).toEqual(expect.arrayContaining([expect.objectContaining({ key: 's1:r3:f4', entryKey: 'edu-1' })]));
  });

  it('re-checks conditional branches triggered by Tier 2 and Tier 3 answers', async () => {
    const scanMap = {
      schemaVersion: 2,
      sections: [{
        key: 's1',
        fields: [
          { key: 's1:f1', label: 'How did you hear about us?', type: 'select', required: true, options: ['LinkedIn', 'Other'] },
          { key: 's1:f2', label: 'Have you ever worked for Acme?', type: 'radio_pills', required: true, options: ['Yes', 'No'] },
        ],
        conditionalBranches: [
          {
            key: 's1:c1',
            parentQuestionKey: 's1:f1',
            triggerOption: 'Other',
            revealedFields: [{ key: 's1:c1:f1', label: 'Please specify source', type: 'input', required: true }],
          },
          {
            key: 's1:c2',
            parentQuestionKey: 's1:f2',
            triggerOption: 'Yes',
            revealedFields: [{ key: 's1:c2:f1', label: 'Former employee ID', type: 'input', required: true }],
          },
        ],
        repeatableGroups: [],
      }],
    };
    const bankRows = [
      { id: 'b1', question_label: 'How did you hear about us?', field_type: 'select', value: 'Other', source: 'manual', confidence: 1.0 },
    ];
    const pipeline = await resolveApplicationPipeline({
      scanMap,
      rawCandidateData: mockSyntheticCandidateData,
      candidateBankRows: bankRows,
      locationMetadata: {},
      aiOptions: {
        mockResponse: {
          resolutions: [
            { questionId: 's1:f2', answer: 'Yes', confidence: 0.95, evidence: 'Mocked prior employment' },
            { questionId: 's1:c1:f1', answer: 'Career Fair', confidence: 0.9, evidence: 'Mocked source' },
          ],
        },
      },
    });
    expect(pipeline.answers).toContainEqual(expect.objectContaining({ questionKey: 's1:c1:f1', value: 'Career Fair' }));
    expect(pipeline.unresolvedQuestions).toEqual(expect.arrayContaining([expect.objectContaining({ key: 's1:c2:f1' })]));
  });

  it('routes required non-exception repeatable subfields through bank -> Haiku -> Sonnet with options and entry context while skipping optional groups', async () => {
    const scanMap = {
      schemaVersion: 2,
      sections: [{
        key: 's1',
        fields: [],
        conditionalBranches: [],
        repeatableGroups: [
          {
            key: 's1:r1',
            entityName: 'License',
            triggerButtonText: 'Add License',
            containerType: 'profile-item-form',
            parentRequired: false,
            subFields: [
              { key: 's1:r1:f1', label: 'License Type *', type: 'select', required: true, options: ['PMP', 'Other'] },
            ],
          },
          {
            key: 's1:r2',
            entityName: 'License',
            triggerButtonText: 'Add License',
            containerType: 'profile-item-form',
            parentRequired: true,
            subFields: [
              { key: 's1:r2:f1', label: 'License or Certificate *', type: 'select', required: true, options: ['AWS Solutions Architect', 'PMP'] },
              { key: 's1:r2:f2', label: 'Issuing Authority *', type: 'select', required: true, options: ['Amazon Web Services', 'PMI'] },
              { key: 's1:r2:f3', label: 'Credential Status *', type: 'select', required: true, options: ['Active', 'Expired'] },
            ],
          },
        ],
      }],
    };
    const candidateData = {
      ...mockSyntheticCandidateData,
      resumeParsed: {
        ...mockSyntheticCandidateData.resumeParsed,
        certifications: ['AWS Solutions Architect'],
      },
    };
    const bankRows = [
      {
        id: 'qb-lic-auth',
        question_label: 'AWS Solutions Architect :: Issuing Authority *',
        field_type: 'select',
        value: 'Amazon Web Services',
        source: 'manual',
        confidence: 1.0,
      },
    ];

    const haikuSeen: string[] = [];
    const sonnetSeen: string[] = [];
    const pipeline = await resolveApplicationPipeline({
      scanMap,
      rawCandidateData: candidateData,
      candidateBankRows: bankRows,
      locationMetadata: {},
      aiOptions: {
        client: {
          messages: {
            create: async (req: { model?: string; messages?: Array<{ content?: string }> }) => {
              const isSonnet = req.model === 'claude-sonnet-5-5';
              const userText = String(req.messages?.[0]?.content || '');
              if (isSonnet) {
                sonnetSeen.push(userText);
                return {
                  content: [{
                    type: 'text',
                    text: JSON.stringify({
                      resolutions: [{
                        questionId: 's1:r2:f3',
                        answer: 'Active',
                        confidence: 0.91,
                        evidence: 'Certification AWS Solutions Architect is current.',
                      }],
                    }),
                  }],
                };
              }
              haikuSeen.push(userText);
              return { content: [{ type: 'text', text: '{"resolutions":[]}' }] };
            },
          },
        },
        fallbackModel: 'claude-sonnet-5-5',
      },
    });

    // Optional parent (s1:r1) is excluded from all tiers and unresolvedQuestions
    expect(pipeline.answers.some(a => a.questionKey.startsWith('s1:r1'))).toBe(false);
    expect(pipeline.unresolvedQuestions.some((q: { key?: string }) => String(q.key).startsWith('s1:r1'))).toBe(false);
    expect(haikuSeen[0]).not.toContain('License Type *');
    expect(sonnetSeen[0]).not.toContain('License Type *');

    // Required parent (s1:r2) resolves f1 via Tier 1, f2 via Tier 2 bank, and f3 via Haiku -> Sonnet with options and entryContext
    expect(pipeline.answers).toContainEqual(expect.objectContaining({ questionKey: 's1:r2:f1', entryKey: 'lic-1', value: 'AWS Solutions Architect' }));
    expect(pipeline.answers).toContainEqual(expect.objectContaining({ questionKey: 's1:r2:f2', entryKey: 'lic-1', value: 'Amazon Web Services' }));
    expect(pipeline.answers).toContainEqual(expect.objectContaining({ questionKey: 's1:r2:f3', entryKey: 'lic-1', value: 'Active' }));
    expect(haikuSeen[0]).toContain('Credential Status *');
    expect(haikuSeen[0]).toContain('AWS Solutions Architect');
    expect(haikuSeen[0]).toContain('Active');
    expect(sonnetSeen[0]).toContain('Credential Status *');
    expect(sonnetSeen[0]).toContain('AWS Solutions Architect');
    expect(sonnetSeen[0]).toContain('Active');
    expect(pipeline.breakdown.sonnetCount).toBe(1);
    expect(pipeline.breakdown.unresolvedCount).toBe(0);
  });
});

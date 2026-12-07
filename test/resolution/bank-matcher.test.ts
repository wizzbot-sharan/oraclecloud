import { describe, it, expect } from 'vitest';
import { matchQuestionBank, calculateTokenSimilarity, applyManualCorrections } from '../../src/resolution/bank-matcher.mjs';

describe('manual correction precedence', () => {
  it('overrides the exact mapped question and matching employer only', () => {
    const scanMap = { sections: [{ fields: [{ key: 'f1', label: 'Preferred Name', type: 'input' }], repeatableGroups: [{ subFields: [{ key: 'f2', label: 'Job Title', type: 'input' }] }] }] };
    const tier1 = { resolvedAnswers: [
      { questionKey: 'f1', value: 'A', source: 'tier1' },
      { questionKey: 'f2', entryKey: 'exp-1', entryContext: 'First Co', value: 'Analyst', source: 'tier1' },
      { questionKey: 'f2', entryKey: 'exp-2', entryContext: 'Second Co', value: 'Manager', source: 'tier1' },
    ], unresolvedQuestions: [] };
    const bank = [
      { question_label: 'Preferred Name', field_type: 'input', value: 'B', source: 'manual' },
      { question_label: 'First Co :: Job Title', field_type: 'input', value: 'Senior Analyst', source: 'manual' },
      { question_label: 'Second Co :: Job Title', field_type: 'input', value: 'Wrong Source', source: 'ai' },
    ];
    expect(applyManualCorrections(tier1, scanMap, bank).resolvedAnswers.map((a: { value: unknown }) => a.value)).toEqual(['B', 'Senior Analyst', 'Manager']);
  });
});

describe('Question Bank Matcher (Tier 2)', () => {
  const mockBankRows = [
    {
      id: 'qb-1',
      applywizz_id: 'AWL-TEST-001',
      question_label: 'Do you currently have an active Security Clearance?',
      field_type: 'select',
      value: 'No',
      source: 'manual',
      confidence: 1.0
    },
    {
      id: 'qb-2',
      applywizz_id: 'AWL-TEST-001',
      question_label: 'How did you hear about this opportunity?',
      field_type: 'select',
      value: 'LinkedIn',
      source: 'ai',
      confidence: 0.95
    },
    {
      id: 'qb-3',
      applywizz_id: 'AWL-TEST-001',
      question_label: 'Willingness to travel domestically',
      field_type: 'select',
      value: 'InvalidOptionNotInForm',
      source: 'ai',
      confidence: 0.90
    }
  ];

  it('calculates token similarity correctly', () => {
    const sim = calculateTokenSimilarity(
      'Do you have an active security clearance?',
      'Do you currently have an active Security Clearance?'
    );
    expect(sim).toBeGreaterThanOrEqual(0.88);

    const lowSim = calculateTokenSimilarity('First Name', 'Upload Resume');
    expect(lowSim).toBe(0);
  });

  it('matches semantic question and validates options', () => {
    const unresolved = [
      {
        key: 's3:f1',
        label: 'Do you currently have an active Security Clearance? *',
        type: 'radio_pills',
        required: true,
        options: ['Yes', 'No']
      },
      {
        key: 's3:f2',
        label: 'How did you hear about this opportunity?',
        type: 'select',
        required: true,
        options: ['LinkedIn', 'Company Website', 'Referral', 'Other']
      }
    ];

    const result = matchQuestionBank(unresolved, mockBankRows);
    expect(result.resolvedAnswers.length).toBe(2);

    const q1 = result.resolvedAnswers.find(a => a.questionKey === 's3:f1');
    expect(q1?.value).toBe('No');
    expect(q1?.source).toBe('tier2_question_bank');

    const q2 = result.resolvedAnswers.find(a => a.questionKey === 's3:f2');
    expect(q2?.value).toBe('LinkedIn');
    expect(result.remainingUnresolved.length).toBe(0);
  });

  it('rejects bank match if stored value does not fit field options', () => {
    const unresolved = [
      {
        key: 's3:f3',
        label: 'Willingness to travel domestically',
        type: 'radio_pills',
        required: true,
        options: ['No', 'Yes', 'Up to 25%']
      }
    ];

    const result = matchQuestionBank(unresolved, mockBankRows);
    // qb-3 value is 'InvalidOptionNotInForm' -> must be rejected
    expect(result.resolvedAnswers.length).toBe(0);
    expect(result.remainingUnresolved.length).toBe(1);
    expect(result.remainingUnresolved[0].key).toBe('s3:f3');
  });

  it('matches light grammar variations via canonicalization and supports multi-select arrays', () => {
    const bankRows = [
      {
        id: 'qb-4',
        question_label: 'Please indicate your active security clearance status',
        field_type: 'radio_pills',
        value: 'No',
        confidence: 0.95
      },
      {
        id: 'qb-5',
        question_label: 'Do any of the following apply to you?',
        field_type: 'multi_select',
        value: ['CPA', 'CFA'],
        confidence: 0.95
      }
    ];

    const unresolved = [
      {
        key: 's3:f4',
        label: 'Indicate your active security clearance status for this role *',
        type: 'select',
        required: true,
        options: ['Yes', 'No']
      },
      {
        key: 's3:f5',
        label: 'Do any of the following apply to you?',
        type: 'select',
        multiple: true,
        required: true,
        options: ['CPA', 'CFA', 'None of the above']
      }
    ];

    const result = matchQuestionBank(unresolved, bankRows);
    expect(result.resolvedAnswers.find(a => a.questionKey === 's3:f4')?.value).toBe('No');
    expect(result.resolvedAnswers.find(a => a.questionKey === 's3:f5')?.value).toEqual(['CPA', 'CFA']);
  });

  it('rejects cross-employer matches and incompatible field types', () => {
    const bankRows = [
      {
        id: 'qb-6',
        question_label: 'Have you ever been employed by BNY?',
        field_type: 'radio_pills',
        value: 'Yes',
        confidence: 1.0
      },
      {
        id: 'qb-7',
        question_label: 'Available start date',
        field_type: 'datepicker',
        value: '2026-12-01',
        confidence: 1.0
      }
    ];

    const unresolved = [
      {
        key: 's3:f6',
        label: 'Have you ever been employed by WSP?',
        type: 'radio_pills',
        required: true,
        options: ['Yes', 'No']
      },
      {
        key: 's3:f7',
        label: 'Available start date',
        type: 'input',
        required: true
      }
    ];

    const result = matchQuestionBank(unresolved, bankRows);
    expect(result.resolvedAnswers.length).toBe(0);
    expect(result.remainingUnresolved.length).toBe(2);
  });
});

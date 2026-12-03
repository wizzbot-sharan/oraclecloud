import { describe, it, expect } from 'vitest';
import { mapDeterministicFacts, reconcileChoice } from '../../src/resolution/deterministic-mapper.mjs';
import { aggregateCandidate } from '../../src/resolution/client-aggregator.mjs';
import { matchOracleLocation } from '../../src/resolution/location-matcher.mjs';
import { mockSyntheticCandidateData } from './fixtures/mock-candidate.mjs';

describe('Deterministic Fact Mapper (Tier 1)', () => {
  const candidate = aggregateCandidate(mockSyntheticCandidateData);
  const location = matchOracleLocation(candidate.residentialAddress, {
    cities: ['Falls Church, Falls Church City, VA'],
    states: ['VA', 'CA'],
    stateMap: { Virginia: 'VA' },
    countries: ['United States'],
    postalCodes: ['22046, Falls Church, Falls Church City, VA']
  });

  const mockScanMap = {
    schemaVersion: 2,
    sections: [
      {
        key: 's1',
        sectionTitle: 'Contact Information',
        fields: [
          { key: 's1:f1', label: 'First Name *', type: 'input', required: true },
          { key: 's1:f2', label: 'Last Name *', type: 'input', required: true },
          { key: 's1:f3', label: 'Email Address *', type: 'email', required: true },
          { key: 's1:f4', label: 'Phone Number *', type: 'phone', required: true },
          { key: 's1:f5', label: 'Address Line 1 *', type: 'input', required: true },
          { key: 's1:f6', label: 'City *', type: 'select', required: true },
          { key: 's1:f7', label: 'State *', type: 'select', required: true, options: ['Virginia', 'California', 'Texas'] },
          { key: 's1:f8', label: 'ZIP Code *', type: 'select', required: true },
          { key: 's1:f9', label: 'Middle Name', type: 'input', required: false } // optional, should be skipped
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
              { key: 's2:r1:f2', label: 'Job Title *', type: 'input', required: true },
              { key: 's2:r1:f3', label: 'Start Date *', type: 'datepicker', required: true }
            ]
          }
        ],
        fields: []
      },
      {
        key: 's3',
        sectionTitle: 'Questionnaire',
        fields: [
          {
            key: 's3:f1',
            label: 'Are you legally authorized to work in the United States?',
            type: 'radio_pills',
            required: true,
            options: ['Yes', 'No']
          },
          {
            key: 's3:f2',
            label: 'Will you now or in the future require sponsorship?',
            type: 'radio_pills',
            required: true,
            options: ['Yes', 'No']
          },
          {
            key: 's3:f3',
            label: 'Do you have an active security clearance?', // bespoke, should stay unresolved for Tier 2/3
            type: 'radio_pills',
            required: true,
            options: ['Yes', 'No']
          }
        ]
      },
      {
        key: 's4',
        sectionTitle: 'Demographics',
        fields: [
          {
            key: 's4:f1',
            label: 'Select the races you identify with.',
            type: 'checkbox_group',
            required: true,
            options: ['Asian', 'Black or African American', 'White']
          },
          {
            key: 's4:f2',
            label: 'Do you have a disability?',
            type: 'radio_pills',
            required: true,
            options: [
              'Yes, I have a disability, or have had one in the past',
              'No, I do not have a disability and have not had one in the past',
              'I do not want to answer'
            ]
          }
        ]
      }
    ]
  };

  it('reconciles choices with options accurately', () => {
    expect(reconcileChoice('Yes', ['Yes', 'No'])).toBe('Yes');
    expect(reconcileChoice('Asian', ['Black', 'Asian', 'White'])).toBe('Asian');
    expect(reconcileChoice('No, I do not have a disability', [
      'Yes, I have a disability',
      'No, I do not have a disability and have not had one in the past'
    ])).toBe('No, I do not have a disability and have not had one in the past');
  });

  it('resolves required contact and address fields, skipping optional fields', () => {
    const result = mapDeterministicFacts(mockScanMap, candidate, location);

    const f1 = result.resolvedAnswers.find(a => a.questionKey === 's1:f1');
    expect(f1?.value).toBe('Alex');

    const f3 = result.resolvedAnswers.find(a => a.questionKey === 's1:f3');
    expect(f3?.value).toBe('alex.morgan@testpersonal.com');

    const f4 = result.resolvedAnswers.find(a => a.questionKey === 's1:f4');
    expect(f4?.value).toEqual({ country: '+1', number: '5550192834' });

    const f6 = result.resolvedAnswers.find(a => a.questionKey === 's1:f6');
    expect(f6?.value).toBe('Falls Church, Falls Church City, VA');

    const f7 = result.resolvedAnswers.find(a => a.questionKey === 's1:f7');
    expect(f7?.value).toBe('Virginia'); // reconciled to options

    // s1:f9 is optional (Middle Name), must not be resolved or unresolved
    expect(result.resolvedAnswers.some(a => a.questionKey === 's1:f9')).toBe(false);
    expect(result.unresolvedQuestions.some(q => q.key === 's1:f9')).toBe(false);
  });

  it('populates Experience cards for ALL resume entries with entryKeys', () => {
    const result = mapDeterministicFacts(mockScanMap, candidate, location);

    const exp1Answers = result.resolvedAnswers.filter(a => a.entryKey === 'exp-1');
    expect(exp1Answers.find(a => a.questionKey === 's2:r1:f1')?.value).toBe('Acme Corp');
    expect(exp1Answers.find(a => a.questionKey === 's2:r1:f2')?.value).toBe('Senior Software Engineer');
    expect(exp1Answers.find(a => a.questionKey === 's2:r1:f3')?.value).toEqual({ year: '2021', month: '03', day: '01' });

    const exp2Answers = result.resolvedAnswers.filter(a => a.entryKey === 'exp-2');
    expect(exp2Answers.find(a => a.questionKey === 's2:r1:f1')?.value).toBe('Beta Systems');
    expect(exp2Answers.find(a => a.questionKey === 's2:r1:f2')?.value).toBe('Software Developer');
  });

  it('resolves work authorization and demographics, leaving bespoke questions unresolved', () => {
    const result = mapDeterministicFacts(mockScanMap, candidate, location);

    expect(result.resolvedAnswers.find(a => a.questionKey === 's3:f1')?.value).toBe('Yes');
    expect(result.resolvedAnswers.find(a => a.questionKey === 's3:f2')?.value).toBe('No');

    // Demographics
    expect(result.resolvedAnswers.find(a => a.questionKey === 's4:f1')?.value).toEqual(['Asian']);
    expect(result.resolvedAnswers.find(a => a.questionKey === 's4:f2')?.value).toBe(
      'No, I do not have a disability and have not had one in the past'
    );

    // s3:f3 (active security clearance) is required and bespoke -> MUST BE UNRESOLVED
    expect(result.unresolvedQuestions.some(q => q.key === 's3:f3')).toBe(true);
  });

  it('skips duplicate country-codes-dropdown select when a composite phone field exists', () => {
    const scanWithDuplicatePhone = {
      schemaVersion: 2,
      sections: [
        {
          key: 's1',
          sectionTitle: 'Contact Information',
          fields: [
            { key: 's1:f1', id: 'phoneNumber', name: 'phoneNumber', label: 'Phone Number', type: 'phone', required: true },
            { key: 's1:f4', id: 'country-codes-dropdownphoneNumber', name: 'phoneNumber', label: 'Phone Number', type: 'select', required: true }
          ]
        }
      ]
    };

    const result = mapDeterministicFacts(scanWithDuplicatePhone, candidate, location);
    expect(result.resolvedAnswers.some(a => a.questionKey === 's1:f1')).toBe(true);
    expect(result.resolvedAnswers.some(a => a.questionKey === 's1:f4')).toBe(false);
    expect(result.unresolvedQuestions.some(q => q.key === 's1:f4')).toBe(false);
  });

  it('disambiguates Employer City / Country from Employer Name and handles 2-part vs 3-part datepickers', () => {
    const scanWithDisambiguation = {
      schemaVersion: 2,
      sections: [
        {
          key: 's1',
          sectionTitle: 'Experience',
          repeatableGroups: [
            {
              key: 's1:r1',
              triggerButtonText: 'Add Experience',
              containerType: 'timeline-form',
              subFields: [
                { key: 's1:r1:f1', label: 'Employer Name *', type: 'input', required: true },
                { key: 's1:r1:f2', label: 'Employer City', type: 'input', required: true },
                { key: 's1:r1:f3', label: 'Employer Country', type: 'select', options: ['United States', 'Canada'], required: true },
                { key: 's1:r1:f4', label: 'Start Date *', type: 'datepicker', parts: [{ part: 'month' }, { part: 'year' }], required: true }
              ]
            },
            {
              key: 's1:r2',
              triggerButtonText: 'Add Another Link',
              containerType: 'inline-links',
              subFields: [{ key: 's1:r2:f1', label: 'Link URL', type: 'url', required: false }]
            }
          ],
          fields: []
        }
      ]
    };

    const enrichedCandidate = aggregateCandidate({
      resumeParsed: mockSyntheticCandidateData.resumeParsed,
      clientOnboarding: {
        ...mockSyntheticCandidateData.clientProfile,
        ...mockSyntheticCandidateData.clientAdditionalInfo,
        linkedin_url: 'https://linkedin.com/in/alex-morgan',
        github_url: 'https://github.com/alex-morgan'
      }
    });

    const result = mapDeterministicFacts(scanWithDisambiguation, enrichedCandidate, location);
    const exp1 = result.resolvedAnswers.filter(a => a.entryKey === 'exp-1');
    expect(exp1.find(a => a.questionKey === 's1:r1:f1')?.value).toBe('Acme Corp');
    expect(exp1.find(a => a.questionKey === 's1:r1:f2')?.value).toBe('Richmond');
    expect(exp1.find(a => a.questionKey === 's1:r1:f3')?.value).toBe('United States');
    expect(exp1.find(a => a.questionKey === 's1:r1:f4')?.value).toEqual({ month: '03', year: '2021' });

    const links = result.resolvedAnswers.filter(a => a.questionKey === 's1:r2:f1');
    expect(links.map(l => ({ entryKey: l.entryKey, value: l.value }))).toEqual([
      { entryKey: 'link-1', value: 'https://linkedin.com/in/alex-morgan' },
      { entryKey: 'link-2', value: 'https://github.com/alex-morgan' }
    ]);
  });

  it('gates conditionalBranches by parent answer (matching key or label) and resolves new Tier 1 rules', () => {
    const scanWithBranches = {
      schemaVersion: 2,
      sections: [
        {
          key: 's1',
          sectionTitle: 'Questions',
          fields: [
            { key: 's1:f1', label: 'Middle Name', type: 'input', required: true },
            { key: 's1:f2', label: 'Are you willing to relocate for the role?', type: 'radio_pills', required: true, options: ['Yes', 'No'] },
            { key: 's1:f3', label: 'Are you willing to travel?', type: 'radio_pills', required: true, options: ['Yes', 'No'] },
            { key: 's1:f4', label: 'Have you ever been employed by WSP USA or any entity of WSP Global to your knowledge?', type: 'radio_pills', required: true, options: ['Yes', 'No'] },
            { key: 's1:f5', label: 'When are you available to start?', type: 'textarea', required: true }
          ],
          conditionalBranches: [
            {
              key: 's1:c1',
              parentQuestionKey: 'Have you ever been employed by WSP USA or any entity of WSP Global to your knowledge?',
              triggerOption: 'Yes',
              revealedFields: [
                { key: 's1:c1:f1', label: 'If yes, please enter the company name:', type: 'textarea', required: true }
              ]
            },
            {
              key: 's1:c2',
              parentQuestionKey: 's1:f2',
              triggerOption: 'Yes',
              revealedFields: [
                { key: 's1:c2:f1', label: 'Preferred relocation region', type: 'input', required: true }
              ]
            }
          ]
        }
      ]
    };

    const enrichedCandidate = aggregateCandidate({
      resumeParsed: mockSyntheticCandidateData.resumeParsed,
      clientOnboarding: {
        ...mockSyntheticCandidateData.clientProfile,
        ...mockSyntheticCandidateData.clientAdditionalInfo,
        middle_name: 'J',
        willing_to_relocate: true,
        willing_to_travel: false,
        worked_for_company_before: false,
        desired_start_date: '2 weeks notice'
      }
    });

    const result = mapDeterministicFacts(scanWithBranches, enrichedCandidate, location);
    expect(result.resolvedAnswers.find(a => a.questionKey === 's1:f1')?.value).toBe('J');
    expect(result.resolvedAnswers.find(a => a.questionKey === 's1:f2')?.value).toBe('Yes');
    expect(result.resolvedAnswers.find(a => a.questionKey === 's1:f3')?.value).toBe('No');
    expect(result.resolvedAnswers.find(a => a.questionKey === 's1:f4')?.value).toBe('No');
    expect(result.resolvedAnswers.find(a => a.questionKey === 's1:f5')?.value).toBe('2 weeks notice');

    // s1:c1:f1 must NOT be in unresolvedQuestions because parent s1:f4 resolved to 'No'
    expect(result.unresolvedQuestions.some(q => q.key === 's1:c1:f1')).toBe(false);
    // s1:c2:f1 MUST be in unresolvedQuestions because parent s1:f2 resolved to 'Yes'
    expect(result.unresolvedQuestions.some(q => q.key === 's1:c2:f1')).toBe(true);
  });

  it('parses Mon YYYY / Present dates, reconciles degree synonyms, decline options, and optional Upload Resume', () => {
    expect(reconcileChoice('Master of Science in Computer & Information Sciences', [
      "Bachelor's Degree",
      "Master's Degree",
      'Doctorate Degree'
    ])).toBe("Master's Degree");
    expect(reconcileChoice('I don’t wish to answer', [
      'Declines to Self-Identify',
      'Not a Protected Veteran'
    ])).toBe('Declines to Self-Identify');

    const scanWithRealFormats = {
      schemaVersion: 2,
      sections: [
        {
          key: 's1',
          fields: [{ key: 's1:f1', label: 'Upload Resume', type: 'file', required: false }],
          repeatableGroups: [
            {
              key: 's1:r1',
              triggerButtonText: 'Add Experience',
              containerType: 'timeline-form',
              subFields: [
                { key: 's1:r1:f1', label: 'Start Date', type: 'datepicker', parts: [{ part: 'month' }, { part: 'year' }], required: true },
                { key: 's1:r1:f2', label: 'End Date', type: 'datepicker', parts: [{ part: 'month' }, { part: 'year' }], required: true },
                { key: 's1:r1:f3', label: 'Current Job', type: 'checkbox', required: true }
              ]
            }
          ]
        }
      ]
    };

    const realFormatCandidate = aggregateCandidate({
      resumeParsed: {
        ...mockSyntheticCandidateData.resumeParsed,
        work_experience: [
          { employer: 'Current Co', job_title: 'Lead', start_date: 'Jan 2026', end_date: 'Present' }
        ]
      },
      clientOnboarding: {
        ...mockSyntheticCandidateData.clientProfile,
        ...mockSyntheticCandidateData.clientAdditionalInfo
      }
    });

    const result = mapDeterministicFacts(scanWithRealFormats, realFormatCandidate, location);
    expect(result.resolvedAnswers.find(a => a.questionKey === 's1:f1')?.value).toEqual({ sourceUrl: realFormatCandidate.documents.resumeUrl });
    expect(result.resolvedAnswers.find(a => a.questionKey === 's1:r1:f1')?.value).toEqual({ month: '01', year: '2026' });
    expect(result.resolvedAnswers.find(a => a.questionKey === 's1:r1:f2')).toBeUndefined();
    expect(result.resolvedAnswers.find(a => a.questionKey === 's1:r1:f3')?.value).toBe(true);
  });

  it('skips optional >=500-option repeatable subfields and routes missing required ones with entryKey', () => {
    const truncatedOptions = Array.from({ length: 500 }, (_, i) => `Opt ${i}`);
    const schoolField = { key: 's1:r3:f4', label: 'School', type: 'select', required: false, options: truncatedOptions };
    const scanWithTruncatedSchool = {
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
                { key: 's1:r3:f3', label: 'Degree', type: 'select', required: true, options: ["Bachelor's Degree", "Master's Degree"] },
                schoolField
              ]
            }
          ]
        }
      ]
    };

    const optRes = mapDeterministicFacts(scanWithTruncatedSchool, candidate, location);
    expect(optRes.resolvedAnswers.some(a => a.questionKey === 's1:r3:f3')).toBe(true);
    expect(optRes.resolvedAnswers.some(a => a.questionKey === 's1:r3:f4')).toBe(false);
    expect(optRes.unresolvedQuestions.some(q => q.key === 's1:r3:f4')).toBe(false);

    schoolField.required = true;
    const reqPresent = mapDeterministicFacts(scanWithTruncatedSchool, candidate, location);
    expect(reqPresent.resolvedAnswers.find(a => a.questionKey === 's1:r3:f4')).toMatchObject({
      questionKey: 's1:r3:f4',
      entryKey: 'edu-1',
      value: candidate.education[0].school
    });

    const noSchoolCandidate = aggregateCandidate({
      resumeParsed: {
        ...mockSyntheticCandidateData.resumeParsed,
        education: [{ degree: "Bachelor's Degree", school: '', field_of_study: 'CS' }]
      },
      clientOnboarding: {
        ...mockSyntheticCandidateData.clientProfile,
        ...mockSyntheticCandidateData.clientAdditionalInfo
      }
    });
    const reqMissing = mapDeterministicFacts(scanWithTruncatedSchool, noSchoolCandidate, location);
    expect(reqMissing.unresolvedQuestions).toEqual(
      expect.arrayContaining([expect.objectContaining({ key: 's1:r3:f4', entryKey: 'edu-1' })])
    );
  });

  it('resolves required Preferred First Name via field-rules.mjs and skips when optional', () => {
    const scanWithPreferred = {
      schemaVersion: 2,
      sections: [
        {
          key: 's1',
          fields: [
            { key: 's1:f22', label: 'Preferred First Name', type: 'input', required: true },
            { key: 's1:f23', label: 'Preferred Name', type: 'input', required: false }
          ]
        }
      ]
    };

    const res = mapDeterministicFacts(scanWithPreferred, candidate, location);
    expect(res.resolvedAnswers).toContainEqual({
      questionKey: 's1:f22',
      value: candidate.identity.firstName,
      source: 'tier1_field_rule',
      confidence: 1.0
    });
    expect(res.resolvedAnswers.some(a => a.questionKey === 's1:f23')).toBe(false);
    expect(res.unresolvedQuestions.some(q => q.key === 's1:f22' || q.key === 's1:f23')).toBe(false);
  });

  it('derives Education Start/End dates with month 08 for Master (-2y) and Bachelor (-4y) when only end year is known', () => {
    const eduSection = {
      key: 's1',
      sectionTitle: 'Education',
      fields: [],
      conditionalBranches: [],
      repeatableGroups: [{
        key: 's1:r1',
        triggerButtonText: 'Add Education',
        context: { heading: 'Education' },
        subFields: [
          { key: 's1:r1:f1', label: 'School *', type: 'text', required: true },
          { key: 's1:r1:f2', label: 'Start Date *', type: 'datepicker', required: true, parts: [{ part: 'month' }, { part: 'year' }] },
          { key: 's1:r1:f3', label: 'End Date *', type: 'datepicker', required: true, parts: [{ part: 'month' }, { part: 'year' }] }
        ]
      }]
    };
    const testCandidate = {
      ...candidate,
      education: [
        { entryKey: 'edu-1', school: 'State Univ', degree: 'Master of Science', major: 'CS', startDate: null, endDate: '2022' },
        { entryKey: 'edu-2', school: 'Tech Inst', degree: 'Bachelor of Technology', major: 'CS', startDate: null, endDate: '2019' },
        { entryKey: 'edu-3', school: 'Other Inst', degree: 'Master of Arts', major: 'Math', startDate: '2017-09', endDate: '2019-05' }
      ]
    };
    const out = mapDeterministicFacts({ schemaVersion: 2, sections: [eduSection] }, testCandidate, location);
    expect(out.resolvedAnswers.find(a => a.entryKey === 'edu-1' && a.questionKey === 's1:r1:f2')?.value).toEqual({ month: '08', year: '2020' });
    expect(out.resolvedAnswers.find(a => a.entryKey === 'edu-1' && a.questionKey === 's1:r1:f3')?.value).toEqual({ month: '08', year: '2022' });
    expect(out.resolvedAnswers.find(a => a.entryKey === 'edu-2' && a.questionKey === 's1:r1:f2')?.value).toEqual({ month: '08', year: '2015' });
    expect(out.resolvedAnswers.find(a => a.entryKey === 'edu-3' && a.questionKey === 's1:r1:f2')?.value).toEqual({ month: '09', year: '2017' });
  });

  it('surfaces missing required non-select Experience and Education sub-fields in unresolvedQuestions', () => {
    const sections = [{
      key: 's1',
      sectionTitle: 'Background',
      fields: [],
      conditionalBranches: [],
      repeatableGroups: [
        {
          key: 's1:r1',
          triggerButtonText: 'Add Education',
          context: { heading: 'Education' },
          subFields: [{ key: 's1:r1:f1', label: 'Start Date *', type: 'datepicker', required: true, parts: [{ part: 'month' }, { part: 'year' }] }]
        },
        {
          key: 's1:r2',
          triggerButtonText: 'Add Experience',
          context: { heading: 'Work Experience' },
          subFields: [{ key: 's1:r2:f1', label: 'Start Date *', type: 'datepicker', required: true, parts: [{ part: 'month' }, { part: 'year' }] }]
        }
      ]
    }];
    const testCandidate = {
      ...candidate,
      education: [{ entryKey: 'edu-1', school: 'College', degree: 'Diploma', major: 'IT', startDate: null, endDate: '2020' }],
      workExperience: [{ entryKey: 'exp-1', employer: 'Acme', title: 'Dev', startDate: null, endDate: '2023-01' }]
    };
    const out = mapDeterministicFacts({ schemaVersion: 2, sections }, testCandidate, location);
    expect(out.unresolvedQuestions.map(q => ({ key: q.key, entryKey: q.entryKey }))).toEqual([
      { key: 's1:r1:f1', entryKey: 'edu-1' },
      { key: 's1:r2:f1', entryKey: 'exp-1' }
    ]);
  });

  it('skips optional sub-fields inside Experience and Education cards while resolving required ones', () => {
    const sections = [{
      key: 's1',
      sectionTitle: 'Background',
      fields: [],
      conditionalBranches: [],
      repeatableGroups: [
        {
          key: 's1:r1',
          triggerButtonText: 'Add Experience',
          context: { heading: 'Experience' },
          subFields: [
            { key: 's1:r1:f1', label: 'Employer Name *', type: 'text', required: true },
            { key: 's1:r1:f2', label: 'Responsibilities', type: 'textarea', required: false },
          ]
        },
        {
          key: 's1:r2',
          triggerButtonText: 'Add Education',
          context: { heading: 'Education' },
          subFields: [
            { key: 's1:r2:f1', label: 'School *', type: 'text', required: true },
            { key: 's1:r2:f2', label: 'GPA', type: 'text', required: false },
          ]
        }
      ]
    }];

    const out = mapDeterministicFacts({ schemaVersion: 2, sections }, candidate, location);
    expect(out.resolvedAnswers.some(a => a.questionKey === 's1:r1:f1')).toBe(true);
    expect(out.resolvedAnswers.some(a => a.questionKey === 's1:r1:f2')).toBe(false);
    expect(out.resolvedAnswers.some(a => a.questionKey === 's1:r2:f1')).toBe(true);
    expect(out.resolvedAnswers.some(a => a.questionKey === 's1:r2:f2')).toBe(false);
  });
});

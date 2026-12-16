import { describe, it, expect } from 'vitest';
import { hasSsnRequirement, mapDeterministicFacts, reconcileChoice } from '../../src/resolution/deterministic-mapper.mjs';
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

  it('gates non-exception repeatables on parentRequired and surfaces required empty groups for review', () => {
    const candidateWithCerts = aggregateCandidate({
      resumeParsed: {
        ...mockSyntheticCandidateData.resumeParsed,
        certifications: ['AWS Solutions Architect'],
        skills: ['TypeScript'],
      },
      clientOnboarding: { ...mockSyntheticCandidateData.clientProfile, ...mockSyntheticCandidateData.clientAdditionalInfo },
    });

    const scanMap = {
      schemaVersion: 2,
      sections: [{
        key: 's1',
        fields: [],
        conditionalBranches: [],
        repeatableGroups: [
          {
            key: 's1:r1', entityName: 'License', triggerButtonText: 'Add License', parentRequired: false,
            subFields: [{ key: 's1:r1:f1', label: 'License or Certificate', type: 'select', required: true, options: ['AWS Solutions Architect', 'Other'] }],
          },
          {
            key: 's1:r2', entityName: 'License', triggerButtonText: 'Add License', parentRequired: true,
            subFields: [
              { key: 's1:r2:f1', label: 'License or Certificate', type: 'select', required: true, options: ['AWS Solutions Architect', 'PMP'] },
              { key: 's1:r2:f2', label: 'License Number', type: 'text', required: false },
            ],
          },
          {
            key: 's1:r3', entityName: 'Language', triggerButtonText: 'Add Language', parentRequired: true,
            subFields: [{ key: 's1:r3:f1', label: 'Language', type: 'select', required: true, options: ['English', 'Spanish'] }],
          },
        ],
      }],
    };

    const out = mapDeterministicFacts(scanMap, candidateWithCerts, location);
    // Optional parent (s1:r1) produces neither answers nor unresolved questions
    expect(out.resolvedAnswers.some(a => a.questionKey === 's1:r1:f1')).toBe(false);
    expect(out.unresolvedQuestions.some(q => q.key === 's1:r1:f1')).toBe(false);
    // Required parent with matching certification resolves required subfield and skips optional subfield
    expect(out.resolvedAnswers.find(a => a.questionKey === 's1:r2:f1')).toMatchObject({ entryKey: 'lic-1', value: 'AWS Solutions Architect' });
    expect(out.resolvedAnswers.some(a => a.questionKey === 's1:r2:f2')).toBe(false);
    // Required Language parent with no explicit language facts surfaces for review
    expect(out.unresolvedQuestions.some(q => q.key === 's1:r3:f1' && q.entryKey === 'language-1')).toBe(true);
  });

  it('omits County * from unresolvedQuestions only when Postal Code or City+State resolved', () => {
    const candidateNoCounty = aggregateCandidate({
      resumeParsed: mockSyntheticCandidateData.resumeParsed,
      clientOnboarding: {
        ...mockSyntheticCandidateData.clientProfile,
        ...mockSyntheticCandidateData.clientAdditionalInfo,
        county: null,
        full_address: '123 Main St, Falls Church, VA, 22042',
      },
    });
    const scanWithZip = {
      schemaVersion: 2,
      sections: [{
        key: 's1',
        fields: [
          { key: 's1:f1', label: 'Postal Code *', type: 'select', required: true },
          { key: 's1:f2', label: 'County *', type: 'select', required: true },
        ],
        conditionalBranches: [],
        repeatableGroups: [],
      }],
    };
    const withZip = mapDeterministicFacts(scanWithZip, candidateNoCounty, { postalCode: '22042', city: null, state: null, country: 'United States' });
    expect(withZip.unresolvedQuestions.some(q => q.key === 's1:f2')).toBe(false);

    const scanCountyOnly = {
      schemaVersion: 2,
      sections: [{
        key: 's1',
        fields: [{ key: 's1:f2', label: 'County *', type: 'select', required: true }],
        conditionalBranches: [],
        repeatableGroups: [],
      }],
    };
    const withoutZip = mapDeterministicFacts(scanCountyOnly, candidateNoCounty, { postalCode: null, city: null, state: null, country: 'United States' });
    expect(withoutZip.unresolvedQuestions.some(q => q.key === 's1:f2')).toBe(true);
  });

  it('resolves Total Experience, initials, e-signature, generic consent, drug/background, and military spouse rules', () => {
    const candidateRules = aggregateCandidate({
      resumeParsed: {
        ...mockSyntheticCandidateData.resumeParsed,
        work_experience: [{ employer: 'A', job_title: 'Dev', start_date: '2020-01', end_date: '2023-01' }],
      },
      clientOnboarding: {
        ...mockSyntheticCandidateData.clientProfile,
        ...mockSyntheticCandidateData.clientAdditionalInfo,
        first_name: 'Alex',
        last_name: 'Morgan',
        experience: null,
        willing_drug_screen: null,
        willing_background_check: false,
      },
    });
    const scanRules = {
      schemaVersion: 2,
      sections: [{
        key: 's1',
        fields: [
          { key: 's1:f1', label: 'Total Experience In Years', type: 'input', required: true },
          { key: 's1:f2', label: 'I attest that the initials used in the box above is the electronic representation of my signature.', type: 'textarea', required: true },
          { key: 's1:f3', label: 'I hereby certify that the above information is true and complete to the best of my knowledge.', type: 'textarea', required: true },
          { key: 's1:f4', label: 'I have reviewed my answers to the previous questions, and attest that they are accurate to the best of my knowledge.', type: 'radio_pills', required: true, options: ['I agree and understand...', 'I disagree...'] },
          { key: 's1:f5', label: 'As a condition of employment, are you willing to submit to a drug test?', type: 'radio_pills', required: true, options: ['Yes', 'No'] },
          { key: 's1:f6', label: 'Are you willing to undergo a background investigation?', type: 'radio_pills', required: true, options: ['Yes', 'No'] },
          { key: 's1:f7', label: 'Military Spouse/Domestic Partner', type: 'select', required: true, options: ['I do not wish to answer', 'No, my spouse or domestic partner is not an Armed Forces service member'] },
          { key: 's1:f8', label: 'Please provide the last 4 digits of your social security number.', type: 'textarea', required: true },
        ],
        conditionalBranches: [],
        repeatableGroups: [],
      }],
    };
    const out = mapDeterministicFacts(scanRules, candidateRules, location);
    expect(out.resolvedAnswers.find(a => a.questionKey === 's1:f1')?.value).toBe('3');
    expect(out.resolvedAnswers.find(a => a.questionKey === 's1:f2')?.value).toBe('AM');
    expect(out.resolvedAnswers.find(a => a.questionKey === 's1:f3')?.value).toBe('Alex Morgan');
    expect(out.resolvedAnswers.find(a => a.questionKey === 's1:f4')?.value).toBe('I agree and understand...');
    expect(out.resolvedAnswers.find(a => a.questionKey === 's1:f5')?.value).toBe('Yes');
    // Onboarding willing_background_check=false overrides generic default
    expect(out.resolvedAnswers.find(a => a.questionKey === 's1:f6')?.value).toBe('No');
    expect(out.resolvedAnswers.find(a => a.questionKey === 's1:f7')?.value).toBe('No, my spouse or domestic partner is not an Armed Forces service member');
    // SSN digits must stay unresolved
    expect(out.unresolvedQuestions.map(q => q.key)).toEqual(['s1:f8']);
  });

  it('resolves USF SSN-mentioning consent radio, referrals to No, How did you hear without referrals, current End Date skip, and detects SSN jobs', () => {
    const candidateExtra = aggregateCandidate({
      resumeParsed: {
        ...mockSyntheticCandidateData.resumeParsed,
        work_experience: [
          { employer: 'NetCorp', job_title: 'Engineer', start_date: '2022-01', end_date: 'Present', is_current: true },
        ],
      },
      clientOnboarding: {
        ...mockSyntheticCandidateData.clientProfile,
        ...mockSyntheticCandidateData.clientAdditionalInfo,
        referred_by_agency: false,
      },
    });

    const scanExtra = {
      schemaVersion: 2,
      sections: [{
        key: 's1',
        fields: [
          {
            key: 's1:f1',
            label: 'I understand that Florida has a very broad public records law... I consent to the use of my social security number for internal University business. I certify that the statements I made are true and complete.',
            type: 'radio_pills',
            required: true,
            options: ['I agree to the above stated Terms and Conditions', 'I do NOT agree to the Terms and Conditions stated above'],
          },
          { key: 's1:f2', label: 'Were you referred by someone at Coherent?', type: 'radio_pills', required: true, options: ['Yes', 'No'] },
          { key: 's1:f3', label: 'How did you hear about Coherent?', type: 'radio_pills', required: true, options: ['Referral', 'Website', 'LinkedIn/Indeed', 'Social Media'] },
          { key: 's1:f4', label: 'How did you hear about DENSO?', type: 'select', required: true, options: ['No results were found.'] },
        ],
        conditionalBranches: [],
        repeatableGroups: [
          {
            key: 's1:r1',
            entityName: 'Experience',
            triggerButtonText: 'Add Experience',
            subFields: [
              { key: 's1:r1:f1', label: 'Employer Name *', type: 'text', required: true },
              { key: 's1:r1:f2', label: 'End Date', type: 'datepicker', required: true },
            ],
          },
        ],
      }],
    };

    expect(hasSsnRequirement(scanExtra)).toBe(false);
    const out = mapDeterministicFacts(scanExtra, candidateExtra, location);
    expect(out.resolvedAnswers.find(a => a.questionKey === 's1:f1')?.value).toBe('I agree to the above stated Terms and Conditions');
    expect(out.resolvedAnswers.find(a => a.questionKey === 's1:f2')?.value).toBe('No');
    expect(out.resolvedAnswers.find(a => a.questionKey === 's1:f3')?.value).toBe('LinkedIn/Indeed');
    expect(out.unresolvedQuestions.map(q => q.key)).toEqual(['s1:f4']);

    const scanWithSsn = {
      schemaVersion: 2,
      sections: [{
        key: 's1',
        fields: [{ key: 's1:f9', label: 'Please provide the last 4 digits of your social security number.', type: 'textarea', required: true }],
        conditionalBranches: [],
        repeatableGroups: [],
      }],
    };
    expect(hasSsnRequirement(scanWithSsn)).toBe(true);
  });

  it('skips unknown/null parent non-exception repeatables, handles multiple entries and choice mismatches, and preserves Experience/Education/Links exceptions', () => {
    const candidateMulti = aggregateCandidate({
      resumeParsed: {
        ...mockSyntheticCandidateData.resumeParsed,
        certifications: ['AWS Solutions Architect', 'CompTIA Security+'],
        skills: [
          { name: 'TypeScript', years: '4' },
          { name: 'PostgreSQL', years: '5' },
        ],
      },
      clientOnboarding: {
        ...mockSyntheticCandidateData.clientProfile,
        ...mockSyntheticCandidateData.clientAdditionalInfo,
        linkedin_url: 'https://linkedin.com/in/example-candidate',
      },
    });

    const scanMap = {
      schemaVersion: 2,
      sections: [{
        key: 's1',
        fields: [],
        conditionalBranches: [],
        repeatableGroups: [
          {
            key: 's1:r1', entityName: 'Skill', triggerButtonText: 'Add Skill', parentRequired: null,
            subFields: [{ key: 's1:r1:f1', label: 'Skill Name *', type: 'text', required: true }],
          },
          {
            key: 's1:r2', entityName: 'Skill', triggerButtonText: 'Add Skill',
            subFields: [{ key: 's1:r2:f1', label: 'Skill Name *', type: 'text', required: true }],
          },
          {
            key: 's1:r3', entityName: 'Skill', triggerButtonText: 'Add Skill', parentRequired: true,
            subFields: [
              { key: 's1:r3:f1', label: 'Skill Name *', type: 'text', required: true },
              { key: 's1:r3:f2', label: 'Years of Experience *', type: 'text', required: true },
            ],
          },
          {
            key: 's1:r4', entityName: 'License', triggerButtonText: 'Add License', parentRequired: true,
            subFields: [
              { key: 's1:r4:f1', label: 'License or Certificate *', type: 'select', required: true, options: ['AWS Solutions Architect', 'PMP'] },
            ],
          },
          {
            key: 's1:r5', entityName: 'Experience', triggerButtonText: 'Add Experience', parentRequired: false,
            subFields: [{ key: 's1:r5:f1', label: 'Employer *', type: 'text', required: true }],
          },
          {
            key: 's1:r6', entityName: 'Education', triggerButtonText: 'Add Education', parentRequired: null,
            subFields: [{ key: 's1:r6:f1', label: 'School *', type: 'text', required: true }],
          },
          {
            key: 's1:r7', entityName: 'Links', triggerButtonText: 'Add Link', containerType: 'inline-links', parentRequired: null,
            subFields: [{ key: 's1:r7:f1', label: 'Link URL', type: 'url', required: false }],
          },
        ],
      }],
    };

    const out = mapDeterministicFacts(scanMap, candidateMulti, location);
    // Unknown (null) and missing (undefined) parentRequired non-exception groups do not enter resolution
    expect(out.resolvedAnswers.some(a => a.questionKey === 's1:r1:f1' || a.questionKey === 's1:r2:f1')).toBe(false);
    expect(out.unresolvedQuestions.some(q => q.key === 's1:r1:f1' || q.key === 's1:r2:f1')).toBe(false);
    // Required Skill parent creates distinct entries for each explicit skill
    expect(out.resolvedAnswers.filter(a => a.questionKey === 's1:r3:f1')).toEqual([
      expect.objectContaining({ entryKey: 'skill-1', entryContext: 'TypeScript', value: 'TypeScript' }),
      expect.objectContaining({ entryKey: 'skill-2', entryContext: 'PostgreSQL', value: 'PostgreSQL' }),
    ]);
    expect(out.resolvedAnswers.filter(a => a.questionKey === 's1:r3:f2')).toEqual([
      expect.objectContaining({ entryKey: 'skill-1', value: '4' }),
      expect.objectContaining({ entryKey: 'skill-2', value: '5' }),
    ]);
    // Required License parent resolves matching choice (lic-1) and surfaces choice mismatch (lic-2) for review
    expect(out.resolvedAnswers.filter(a => a.questionKey === 's1:r4:f1')).toEqual([
      expect.objectContaining({ entryKey: 'lic-1', entryContext: 'AWS Solutions Architect', value: 'AWS Solutions Architect' }),
    ]);
    expect(out.unresolvedQuestions).toContainEqual(
      expect.objectContaining({ key: 's1:r4:f1', entryKey: 'lic-2', entryContext: 'CompTIA Security+' }),
    );
    // Experience, Education, and Links exceptions still populate when parentRequired is false or null
    expect(out.resolvedAnswers.some(a => a.questionKey === 's1:r5:f1')).toBe(true);
    expect(out.resolvedAnswers.some(a => a.questionKey === 's1:r6:f1')).toBe(true);
    expect(out.resolvedAnswers.some(a => a.questionKey === 's1:r7:f1')).toBe(true);
  });
});

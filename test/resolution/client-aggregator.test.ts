import { describe, it, expect } from 'vitest';
import { aggregateCandidate } from '../../src/resolution/client-aggregator.mjs';
import { mockSyntheticCandidateData } from './fixtures/mock-candidate.mjs';

describe('Candidate Aggregator', () => {
  it('loads identity and contact directly from resume_parsed', () => {
    const candidate = aggregateCandidate(mockSyntheticCandidateData);
    expect(candidate.identity.firstName).toBe('Alex');
    expect(candidate.identity.lastName).toBe('Morgan');
    expect(candidate.identity.fullName).toBe('Alex Morgan');
    expect(candidate.identity.email).toBe('alex.morgan@testpersonal.com');
    expect(candidate.identity.phone.number).toBe('5550192834');
    expect(candidate.identity.phone.country).toBe('+1');
  });

  it('uses company_email from additional_info for application mailbox identity', () => {
    const candidate = aggregateCandidate(mockSyntheticCandidateData);
    expect(candidate.applicationMailbox.email).toBe('alex.morgan.app@companyzohomail.com');
  });

  it('STRICTLY EXCLUDES location from resume_parsed and uses client_profiles', () => {
    const candidate = aggregateCandidate(mockSyntheticCandidateData);
    // Resume has San Jose, CA (stale/target)
    // Profile has Falls Church, VA (authoritative legal residence)
    expect(candidate.residentialAddress.city).toBe('Falls Church');
    expect(candidate.residentialAddress.state).toBe('VA');
    expect(candidate.residentialAddress.postalCode).toBe('22046');
    expect(candidate.residentialAddress.addressLine1).toBe('123 Main St');
    expect(candidate.residentialAddress.addressLine2).toBe('Apt 4B');

    // Confirm San Jose is NOT in residential address
    expect(candidate.residentialAddress.city).not.toBe('San Jose');
    expect(candidate.residentialAddress.state).not.toBe('CA');
  });

  it('loads all work experience and education cards from resume_parsed with entryKey', () => {
    const candidate = aggregateCandidate(mockSyntheticCandidateData);
    expect(candidate.workExperience.length).toBe(2);
    expect(candidate.workExperience[0].entryKey).toBe('exp-1');
    expect(candidate.workExperience[0].employer).toBe('Acme Corp');
    expect(candidate.workExperience[1].entryKey).toBe('exp-2');
    expect(candidate.workExperience[1].employer).toBe('Beta Systems');

    expect(candidate.education.length).toBe(1);
    expect(candidate.education[0].entryKey).toBe('edu-1');
    expect(candidate.education[0].school).toBe('Virginia Tech');
  });

  it('loads work authorization, disclosures, and demographics from profile', () => {
    const candidate = aggregateCandidate(mockSyntheticCandidateData);
    expect(candidate.workAuth.eligibleToWorkInUS).toBe(true);
    expect(candidate.workAuth.requireFutureSponsorship).toBe(false);
    expect(candidate.demographics.gender).toBe('Male');
    expect(candidate.demographics.raceEthnicity).toBe('Asian');
    expect(candidate.demographics.veteranStatus).toBe('I am not a protected veteran');
    expect(candidate.demographics.disabilityStatus).toBe('No, I do not have a disability');
  });

  it('aggregates 69 onboarding columns from clientOnboarding while excluding sensitive PII', () => {
    const candidate = aggregateCandidate({
      resumeParsed: mockSyntheticCandidateData.resumeParsed,
      clientOnboarding: {
        ...mockSyntheticCandidateData.clientProfile,
        ...mockSyntheticCandidateData.clientAdditionalInfo,
        middle_name: 'J',
        county: 'Fairfax',
        salary_range: '$120,000 - $140,000',
        salary_period: 'Annual',
        notice_period: '2 weeks',
        desired_start_date: 'Immediately',
        willing_to_travel: true,
        worked_for_company_before: false,
        has_relatives_in_company: false,
        referred_by_agency: false,
        financial_licenses: 'Series 7',
        linkedin_url: 'https://linkedin.com/in/alex-morgan',
        github_url: 'https://github.com/alex-morgan',
        portfolio_url: 'https://alexmorgan.dev',
        experience: '6 years',
        employment_status: 'Employed',
        pronouns: 'He/Him',
        sexual_orientation: 'Prefer not to say',
        date_of_birth: '1990-01-01',
        religion: 'Private'
      }
    });

    expect(candidate.identity.middleName).toBe('J');
    expect(candidate.residentialAddress.county).toBe('Fairfax');
    expect(candidate.compensation).toEqual({ salaryRange: '$120,000 - $140,000', salaryPeriod: 'Annual' });
    expect(candidate.availability).toEqual({ desiredStartDate: 'Immediately', noticePeriod: '2 weeks' });
    expect(candidate.workAuth.willingToTravel).toBe(true);
    expect(candidate.companyHistory).toEqual({ workedForCompanyBefore: false, referredByAgency: false });
    expect(candidate.relatives).toEqual({ hasRelativesInCompany: false, relativesDetails: null });
    expect(candidate.licenses.financialLicenses).toBe('Series 7');
    expect(candidate.links).toEqual({
      linkedinUrl: 'https://linkedin.com/in/alex-morgan',
      githubUrl: 'https://github.com/alex-morgan',
      portfolioUrl: 'https://alexmorgan.dev'
    });
    expect(candidate.demographics.pronouns).toBe('He/Him');
    expect(candidate.experienceYears).toBe('6 years');
    expect(candidate.employmentContext.employmentStatus).toBe('Employed');
    expect((candidate as Record<string, unknown>).dateOfBirth).toBeUndefined();
    expect((candidate as Record<string, unknown>).religion).toBeUndefined();
  });

  it('prefers first_name, middle_name, last_name from clientOnboarding and composes fullName', () => {
    const withOnboardingNames = aggregateCandidate({
      resumeParsed: mockSyntheticCandidateData.resumeParsed,
      clientOnboarding: {
        ...mockSyntheticCandidateData.clientProfile,
        ...mockSyntheticCandidateData.clientAdditionalInfo,
        first_name: ' Jordan ',
        middle_name: 'Lee',
        last_name: 'Taylor'
      }
    });
    expect(withOnboardingNames.identity.firstName).toBe('Jordan');
    expect(withOnboardingNames.identity.middleName).toBe('Lee');
    expect(withOnboardingNames.identity.lastName).toBe('Taylor');
    expect(withOnboardingNames.identity.fullName).toBe('Jordan Lee Taylor');

    const withoutMiddle = aggregateCandidate({
      resumeParsed: mockSyntheticCandidateData.resumeParsed,
      clientOnboarding: {
        ...mockSyntheticCandidateData.clientProfile,
        ...mockSyntheticCandidateData.clientAdditionalInfo,
        first_name: 'Jordan',
        middle_name: null,
        last_name: 'Taylor'
      }
    });
    expect(withoutMiddle.identity.fullName).toBe('Jordan Taylor');

    const fallbackToResume = aggregateCandidate({
      resumeParsed: mockSyntheticCandidateData.resumeParsed,
      clientOnboarding: {
        ...mockSyntheticCandidateData.clientProfile,
        ...mockSyntheticCandidateData.clientAdditionalInfo,
        first_name: '',
        middle_name: '',
        last_name: ''
      }
    });
    expect(fallbackToResume.identity.firstName).toBe('Alex');
    expect(fallbackToResume.identity.lastName).toBe('Morgan');
    expect(fallbackToResume.identity.fullName).toBe('Alex Morgan');
  });

  it('extracts 5- or 6-digit postal code from the end of full_address even when a leading house number has 5 digits', () => {
    const withSixDigitTail = aggregateCandidate({
      resumeParsed: mockSyntheticCandidateData.resumeParsed,
      clientOnboarding: {
        ...mockSyntheticCandidateData.clientProfile,
        ...mockSyntheticCandidateData.clientAdditionalInfo,
        full_address: '12345, Oak Ridge Lane, Hyderabad, Telangana, 500081, India',
        zip_or_country: ''
      }
    });
    expect(withSixDigitTail.residentialAddress.postalCode).toBe('500081');
    expect(withSixDigitTail.residentialAddress.state).toBe('Telangana');
    expect(withSixDigitTail.residentialAddress.city).toBe('Hyderabad');
    expect(withSixDigitTail.residentialAddress.addressLine1).toBe('12345, Oak Ridge Lane');

    const withFiveDigitTail = aggregateCandidate({
      resumeParsed: mockSyntheticCandidateData.resumeParsed,
      clientOnboarding: {
        ...mockSyntheticCandidateData.clientProfile,
        ...mockSyntheticCandidateData.clientAdditionalInfo,
        full_address: '15295, Salano Creek Drive, Frisco, Texas, 75035, United States',
        zip_or_country: ''
      }
    });
    expect(withFiveDigitTail.residentialAddress.postalCode).toBe('75035');
    expect(withFiveDigitTail.residentialAddress.state).toBe('Texas');
    expect(withFiveDigitTail.residentialAddress.city).toBe('Frisco');
  });

  it('computes initials and non-overlapping computedExperienceYears from workExperience', () => {
    const candidate = aggregateCandidate({
      resumeParsed: {
        ...mockSyntheticCandidateData.resumeParsed,
        work_experience: [
          { employer: 'A', job_title: 'Dev', start_date: '2020-01', end_date: '2022-01' },
          { employer: 'B', job_title: 'Sr Dev', start_date: '2021-07', end_date: '2024-01' },
        ]
      },
      clientOnboarding: {
        ...mockSyntheticCandidateData.clientProfile,
        ...mockSyntheticCandidateData.clientAdditionalInfo,
        first_name: 'Alex',
        last_name: 'Morgan',
        experience: null,
      }
    });
    expect(candidate.identity.initials).toBe('AM');
    expect(candidate.experienceYears).toBeNull();
    expect(candidate.computedExperienceYears).toBe('4');
  });

  it('redacts emails, phone numbers, and leading contact header into resumeExcerpt', () => {
    const candidate = aggregateCandidate({
      resumeParsed: {
        ...mockSyntheticCandidateData.resumeParsed,
        raw_resume_text: [
          'Alex Morgan',
          'alex.morgan@example.com | (555) 123-4567',
          'Falls Church, VA',
          'SUMMARY: Network engineer with C++ and Python coursework.',
          'Contact backup: backup@example.org or 703-555-9999'
        ].join('\n'),
      },
      clientOnboarding: { ...mockSyntheticCandidateData.clientProfile, ...mockSyntheticCandidateData.clientAdditionalInfo },
    });
    expect(candidate.resumeExcerpt).toContain('Network engineer with C++ and Python coursework.');
    expect(candidate.resumeExcerpt).not.toContain('alex.morgan@example.com');
    expect(candidate.resumeExcerpt).not.toContain('555-9999');
    expect(candidate.resumeExcerpt).toContain('[REDACTED_EMAIL]');
    expect(candidate.resumeExcerpt).toContain('[REDACTED_PHONE]');
  });
});

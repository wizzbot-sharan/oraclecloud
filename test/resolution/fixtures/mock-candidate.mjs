// Status: DRAFT
/**
 * Sanitized, realistic synthetic candidate fixture for resolution engine tests.
 * Zero real client PII.
 */
export const mockSyntheticCandidateData = {
  resumeParsed: {
    applywizz_id: 'AWL-TEST-001',
    first_name: 'Alex',
    last_name: 'Morgan',
    full_name: 'Alex Morgan',
    email: 'alex.morgan@testpersonal.com',
    phone: '+1-555-019-2834',
    // Stale/Target location on resume that MUST be ignored
    city: 'San Jose',
    state: 'CA',
    country: 'USA',
    current_title: 'Senior Software Engineer',
    years_of_experience: 6,
    highest_education_level: "Master's Degree",
    skills: ['JavaScript', 'TypeScript', 'Node.js', 'React', 'PostgreSQL'],
    work_experience: [
      {
        employer: 'Acme Corp',
        job_title: 'Senior Software Engineer',
        start_date: '2021-03-01',
        end_date: null,
        is_current: true,
        city: 'Richmond',
        state: 'VA',
        description: 'Led development of distributed workflow automation platform.'
      },
      {
        employer: 'Beta Systems',
        job_title: 'Software Developer',
        start_date: '2018-06-01',
        end_date: '2021-02-28',
        is_current: false,
        city: 'Fairfax',
        state: 'VA',
        description: 'Built customer-facing web services with REST APIs.'
      }
    ],
    education: [
      {
        school: 'Virginia Tech',
        degree: "Master's Degree",
        major: 'Computer Science',
        start_date: '2016-08-01',
        end_date: '2018-05-15',
        gpa: '3.8'
      }
    ],
    certifications: [
      { name: 'AWS Certified Solutions Architect', year: '2022' }
    ],
    raw_resume_text: 'Alex Morgan. Senior Software Engineer with 6 years experience...'
  },

  clientProfile: {
    id: '11111111-2222-3333-4444-555555555555',
    applywizz_id: 'AWL-TEST-001',
    // Current legal residence (authoritative)
    full_address: '123 Main St, Apt 4B',
    state_of_residence: 'Falls Church, VA',
    zip_or_country: '22046',
    eligible_to_work_in_us: true,
    require_future_sponsorship: false,
    authorized_without_visa: true,
    is_over_18: true,
    willing_to_relocate: true,
    can_work_3_days_in_office: true,
    willing_background_check: true,
    willing_drug_screen: true,
    convicted_of_felony: false,
    felony_explanation: null,
    pending_investigation: false,
    gender: 'Male',
    is_hispanic_latino: 'No',
    race_ethnicity: 'Asian',
    veteran_status: 'I am not a protected veteran',
    disability_status: 'No, I do not have a disability',
    resume_url: 'https://applywizz-prod-v2.s3.us-east-2.amazonaws.com/test-resumes/AWL-TEST-001.pdf',
    university_name: 'Virginia Tech',
    highest_education: "Master's Degree"
  },

  clientAdditionalInfo: {
    id: '66666666-7777-8888-9999-000000000000',
    applywizz_id: 'AWL-TEST-001',
    full_name: 'Alex Morgan',
    personal_email: 'alex.morgan@testpersonal.com',
    company_email: 'alex.morgan.app@companyzohomail.com', // Application login identity
    callable_phone: '+15550192834',
    whatsapp_number: '+15550192834',
    visa_type: 'US Citizen',
    sponsorship: false,
    salary_range: 'USD Yearly: 130k-160k'
  }
};

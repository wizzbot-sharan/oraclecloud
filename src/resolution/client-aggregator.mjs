// Status: DRAFT

/**
 * @param {unknown} val
 * @returns {string|null}
 */
function cleanText(val) {
  if (val === null || val === undefined) return null;
  const trimmed = String(val).trim();
  return trimmed || null;
}

const MONTH_INDEX = /** @type {Record<string, number>} */ ({
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2,
  apr: 3, april: 3, may: 4, jun: 5, june: 5, jul: 6, july: 6,
  aug: 7, august: 7, sep: 8, sept: 8, september: 8, oct: 9, october: 9,
  nov: 10, november: 10, dec: 11, december: 11,
});

/**
 * Parses a resume date string into a total month index (year * 12 + month).
 * @param {unknown} raw
 * @param {boolean} isCurrent
 * @param {Date} nowDate
 * @returns {number | null}
 */
function parseYearMonth(raw, isCurrent, nowDate) {
  if (isCurrent) return nowDate.getUTCFullYear() * 12 + nowDate.getUTCMonth();
  const text = String(raw || '').trim();
  if (!text) return null;
  if (/^(present|current|now|till date|to date)$/i.test(text)) {
    return nowDate.getUTCFullYear() * 12 + nowDate.getUTCMonth();
  }
  let m = text.match(/^(\d{4})[-/](\d{1,2})(?:[-/]\d{1,2})?$/);
  if (m) return Number(m[1]) * 12 + Math.min(11, Math.max(0, Number(m[2]) - 1));
  m = text.match(/^(\d{1,2})[-/](\d{4})$/);
  if (m) return Number(m[2]) * 12 + Math.min(11, Math.max(0, Number(m[1]) - 1));
  m = text.match(/^([a-zA-Z]+)\s+(\d{4})$/);
  if (m && m[1] && MONTH_INDEX[m[1].toLowerCase()] !== undefined) {
    return Number(m[2]) * 12 + (MONTH_INDEX[m[1].toLowerCase()] ?? 0);
  }
  m = text.match(/^(\d{4})$/);
  if (m) return Number(m[1]) * 12;
  return null;
}

/**
 * Computes non-overlapping total years of work experience from resume entries.
 * @param {Array<{startDate?: string|null, endDate?: string|null, isCurrent?: boolean}>} workExperience
 * @param {Date} [nowDate]
 * @returns {string | null}
 */
export function computeExperienceYears(workExperience, nowDate = new Date()) {
  /** @type {Array<[number, number]>} */
  const intervals = [];
  for (const item of workExperience || []) {
    const start = parseYearMonth(item.startDate, false, nowDate);
    if (start === null) continue;
    const end = parseYearMonth(item.endDate, Boolean(item.isCurrent), nowDate);
    if (end === null || end < start) continue;
    intervals.push([start, Math.max(start + 1, end)]);
  }
  if (!intervals.length) return null;
  intervals.sort((a, b) => a[0] - b[0]);
  /** @type {Array<[number, number]>} */
  const merged = [];
  for (const [s, e] of intervals) {
    const last = merged[merged.length - 1];
    if (!last || s > last[1]) merged.push([s, e]);
    else last[1] = Math.max(last[1], e);
  }
  const totalMonths = merged.reduce((sum, [s, e]) => sum + (e - s), 0);
  return String(Math.round(totalMonths / 12));
}

/**
 * Produces a PII-redacted excerpt of raw_resume_text (strips emails, phones, and leading address/contact header).
 * @param {unknown} rawText
 * @returns {string | null}
 */
export function redactResumeText(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return null;
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const startIdx = lines.slice(0, 4).some(l => /@|\d{3}[-.\s]?\d{3}[-.\s]?\d{4}|linkedin\.com/i.test(l)) ? 3 : 0;
  const scrubbed = lines
    .slice(startIdx)
    .join('\n')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[REDACTED_EMAIL]')
    .replace(/(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}/g, '[REDACTED_PHONE]');
  return scrubbed.slice(0, 6000) || null;
}

/**
 * Aggregates candidate records into a normalized model following exact source rules:
 * - Identity (name) prefers client_onboarding_details (first_name, middle_name, last_name) with resume_parsed fallback; email/phone from resume_parsed.
 * - Work Experience & Education repeatables from resume_parsed ONLY.
 * - Skills & Certifications from resume_parsed ONLY.
 * - LOCATION IS STRICTLY EXCLUDED FROM resume_parsed.
 * - Current Residential Address, Work Auth, Legal, Demographics, Compensation, Availability,
 *   Links, Licenses, and safe Employment Context from client_onboarding_details (or legacy profile/additional).
 *
 * @param {{
 *   resumeParsed: any,
 *   clientOnboarding?: any,
 *   clientProfile?: any,
 *   clientAdditionalInfo?: any
 * }} input
 */
export function aggregateCandidate({ resumeParsed, clientOnboarding, clientProfile, clientAdditionalInfo }) {
  if (!resumeParsed || typeof resumeParsed !== 'object') {
    throw new Error('missing_resume_parsed');
  }
  const profile = clientOnboarding || clientProfile;
  if (!profile || typeof profile !== 'object') {
    throw new Error('missing_client_profile');
  }
  const additional = clientOnboarding || clientAdditionalInfo || {};

  // 1. Identity & Contact: Names prefer onboarding profile (with resume_parsed fallback); email/phone from resume_parsed
  const firstName = cleanText(profile.first_name) || cleanText(resumeParsed.first_name) || '';
  const middleName = cleanText(profile.middle_name) || '';
  const lastName = cleanText(profile.last_name) || cleanText(resumeParsed.last_name) || '';
  const fullName = [firstName, middleName, lastName].filter(Boolean).join(' ') || cleanText(resumeParsed.full_name) || '';
  const personalEmail = (resumeParsed.email || '').trim().toLowerCase();
  const rawPhone = (resumeParsed.phone || additional.callable_phone || '').trim();

  // Parse phone digits and dial code
  const digitsOnly = rawPhone.replace(/\D/g, '');
  let phoneCountry = '+1';
  let phoneNumber = digitsOnly;
  if (digitsOnly.length === 11 && digitsOnly.startsWith('1')) {
    phoneCountry = '+1';
    phoneNumber = digitsOnly.slice(1);
  } else if (digitsOnly.length > 10) {
    phoneCountry = `+${digitsOnly.slice(0, digitsOnly.length - 10)}`;
    phoneNumber = digitsOnly.slice(-10);
  }

  // 2. Application Mailbox (for Oracle login/OTP)
  const applicationEmail = (additional.company_email || personalEmail).trim().toLowerCase();

  // 3. Location: EXPLICITLY EXCLUDE resume_parsed location (city, state, country)
  // Authoritative from client_onboarding_details / client_profiles
  const fullAddress = (profile.full_address || '').trim();
  const stateOfResidence = (profile.state_of_residence || '').trim();
  const zipOrCountry = (profile.zip_or_country || '').trim();

  // Robust reverse-parsing for full_address OpenStreetMap format
  // e.g. "15295 Salano Creek Drive, Stonelake Estates West, Frisco, Texas, 75035, United States"
  // or "702, East 7th Street, Maryville, Polk Township, Nodaway County, Missouri, 64468, United States"
  let addressLine1 = fullAddress;
  let addressLine2 = '';
  let profileCity = '';
  let profileCounty = '';
  let profileState = '';
  let postalCode = '';
  let country = 'United States';

  if (fullAddress.includes(',')) {
    const rawParts = fullAddress.split(',').map((/** @type {string} */ s) => s.trim()).filter(Boolean);
    const parts = [...rawParts];

    // Detect country at tail
    if (parts.length > 0 && /united states|usa/i.test(parts[parts.length - 1] || '')) {
      country = 'United States';
      parts.pop();
    }

    // Detect 5- or 6-digit postal code from the end (avoids matching leading house numbers)
    let zipIdx = -1;
    for (let i = parts.length - 1; i >= 0; i--) {
      if (/^\d{5,6}(?:-\d{4})?$/.test(parts[i] || '')) {
        zipIdx = i;
        break;
      }
    }
    if (zipIdx !== -1) {
      postalCode = parts[zipIdx] || '';
      // Element immediately before zip is usually the state
      if (zipIdx > 0) {
        profileState = parts[zipIdx - 1] || '';
      }
      const beforeState = parts.slice(0, Math.max(0, zipIdx - 1));

      // Check if county is present in parts
      const countyIdx = beforeState.findIndex((/** @type {string} */ p) => /county/i.test(p));
      if (countyIdx !== -1) {
        profileCounty = (beforeState[countyIdx] || '').replace(/county/i, '').trim();
        beforeState.splice(countyIdx, 1);
      }

      // Last item in beforeState is the City
      if (beforeState.length >= 2) {
        profileCity = beforeState[beforeState.length - 1] || '';
        addressLine1 = beforeState.slice(0, beforeState.length - 1).join(', ');
      } else if (beforeState.length === 1) {
        addressLine1 = beforeState[0] || '';
      }
    } else {
      // Fallback if no clean zip found in full_address
      addressLine1 = parts[0] || '';
      if (parts.length > 1) {
        addressLine2 = parts.slice(1).join(', ');
      }
    }
  }

  // Complement or refine state & city from state_of_residence (e.g. "Falls Church, VA" or "Texas")
  if (stateOfResidence) {
    if (stateOfResidence.includes(',')) {
      const parts = stateOfResidence.split(',').map((/** @type {string} */ s) => s.trim());
      if (!profileCity) profileCity = parts[0] || '';
      if (!profileState) profileState = parts[1] || '';
    } else if (!profileState) {
      profileState = stateOfResidence.replace(/\s*\(.*\)/, '').trim();
    }
  }

  // Complement zip from zip_or_country if not yet extracted
  if (!postalCode && zipOrCountry) {
    const zipMatch = zipOrCountry.match(/\b\d{5,6}(?:-\d{4})?\b/);
    if (zipMatch) {
      postalCode = zipMatch[0];
    }
  }

  // Complement county from explicit onboarding column when not parsed from full_address
  if (!profileCounty && profile.county) {
    profileCounty = String(profile.county).replace(/\s+county$/i, '').trim();
  }

  // 4. Repeatables: Experience & Education from resume_parsed
  const rawWork = Array.isArray(resumeParsed.work_experience) ? resumeParsed.work_experience : [];
  const workExperience = rawWork.map((/** @type {any} */ item, /** @type {number} */ idx) => ({
    entryKey: `exp-${idx + 1}`,
    employer: (item.employer || item.company || '').trim(),
    jobTitle: (item.job_title || item.title || '').trim(),
    startDate: item.start_date || null,
    endDate: item.end_date || null,
    isCurrent: Boolean(item.is_current) || /^present$/i.test(String(item.end_date || '').trim()),
    city: (item.city || '').trim(),
    state: (item.state || '').trim(),
    description: (item.description || '').trim()
  }));

  const rawEdu = Array.isArray(resumeParsed.education) ? resumeParsed.education : [];
  const education = rawEdu.map((/** @type {any} */ item, /** @type {number} */ idx) => ({
    entryKey: `edu-${idx + 1}`,
    school: (item.school || item.university || item.institution || '').trim(),
    degree: (item.degree || '').trim(),
    major: (item.major || item.field_of_study || '').trim(),
    startDate: item.start_date || null,
    endDate: item.end_date || null,
    gpa: item.gpa ? String(item.gpa).trim() : null
  }));

  // 5. Work Authorization & Legal facts
  const requireFutureSponsorship = profile.require_future_sponsorship !== null && profile.require_future_sponsorship !== undefined
    ? Boolean(profile.require_future_sponsorship)
    : Boolean(profile.needs_sponsorship);

  const workAuth = {
    eligibleToWorkInUS: Boolean(profile.eligible_to_work_in_us),
    requireFutureSponsorship,
    needsSponsorship: Boolean(profile.needs_sponsorship ?? requireFutureSponsorship),
    isOver18: profile.is_over_18 !== false,
    visaType: additional.visa_type || (profile.authorized_without_visa ? 'Citizen/PR' : null),
    authorizedWithoutVisa: Boolean(profile.authorized_without_visa),
    workAuthDetails: cleanText(profile.work_auth_details),
    canWork3DaysInOffice: profile.can_work_3_days_in_office !== false,
    willingToRelocate: Boolean(profile.willing_to_relocate),
    willingToTravel: profile.willing_to_travel === null || profile.willing_to_travel === undefined ? null : Boolean(profile.willing_to_travel),
    canPerformEssentialFunctions: profile.can_perform_essential_functions === null || profile.can_perform_essential_functions === undefined ? true : Boolean(profile.can_perform_essential_functions),
    canProvideLegalDocs: profile.can_provide_legal_docs === null || profile.can_provide_legal_docs === undefined ? true : Boolean(profile.can_provide_legal_docs)
  };

  const legalDisclosures = {
    willingBackgroundCheck: profile.willing_background_check !== false,
    willingDrugScreen: profile.willing_drug_screen !== false,
    convictedOfFelony: Boolean(profile.convicted_of_felony),
    felonyExplanation: cleanText(profile.felony_explanation),
    pendingInvestigation: Boolean(profile.pending_investigation),
    dischargedForPolicyViolation: Boolean(profile.discharged_for_policy_violation),
    failedOrRefusedDrugTest: Boolean(profile.failed_or_refused_drug_test),
    usesSubstancesAffectingDuties: Boolean(profile.uses_substances_affecting_duties),
    substancesDescription: cleanText(profile.substances_description)
  };

  // 6. Demographics (EEO / VEVRAA)
  const demographics = {
    gender: cleanText(profile.gender),
    pronouns: cleanText(profile.pronouns),
    sexualOrientation: cleanText(profile.sexual_orientation),
    raceEthnicity: cleanText(profile.race_ethnicity),
    isHispanicLatino: cleanText(profile.is_hispanic_latino),
    veteranStatus: cleanText(profile.veteran_status),
    disabilityStatus: cleanText(profile.disability_status)
  };

  // 7. Compensation, Availability, Company History, Relatives, Licenses, Links
  const compensation = {
    salaryRange: cleanText(profile.salary_range),
    salaryPeriod: cleanText(profile.salary_period)
  };

  const availability = {
    desiredStartDate: cleanText(profile.desired_start_date),
    noticePeriod: cleanText(profile.notice_period)
  };

  const companyHistory = {
    workedForCompanyBefore: profile.worked_for_company_before === null || profile.worked_for_company_before === undefined ? false : Boolean(profile.worked_for_company_before),
    referredByAgency: Boolean(profile.referred_by_agency)
  };

  const relatives = {
    hasRelativesInCompany: Boolean(profile.has_relatives_in_company),
    relativesDetails: cleanText(profile.relatives_details)
  };

  const licenses = {
    financialLicenses: cleanText(profile.financial_licenses)
  };

  const links = {
    linkedinUrl: cleanText(profile.linkedin_url),
    githubUrl: cleanText(profile.github_url),
    portfolioUrl: cleanText(profile.portfolio_url)
  };

  const educationSummary = {
    highestEducation: cleanText(profile.highest_education),
    universityName: cleanText(profile.university_name),
    cumulativeGpa: cleanText(profile.cumulative_gpa),
    mainSubject: cleanText(profile.main_subject),
    graduationYear: cleanText(profile.graduation_year),
    educationPercentage: profile.education_percentage !== null && profile.education_percentage !== undefined ? Number(profile.education_percentage) : null
  };

  const employmentContext = {
    role: cleanText(profile.role),
    employmentStatus: cleanText(profile.employment_status),
    workingStatus: profile.working_status === null || profile.working_status === undefined ? null : Boolean(profile.working_status),
    recentJobTitle: cleanText(profile.recent_job_title),
    recentCompanyName: cleanText(profile.recent_company_name),
    employmentStartDate: cleanText(profile.employment_start_date),
    employmentEndDate: cleanText(profile.employment_end_date),
    workPreferences: cleanText(profile.work_preferences),
    jobRolePreferences: Array.isArray(profile.job_role_preferences) ? profile.job_role_preferences : null,
    locationPreferences: Array.isArray(profile.location_preferences) ? profile.location_preferences : null,
    alternateJobRoles: cleanText(profile.alternate_job_roles),
    currentCountryTimezone: cleanText(profile.current_country_timezone)
  };

  const initials = `${firstName[0] || ''}${lastName[0] || ''}`.toUpperCase() || null;

  return {
    applywizzId: resumeParsed.applywizz_id || profile.applywizz_id,
    identity: {
      firstName,
      middleName,
      lastName,
      fullName,
      initials,
      email: personalEmail,
      phone: {
        raw: rawPhone,
        country: phoneCountry,
        number: phoneNumber
      }
    },
    applicationMailbox: {
      email: applicationEmail
    },
    residentialAddress: {
      addressLine1,
      addressLine2,
      city: profileCity,
      county: profileCounty,
      state: profileState,
      provinceTerritory: cleanText(profile.province_territory),
      postalCode,
      country
    },
    workExperience,
    education,
    skills: Array.isArray(resumeParsed.skills) ? resumeParsed.skills : [],
    certifications: Array.isArray(resumeParsed.certifications) ? resumeParsed.certifications : [],
    experienceYears: cleanText(profile.experience),
    computedExperienceYears: computeExperienceYears(workExperience),
    resumeExcerpt: redactResumeText(resumeParsed.raw_resume_text),
    workAuth,
    legalDisclosures,
    demographics,
    compensation,
    availability,
    companyHistory,
    relatives,
    licenses,
    links,
    educationSummary,
    employmentContext,
    documents: {
      resumeUrl: profile.resume_url || null,
      coverLetterPath: profile.cover_letter_path || null
    }
  };
}

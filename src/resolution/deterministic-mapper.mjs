// Status: DRAFT
import { resolveFieldRule } from './field-rules.mjs';

/**
 * Normalizes label for exact/clean keyword detection.
 * @param {string} text
 */
function normalizeLabel(text) {
  return (text || '')
    .toLowerCase()
    .replace(/[*:]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const FILLER_PHRASE_RE = /\b(please|enter|select|provide|specify|indicate|for this role|for this position|to your knowledge|currently|your)\b/g;

/**
 * Canonicalizes a question label for grammar-resilient matching across tiers.
 * Strips filler words and punctuation, normalizes common synonyms, and collapses whitespace.
 * @param {string} text
 * @returns {string}
 */
export function canonicalizeQuestion(text) {
  return (text || '')
    .toLowerCase()
    .replace(/[*:?!.,()[\]"']/g, ' ')
    .replace(/\bzip\s*\/\s*postal\s*code\b/g, 'zip code')
    .replace(/\bpostal\s*code\b/g, 'zip code')
    .replace(/\b(compensation|minimum pay)\b/g, 'salary')
    .replace(/\b(ever|previously)\s+(been\s+)?employed\b/g, 'worked before')
    .replace(/\bworked\s+(for|with)\b.*\bbefore\b/g, 'worked before')
    .replace(/\bfamily\s+members?\b/g, 'relatives')
    .replace(FILLER_PHRASE_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Reconciles a raw candidate value or intent with offered options.
 * @param {string} target
 * @param {string[]} [options]
 * @returns {string|null}
 */
export function reconcileChoice(target, options = []) {
  if (!target || !Array.isArray(options) || options.length === 0) return null;
  const targetClean = target.trim();
  const targetLower = targetClean.toLowerCase();

  // 1. Exact match
  if (options.includes(targetClean)) return targetClean;

  // 2. Case-insensitive match
  const ci = options.find(opt => opt.trim().toLowerCase() === targetLower);
  if (ci) return ci;

  // 3. Normalized punctuation match
  const targetNorm = targetLower.replace(/[^a-z0-9]/g, '');
  const normMatch = options.find(opt => opt.toLowerCase().replace(/[^a-z0-9]/g, '') === targetNorm);
  if (normMatch) return normMatch;

  // 4. Word overlap / semantic mapping for common choices
  if (targetLower === 'yes' || targetLower === 'true') {
    const yesOpt = options.find(opt => /^(yes|true|i agree|opt-in)\b/i.test(opt.trim()));
    if (yesOpt) return yesOpt;
  }
  if (targetLower === 'no' || targetLower === 'false') {
    const noOpt = options.find(opt => /^(no|false|do not|opt-out)\b/i.test(opt.trim()));
    if (noOpt) return noOpt;
  }

  // 5. Demographics & decline fuzzy mapping
  const targetAscii = targetLower.replace(/[\u2018\u2019]/g, "'");
  if (/(don't wish|do not wish|prefer not|decline|do not want)/i.test(targetAscii)) {
    const declineOpt = options.find(opt => /(decline|prefer not|do not wish|don't wish|do not want)/i.test(opt.replace(/[\u2018\u2019]/g, "'")));
    if (declineOpt) return declineOpt;
  }
  if (targetLower.includes('not a protected veteran') || targetLower.includes('do not identify as a protected veteran')) {
    const vetNo = options.find(opt => /not a protected veteran|do not identify as a protected veteran/i.test(opt));
    if (vetNo) return vetNo;
  }
  if (targetLower.includes('identify as a protected veteran') || targetLower.includes('i am a protected veteran')) {
    const vetYes = options.find(opt => /(identify as one or more|i am a protected veteran|identify as a protected veteran)/i.test(opt));
    if (vetYes) return vetYes;
  }
  if (targetLower.includes('no') && targetLower.includes('disability')) {
    const disNo = options.find(opt => /no,?\s+i\s+(do\s+not|have\s+not)/i.test(opt));
    if (disNo) return disNo;
  }
  if (targetLower.includes('yes') && targetLower.includes('disability')) {
    const disYes = options.find(opt => /yes,?\s+i\s+have/i.test(opt));
    if (disYes) return disYes;
  }

  // 6. Degree-level synonym mapping
  const degreePatterns = [
    { re: /\b(doctor(ate)?|ph\.?d)\b/i, optRe: /doctor/i },
    { re: /\b(master'?s?|m\.?s\.?|m\.?a\.?|m\.?b\.?a\.?|m\.?tech|m\.?eng)\b/i, optRe: /master/i },
    { re: /\b(bachelor'?s?|b\.?s\.?|b\.?a\.?|b\.?tech|b\.?e\.?)\b/i, optRe: /bachelor/i },
    { re: /\bassociate'?s?\b/i, optRe: /associate/i },
    { re: /\b(high school|ged)\b/i, optRe: /high school|ged/i }
  ];
  for (const { re, optRe } of degreePatterns) {
    if (re.test(targetClean)) {
      const degMatch = options.find(opt => optRe.test(opt));
      if (degMatch) return degMatch;
    }
  }

  // 6. Whole-word containment (length >= 4)
  if (targetClean.length >= 4) {
    const wholeWord = options.find(opt => {
      if (opt.length < 4) return false;
      const optLower = opt.toLowerCase();
      return targetLower.includes(optLower) || optLower.includes(targetLower);
    });
    if (wholeWord) return wholeWord;
  }

  return null;
}

/**
 * Reconciles an array of target choices against offered options.
 * @param {string[]} targets
 * @param {string[]} [options]
 * @returns {string[]|null}
 */
export function reconcileMultiChoice(targets, options = []) {
  if (!Array.isArray(targets) || targets.length === 0) return null;
  /** @type {string[]} */
  const resolved = [];
  for (const item of targets) {
    const str = String(item || '').trim();
    if (!str) continue;
    const match = options.length > 0 ? reconcileChoice(str, options) : str;
    if (match && !resolved.includes(match)) resolved.push(match);
  }
  return resolved.length > 0 ? resolved : null;
}

const MONTH_MAP = /** @type {Record<string, string>} */ ({
  jan: '01', january: '01',
  feb: '02', february: '02',
  mar: '03', march: '03',
  apr: '04', april: '04',
  may: '05',
  jun: '06', june: '06',
  jul: '07', july: '07',
  aug: '08', august: '08',
  sep: '09', sept: '09', september: '09',
  oct: '10', october: '10',
  nov: '11', november: '11',
  dec: '12', december: '12'
});

/**
 * Formats a date string ('YYYY-MM-DD', 'YYYY-MM', 'YYYY', 'Mon YYYY', 'MM/YYYY') into the parts requested by a datepicker field.
 * @param {string|null} dateStr
 * @param {{ part: string }[]} [parts]
 * @param {string} [defaultMonth]
 * @returns {Record<string, string>|null}
 */
export function formatDateParts(dateStr, parts, defaultMonth = '01') {
  if (!dateStr || typeof dateStr !== 'string') return null;
  const clean = dateStr.trim();
  if (!clean || /^present|current$/i.test(clean)) return null;

  let year;
  let month;
  let day = '01';

  const isoMatch = clean.match(/^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/);
  const monMatch = !isoMatch && clean.match(/^([A-Za-z]+)[,\s]+(\d{4})$/);
  const slashMatch = !isoMatch && !monMatch && clean.match(/^(\d{1,2})\/(?:(\d{1,2})\/)?(\d{4})$/);

  if (isoMatch) {
    year = isoMatch[1] || '';
    month = isoMatch[2] || defaultMonth;
    day = isoMatch[3] || '01';
  } else if (monMatch && monMatch[1]) {
    const mappedMonth = MONTH_MAP[monMatch[1].toLowerCase()];
    if (!mappedMonth) return null;
    month = mappedMonth;
    year = monMatch[2] || '';
  } else if (slashMatch) {
    month = String(slashMatch[1] || '01').padStart(2, '0');
    day = slashMatch[2] ? String(slashMatch[2]).padStart(2, '0') : '01';
    year = slashMatch[3] || '';
  } else {
    return null;
  }

  const full = { year, month, day };

  const requested = Array.isArray(parts) && parts.length > 0
    ? parts.map(p => p.part).filter(Boolean)
    : ['month', 'day', 'year'];

  /** @type {Record<string, string>} */
  const out = {};
  for (const key of requested) {
    if (key in full) out[key] = full[/** @type {'year'|'month'|'day'} */ (key)];
  }
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * Derives an Education Start Date (August, -2y for Master's, -4y for Bachelor's) when only End Date year is known.
 * @param {any} item
 * @returns {string|null}
 */
function deriveEducationStartDate(item) {
  if (formatDateParts(item.startDate, [{ part: 'year' }], '08')) return item.startDate;
  const endYear = formatDateParts(item.endDate, [{ part: 'year' }], '08')?.year;
  if (!endYear) return null;
  const degree = String(item.degree || '');
  if (/\bmaster(?:'?s)?\b|\bm\.?s\.?\b|\bm\.?tech\b|\bmba\b|\bm\.?eng\b|\bm\.?a\.?\b/i.test(degree)) {
    return `${Number(endYear) - 2}-08-01`;
  }
  if (/\bbachelor(?:'?s)?\b|\bb\.?s\.?\b|\bb\.?tech\b|\bb\.?e\.?\b|\bb\.?eng\b|\bb\.?a\.?\b/i.test(degree)) {
    return `${Number(endYear) - 4}-08-01`;
  }
  return null;
}

/**
 * Resolves a single repeatable sub-field with disambiguated compound-before-bare rules.
 * @param {'experience'|'education'|'license'|'skill'|'language'} kind
 * @param {any} subField
 * @param {any} item
 */
function resolveRepeatableSubField(kind, subField, item) {
  const labelNorm = normalizeLabel(subField.label);

  if (kind === 'license') {
    if (labelNorm.includes('license') || labelNorm.includes('certificate') || labelNorm.includes('certification') || labelNorm === 'name' || labelNorm.includes('title')) {
      if (!item.name) return null;
      return subField.options?.length
        ? (reconcileChoice(item.name, subField.options) ?? (subField.options.length >= 500 ? item.name : null))
        : item.name;
    }
    if (labelNorm.includes('issuer') || labelNorm.includes('authority') || labelNorm.includes('organization') || labelNorm.includes('board')) {
      return item.issuer || null;
    }
    if (labelNorm.includes('number') || labelNorm === 'id') return item.number || null;
    if ((labelNorm.includes('issue') || labelNorm.includes('start') || labelNorm.includes('from')) && subField.type === 'datepicker') {
      return formatDateParts(item.issueDate, subField.parts);
    }
    if ((labelNorm.includes('expir') || labelNorm.includes('end') || labelNorm.includes('to')) && subField.type === 'datepicker') {
      return formatDateParts(item.expirationDate, subField.parts);
    }
    return null;
  }

  if (kind === 'skill') {
    if (labelNorm.includes('skill') || labelNorm === 'name' || labelNorm.includes('competenc')) {
      if (!item.name) return null;
      return subField.options?.length
        ? (reconcileChoice(item.name, subField.options) ?? (subField.options.length >= 500 ? item.name : null))
        : item.name;
    }
    if (labelNorm.includes('proficiency') || labelNorm.includes('level')) {
      return item.proficiency ? (subField.options?.length ? reconcileChoice(item.proficiency, subField.options) : item.proficiency) : null;
    }
    if (labelNorm.includes('years') || labelNorm.includes('experience')) return item.years || null;
    return null;
  }

  if (kind === 'language') {
    if (labelNorm.includes('language') || labelNorm === 'name') {
      if (!item.name) return null;
      return subField.options?.length
        ? (reconcileChoice(item.name, subField.options) ?? (subField.options.length >= 500 ? item.name : null))
        : item.name;
    }
    if (labelNorm.includes('proficiency') || labelNorm.includes('reading') || labelNorm.includes('writing') || labelNorm.includes('speaking')) {
      return item.proficiency ? (subField.options?.length ? reconcileChoice(item.proficiency, subField.options) : item.proficiency) : null;
    }
    return null;
  }

  if (kind === 'experience') {
    if (labelNorm.includes('supervisor')) return null;
    if (labelNorm.includes('city')) return item.city || null;
    if (labelNorm.includes('country')) return subField.options ? reconcileChoice('United States', subField.options) : 'United States';
    if (labelNorm.includes('state')) return item.state || null;
    if ((labelNorm.includes('employer') || labelNorm.includes('company')) && !/\b(city|country|state|phone|email)\b/.test(labelNorm)) {
      return item.employer || null;
    }
    if (labelNorm.includes('job title') || labelNorm === 'title') return item.jobTitle || null;
    if (labelNorm.includes('start date') && subField.type === 'datepicker') return formatDateParts(item.startDate, subField.parts);
    if (labelNorm.includes('end date') && subField.type === 'datepicker') return item.isCurrent ? null : formatDateParts(item.endDate, subField.parts);
    if (labelNorm.includes('current') && subField.type === 'checkbox') return Boolean(item.isCurrent);
    if (labelNorm.includes('description') || labelNorm.includes('duties') || labelNorm.includes('responsibilities') || labelNorm.includes('achievements')) {
      return item.description || null;
    }
    return null;
  }

  if (labelNorm.includes('school') || labelNorm.includes('university') || labelNorm.includes('institution') || labelNorm.includes('educator')) {
    return item.school || null;
  }
  if (labelNorm.includes('country')) return subField.options ? reconcileChoice('United States', subField.options) : 'United States';
  if (labelNorm.includes('degree') || labelNorm.includes('education level')) {
    return subField.options ? reconcileChoice(item.degree, subField.options) : (item.degree || null);
  }
  if (labelNorm.includes('major') || labelNorm.includes('field of study') || labelNorm.includes('subject')) return item.major || null;
  if (labelNorm.includes('start date') && subField.type === 'datepicker') return formatDateParts(deriveEducationStartDate(item), subField.parts, '08');
  if ((labelNorm.includes('end date') || labelNorm.includes('graduation date')) && subField.type === 'datepicker') {
    return formatDateParts(item.endDate, subField.parts, '08');
  }
  if (labelNorm.includes('gpa')) return item.gpa || null;
  if (labelNorm.includes('graduated') && subField.type === 'checkbox') return Boolean(item.endDate);
  return null;
}

/**
 * Resolves a single standard (base or revealed conditional) required field.
 * @param {any} field
 * @param {any} candidate
 * @param {any} location
 * @returns {{ value: any, source: string } | null}
 */
function resolveStandardField(field, candidate, location) {
  const labelNorm = normalizeLabel(field.label);
  const canon = canonicalizeQuestion(field.label);
  /** @type {any} */
  let matchedValue = null;
  const sourceTag = 'tier1_deterministic';

  const reconcileBool = (/** @type {boolean} */ flag) => {
    const boolStr = flag ? 'Yes' : 'No';
    return field.options ? reconcileChoice(boolStr, field.options) : boolStr;
  };

  // A. Contact & Identity
  if (labelNorm === 'first name') matchedValue = candidate.identity.firstName;
  else if (labelNorm === 'middle name') matchedValue = candidate.identity.middleName || null;
  else if (labelNorm === 'last name') matchedValue = candidate.identity.lastName;
  else if (labelNorm === 'full name') matchedValue = candidate.identity.fullName;
  else if (labelNorm === 'email address' || labelNorm === 'email') matchedValue = candidate.identity.email;
  else if (labelNorm === 'phone number' || labelNorm === 'phone') {
    matchedValue = field.type === 'phone'
      ? { country: location.phoneCountryCode || candidate.identity.phone.country || '+1', number: candidate.identity.phone.number }
      : candidate.identity.phone.number;
  } else if (labelNorm === 'phone country code' || labelNorm === 'country code') {
    matchedValue = location.phoneCountryCode || candidate.identity.phone.country || '+1';
  }

  // B. Address & Location
  else if (labelNorm.startsWith('address line 2') || labelNorm === 'address 2') matchedValue = location.addressLine2 || null;
  else if (labelNorm.startsWith('address line 1') || labelNorm === 'address 1' || labelNorm === 'street address') matchedValue = location.addressLine1 || null;
  else if (labelNorm === 'city') {
    matchedValue = field.options?.length
      ? (reconcileChoice(location.city, field.options) || reconcileChoice(location.rawCity, field.options))
      : (location.city || location.rawCity || null);
  } else if (labelNorm === 'state' || labelNorm === 'state/province') {
    matchedValue = field.options?.length
      ? (reconcileChoice(location.state, field.options) || reconcileChoice(location.stateFullName, field.options))
      : (location.state || null);
  } else if (labelNorm === 'county') {
    matchedValue = field.options?.length
      ? reconcileChoice(location.county, field.options)
      : (location.countyOption || location.county || null);
  } else if (labelNorm === 'zip code' || labelNorm === 'postal code' || labelNorm === 'zip/postal code') {
    matchedValue = field.options?.length
      ? (reconcileChoice(location.postalCode, field.options) || reconcileChoice(location.rawPostalCode, field.options))
      : (location.postalCode || location.rawPostalCode || null);
  } else if (labelNorm === 'country') {
    matchedValue = field.options?.length ? reconcileChoice(location.country, field.options) : (location.country || null);
  }

  // C. Work Authorization, Mobility, Availability & Company History
  else if (labelNorm.includes('authorized to work in the u') || labelNorm.includes('authorized to work in the united states') || labelNorm.includes('legally authorized') || labelNorm.includes('eligible to work in the country')) {
    matchedValue = reconcileBool(candidate.workAuth.eligibleToWorkInUS);
  } else if (labelNorm.includes('sponsorship') || labelNorm.includes('require immigration sponsorship')) {
    matchedValue = reconcileBool(candidate.workAuth.requireFutureSponsorship);
  } else if (labelNorm.includes('18 years of age') || labelNorm.includes('over 18')) {
    matchedValue = reconcileBool(candidate.workAuth.isOver18);
  } else if (canon.includes('relocate')) {
    matchedValue = reconcileBool(candidate.workAuth.willingToRelocate);
  } else if (canon.includes('willing to travel') && candidate.workAuth.willingToTravel !== null && candidate.workAuth.willingToTravel !== undefined) {
    matchedValue = reconcileBool(candidate.workAuth.willingToTravel);
  } else if (canon.includes('available to start') || canon.includes('notice period')) {
    matchedValue = candidate.availability?.desiredStartDate || candidate.availability?.noticePeriod || null;
  } else if (canon.includes('worked before') && !canon.includes('public accounting') && !canon.includes('government')) {
    matchedValue = reconcileBool(Boolean(candidate.companyHistory?.workedForCompanyBefore));
  } else if ((canon.includes('relatives') || canon.includes('household')) && !canon.includes('volcker') && !canon.includes('covered fund')) {
    matchedValue = reconcileBool(Boolean(candidate.relatives?.hasRelativesInCompany));
  } else if (/\breferred\s+by\s+(?:someone|anyone|an?\s+employee|agency)\b/i.test(labelNorm) || /\bdid\s+(?:a|an)\s+.+\s+employee\s+refer\s+you\b/i.test(labelNorm)) {
    matchedValue = reconcileBool(Boolean(candidate.companyHistory?.referredByAgency));
  }

  // D. Legal Disclosures
  else if (labelNorm.includes('felony') || labelNorm.includes('convicted of any criminal')) {
    matchedValue = reconcileBool(candidate.legalDisclosures.convictedOfFelony);
  } else if (labelNorm.includes('drug screen') || labelNorm.includes('drug test')) {
    matchedValue = reconcileBool(candidate.legalDisclosures.willingDrugScreen);
  } else if (labelNorm.includes('background check')) {
    matchedValue = reconcileBool(candidate.legalDisclosures.willingBackgroundCheck);
  }

  // E. Demographics (EEO / VEVRAA)
  else if (labelNorm === 'gender') {
    if (candidate.demographics.gender && field.options) matchedValue = reconcileChoice(candidate.demographics.gender, field.options);
  } else if (labelNorm === 'pronouns') {
    if (candidate.demographics.pronouns && field.options) matchedValue = reconcileChoice(candidate.demographics.pronouns, field.options);
  } else if (labelNorm === 'sexual orientation') {
    if (candidate.demographics.sexualOrientation && field.options) matchedValue = reconcileChoice(candidate.demographics.sexualOrientation, field.options);
  } else if (labelNorm.includes('races you identify with') || labelNorm === 'race' || labelNorm === 'race/ethnicity') {
    const race = candidate.demographics.raceEthnicity;
    if (race) {
      if (field.type === 'checkbox_group' || (field.type === 'select' && field.multiple)) {
        matchedValue = reconcileMultiChoice([race], field.options);
      } else if (field.options) {
        matchedValue = reconcileChoice(race, field.options);
      }
    }
  } else if (labelNorm.includes('hispanic or latino')) {
    if (field.type === 'checkbox') matchedValue = candidate.demographics.isHispanicLatino === 'Yes';
    else if (field.options) matchedValue = reconcileChoice(candidate.demographics.isHispanicLatino, field.options);
  } else if (labelNorm.includes('veteran status') || labelNorm.includes('protected veteran')) {
    if (candidate.demographics.veteranStatus && field.options) matchedValue = reconcileChoice(candidate.demographics.veteranStatus, field.options);
  } else if (labelNorm.includes('disability') || labelNorm.includes('have a disability')) {
    if (candidate.demographics.disabilityStatus && field.options) matchedValue = reconcileChoice(candidate.demographics.disabilityStatus, field.options);
  }

  // F. Upload Resume Document
  else if (labelNorm.includes('upload resume') || labelNorm === 'resume') {
    if (candidate.documents?.resumeUrl) matchedValue = { sourceUrl: candidate.documents.resumeUrl };
  }

  // G. Extensible Declarative Field Rules
  let resolvedSource = sourceTag;
  if (matchedValue === null || matchedValue === undefined) {
    const ruleMatch = resolveFieldRule(labelNorm, field, candidate, location);
    if (ruleMatch) {
      matchedValue = ruleMatch.value;
      resolvedSource = ruleMatch.source;
    }
  }

  if (matchedValue === null || matchedValue === undefined) return null;

  // Enforce multi-select array normalization when field.multiple is true
  if (field.type === 'select' && field.multiple && !Array.isArray(matchedValue)) {
    matchedValue = reconcileMultiChoice([String(matchedValue)], field.options);
    if (!matchedValue) return null;
  }

  return { value: matchedValue, source: resolvedSource };
}

/**
 * Checks whether a resolved parent answer triggers a conditional branch.
 * @param {any} parentAnswer
 * @param {string} triggerOption
 */
function matchesBranchTrigger(parentAnswer, triggerOption) {
  if (parentAnswer === null || parentAnswer === undefined) return false;
  const triggerNorm = String(triggerOption || '').trim().toLowerCase();
  const valStr = typeof parentAnswer === 'boolean'
    ? (parentAnswer ? 'yes' : 'no')
    : String(parentAnswer).trim().toLowerCase();
  return valStr === triggerNorm || (triggerNorm === 'yes' && valStr.startsWith('yes')) || (triggerNorm === 'no' && valStr.startsWith('no'));
}

/**
 * Returns true when a select field has a truncated >=500-option searchable list and is optional.
 * @param {any} field
 * @returns {boolean}
 */
function isOptionalTruncatedSelect(field) {
  return field?.type === 'select' && Array.isArray(field.options) && field.options.length >= 500 && field.required !== true;
}

const SSN_VALUE_FIELD_TYPES = new Set(['input', 'text', 'textarea', 'password']);

/**
 * Returns true when any required text/input field in the scanned form explicitly asks
 * for a Social Security Number or the last 4 digits of an SSN.
 * @param {any} scanMap
 * @returns {boolean}
 */
export function hasSsnRequirement(scanMap) {
  /** @param {any} field */
  const isSsnField = (field) => {
    if (!field || field.required !== true) return false;
    if (!SSN_VALUE_FIELD_TYPES.has(String(field.type || '').toLowerCase())) return false;
    const label = String(field.label || '');
    return /\b(social\s+security\s+(number|no\.?|#)|ssn)\b/i.test(label)
      || /\blast\s*(4|four)\s*digits\s*(of\s*(your\s*)?)?(social\s+security|ssn)\b/i.test(label);
  };
  for (const section of scanMap?.sections || []) {
    if ((section.fields || []).some(isSsnField)) return true;
    for (const branch of section.conditionalBranches || []) {
      if ((branch.revealedFields || []).some(isSsnField)) return true;
    }
    for (const group of section.repeatableGroups || []) {
      if ((group.subFields || []).some(isSsnField)) return true;
    }
  }
  return false;
}

/**
 * Tier 1 Deterministic Fact Mapper.
 * Resolves required questions from candidate profile and resume facts.
 * EXCEPTION: Always populates Experience, Education, and Links repeatables for resume/onboarding items.
 *
 * @param {any} scanMap
 * @param {any} candidate Aggregated candidate model
 * @param {any} location Matched Oracle location model
 */
export function mapDeterministicFacts(scanMap, candidate, location) {
  if (!scanMap || !Array.isArray(scanMap.sections)) {
    throw new Error('invalid_scan_map');
  }

  /** @type {{questionKey:string, value:any, entryKey?:string, entryContext?:string, source:string, confidence:number}[]} */
  const resolvedAnswers = [];
  /** @type {any[]} */
  const unresolvedQuestions = [];

  for (const section of scanMap.sections) {
    // 1. Process Repeatable Groups (Experience, Education, Links)
    for (const group of section.repeatableGroups || []) {
      const triggerText = (group.triggerButtonText || '').toLowerCase();
      const heading = (group.context?.heading || '').toLowerCase();
      const isLinks = group.containerType === 'inline-links' || triggerText.includes('link');
      const isExperience = !isLinks && (triggerText.includes('experience') || heading.includes('experience') || heading.includes('employment'));
      const isEducation = !isLinks && (triggerText.includes('education') || heading.includes('education'));

      if (isExperience && candidate.workExperience?.length > 0) {
        for (const item of candidate.workExperience) {
          for (const subField of group.subFields || []) {
            if (subField.required !== true) continue;
            if (item.isCurrent && normalizeLabel(subField.label).includes('end date')) continue;
            const val = resolveRepeatableSubField('experience', subField, item);
            if (val !== null && val !== undefined) {
              resolvedAnswers.push({ questionKey: subField.key, entryKey: item.entryKey, entryContext: item.employer || item.entryKey, value: val, source: 'tier1_resume_experience', confidence: 1.0 });
            } else {
              unresolvedQuestions.push({ ...subField, entryKey: item.entryKey, entryContext: item.employer || item.entryKey });
            }
          }
        }
      } else if (isEducation && candidate.education?.length > 0) {
        for (const item of candidate.education) {
          for (const subField of group.subFields || []) {
            if (subField.required !== true) continue;
            const val = resolveRepeatableSubField('education', subField, item);
            if (val !== null && val !== undefined) {
              resolvedAnswers.push({ questionKey: subField.key, entryKey: item.entryKey, entryContext: item.school || item.entryKey, value: val, source: 'tier1_resume_education', confidence: 1.0 });
            } else {
              unresolvedQuestions.push({ ...subField, entryKey: item.entryKey, entryContext: item.school || item.entryKey });
            }
          }
        }
      } else if (isLinks) {
        const urls = [candidate.links?.linkedinUrl, candidate.links?.githubUrl, candidate.links?.portfolioUrl].filter(Boolean);
        urls.forEach((url, idx) => {
          const entryKey = `link-${idx + 1}`;
          for (const subField of group.subFields || []) {
            if (subField.type === 'url' || normalizeLabel(subField.label).includes('link')) {
              resolvedAnswers.push({ questionKey: subField.key, entryKey, value: url, source: 'tier1_onboarding_links', confidence: 1.0 });
            }
          }
        });
      } else if (group.parentRequired === true) {
        const entityNorm = `${String(group.entityName || '').toLowerCase()} ${triggerText} ${heading}`;
        const isLicense = /license|certificate|certification/.test(entityNorm);
        const isSkill = /\bskill/.test(entityNorm);
        const isLanguage = /\blanguage/.test(entityNorm);
        /** @type {'license' | 'skill' | 'language' | null} */
        const kind = isLicense ? 'license' : (isSkill ? 'skill' : (isLanguage ? 'language' : null));
        /** @type {Array<{ entryKey: string, entryContext: string, name?: string, issuer?: string, number?: string, issueDate?: string, expirationDate?: string, proficiency?: string, years?: string }>} */
        let items = [];
        if (kind === 'license') {
          const certs = Array.isArray(candidate.certifications) ? candidate.certifications : [];
          items = certs.map((/** @type {any} */ c, /** @type {number} */ idx) => typeof c === 'string'
            ? { entryKey: `lic-${idx + 1}`, entryContext: c.trim(), name: c.trim() }
            : {
              entryKey: `lic-${idx + 1}`,
              entryContext: String(c?.name || c?.title || `lic-${idx + 1}`).trim(),
              name: String(c?.name || c?.title || '').trim(),
              issuer: c?.issuer || c?.authority || null,
              number: c?.number || c?.licenseNumber || null,
              issueDate: c?.issueDate || c?.issue_date || null,
              expirationDate: c?.expirationDate || c?.expiration_date || null,
            }).filter((/** @type {any} */ c) => Boolean(c.name));
          if (items.length === 0 && candidate.licenses?.financialLicenses) {
            items = [{ entryKey: 'lic-1', entryContext: candidate.licenses.financialLicenses, name: candidate.licenses.financialLicenses }];
          }
        } else if (kind === 'skill') {
          const skills = Array.isArray(candidate.skills) ? candidate.skills : [];
          items = skills.map((/** @type {any} */ s, /** @type {number} */ idx) => typeof s === 'string'
            ? { entryKey: `skill-${idx + 1}`, entryContext: s.trim(), name: s.trim() }
            : { entryKey: `skill-${idx + 1}`, entryContext: String(s?.name || `skill-${idx + 1}`).trim(), name: String(s?.name || '').trim(), proficiency: s?.proficiency || null, years: s?.years || null })
            .filter((/** @type {any} */ s) => Boolean(s.name));
        } else if (kind === 'language') {
          const langs = Array.isArray(candidate.languages) ? candidate.languages : [];
          items = langs.map((/** @type {any} */ l, /** @type {number} */ idx) => typeof l === 'string'
            ? { entryKey: `lang-${idx + 1}`, entryContext: l.trim(), name: l.trim() }
            : { entryKey: `lang-${idx + 1}`, entryContext: String(l?.name || l?.language || `lang-${idx + 1}`).trim(), name: String(l?.name || l?.language || '').trim(), proficiency: l?.proficiency || null })
            .filter((/** @type {any} */ l) => Boolean(l.name));
        }

        const requiredSubs = (group.subFields || []).filter((/** @type {any} */ sf) => sf.required === true);
        if (items.length === 0 || !kind) {
          const fallbackKey = `${kind || 'group'}-1`;
          const fallbackCtx = group.entityName || group.triggerButtonText || 'Required Group';
          for (const subField of requiredSubs) {
            unresolvedQuestions.push({ ...subField, entryKey: fallbackKey, entryContext: fallbackCtx });
          }
        } else {
          for (const item of items) {
            for (const subField of requiredSubs) {
              const val = resolveRepeatableSubField(kind, subField, item);
              if (val !== null && val !== undefined) {
                resolvedAnswers.push({ questionKey: subField.key, entryKey: item.entryKey, entryContext: item.entryContext, value: val, source: `tier1_resume_${kind}`, confidence: 1.0 });
              } else {
                unresolvedQuestions.push({ ...subField, entryKey: item.entryKey, entryContext: item.entryContext });
              }
            }
          }
        }
      }
    }

    // 2. Process Base Fields first
    const baseFields = section.fields || [];
    const hasCompositePhone = baseFields.some((/** @type {any} */ f) => f.type === 'phone')
      || (section.conditionalBranches || []).some((/** @type {any} */ b) => (b.revealedFields || []).some((/** @type {any} */ f) => f.type === 'phone'));

    /** @type {Map<string, any>} */
    const resolvedByKeyOrLabel = new Map();

    const processField = (/** @type {any} */ field) => {
      if (isOptionalTruncatedSelect(field)) return;
      const labelNorm = normalizeLabel(field.label);
      const isResumeUpload = labelNorm.includes('upload resume') || labelNorm === 'resume';
      if (!field.required && !isResumeUpload) return;
      if (hasCompositePhone && field.type === 'select' && (String(field.id || '').startsWith('country-codes-dropdown') || field.name === 'phoneNumber')) {
        return;
      }

      const resolved = resolveStandardField(field, candidate, location);
      if (resolved) {
        resolvedAnswers.push({
          questionKey: field.key,
          value: resolved.value,
          source: resolved.source,
          confidence: 1.0
        });
        if (field.key) resolvedByKeyOrLabel.set(field.key, resolved.value);
        if (field.label) resolvedByKeyOrLabel.set(field.label, resolved.value);
      } else if (field.required) {
        unresolvedQuestions.push(field);
      }
    };

    for (const field of baseFields) {
      processField(field);
    }

    // 3. Process Conditional Branches ONLY when parent resolved to matching triggerOption
    for (const branch of section.conditionalBranches || []) {
      const parentVal = resolvedByKeyOrLabel.get(branch.parentQuestionKey);
      if (!matchesBranchTrigger(parentVal, branch.triggerOption)) {
        continue;
      }
      for (const revealed of branch.revealedFields || []) {
        processField(revealed);
      }
    }

    // 4. Omit County * from unresolvedQuestions when Postal Code or City+State resolved in this section
    const hasPostal = Array.from(resolvedByKeyOrLabel.keys()).some(k => {
      const n = normalizeLabel(k);
      return n === 'postal code' || n === 'zip code';
    });
    const hasCity = Array.from(resolvedByKeyOrLabel.keys()).some(k => normalizeLabel(k) === 'city');
    const hasState = Array.from(resolvedByKeyOrLabel.keys()).some(k => {
      const n = normalizeLabel(k);
      return n === 'state' || n === 'state/province';
    });
    if (hasPostal || (hasCity && hasState)) {
      const sectionKeyPrefix = section.key ? `${section.key}:` : '';
      for (let idx = unresolvedQuestions.length - 1; idx >= 0; idx--) {
        const q = unresolvedQuestions[idx];
        if (!q || q.entryKey) continue;
        if (sectionKeyPrefix && q.key && !String(q.key).startsWith(sectionKeyPrefix)) continue;
        if (normalizeLabel(q.label) === 'county') {
          unresolvedQuestions.splice(idx, 1);
        }
      }
    }
  }

  return {
    resolvedAnswers,
    unresolvedQuestions
  };
}

/**
 * Evaluates conditional branches whose parent question was resolved in Tier 2 or Tier 3
 * (after Tier 1), returning newly resolved Tier 1 child answers and remaining unresolved child fields.
 *
 * @param {any} scanMap
 * @param {any[]} resolvedAnswersSoFar
 * @param {Set<string>} alreadyTriggeredBranchKeys
 * @param {any} candidate
 * @param {any} location
 * @param {any[]} [existingUnresolvedQuestions]
 */
export function resolveTriggeredConditionalBranches(scanMap, resolvedAnswersSoFar, alreadyTriggeredBranchKeys, candidate, location, existingUnresolvedQuestions = []) {
  /** @type {Map<string, any>} */
  const answerByKey = new Map();
  /** @type {Set<string>} */
  const knownChildKeys = new Set();
  for (const ans of resolvedAnswersSoFar || []) {
    if (ans?.questionKey && !ans.entryKey) {
      answerByKey.set(ans.questionKey, ans.value);
      knownChildKeys.add(ans.questionKey);
    }
  }
  for (const q of existingUnresolvedQuestions || []) {
    if (q?.key && !q.entryKey) knownChildKeys.add(q.key);
  }

  /** @type {any[]} */
  const resolvedAnswers = [];
  /** @type {any[]} */
  const unresolvedQuestions = [];
  /** @type {string[]} */
  const newlyTriggeredBranchKeys = [];

  for (const section of scanMap?.sections || []) {
    const baseFields = section.fields || [];
    const hasCompositePhone = baseFields.some((/** @type {any} */ f) => f.type === 'phone')
      || (section.conditionalBranches || []).some((/** @type {any} */ b) => (b.revealedFields || []).some((/** @type {any} */ f) => f.type === 'phone'));

    for (const branch of section.conditionalBranches || []) {
      const branchId = branch.key || `${section.key || ''}:${branch.parentQuestionKey}:${branch.triggerOption}`;
      if (alreadyTriggeredBranchKeys.has(branchId)) continue;

      const parentField = baseFields.find((/** @type {any} */ f) => (f.name || f.id || f.label) === branch.parentQuestionKey || f.key === branch.parentQuestionKey);
      const parentKey = parentField?.key || branch.parentQuestionKey;
      const parentVal = answerByKey.get(parentKey);
      if (!matchesBranchTrigger(parentVal, branch.triggerOption)) continue;

      newlyTriggeredBranchKeys.push(branchId);
      for (const field of branch.revealedFields || []) {
        if (field?.key && knownChildKeys.has(field.key)) continue;
        if (isOptionalTruncatedSelect(field)) continue;
        const labelNorm = normalizeLabel(field.label);
        const isResumeUpload = labelNorm.includes('upload resume') || labelNorm === 'resume';
        if (!field.required && !isResumeUpload) continue;
        if (hasCompositePhone && field.type === 'select' && (String(field.id || '').startsWith('country-codes-dropdown') || field.name === 'phoneNumber')) {
          continue;
        }
        const resolved = resolveStandardField(field, candidate, location);
        if (resolved) {
          resolvedAnswers.push({ questionKey: field.key, value: resolved.value, source: resolved.source, confidence: 1.0 });
        } else if (field.required) {
          unresolvedQuestions.push(field);
        }
      }
    }
  }

  return { resolvedAnswers, unresolvedQuestions, newlyTriggeredBranchKeys };
}

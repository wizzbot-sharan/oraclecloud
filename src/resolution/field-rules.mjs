// Status: DRAFT

/**
 * Picks the best matching option from `options` using an ordered list of regexes.
 * @param {string[] | undefined} options
 * @param {RegExp[]} patterns
 * @returns {string | null}
 */
function pickMatchingOption(options, patterns) {
  if (!Array.isArray(options) || options.length === 0) return null;
  for (const pattern of patterns) {
    const found = options.find(opt => pattern.test(String(opt || '').trim()));
    if (found) return found;
  }
  return null;
}

const SENSITIVE_TEXT_EXCLUDE_RE = /\b(ssn|social security|driver'?s license|drivers license|security clearance|citizenship|permanent residency)\b/i;
const SENSITIVE_CHOICE_EXCLUDE_RE = /\b(driver'?s license|drivers license|security clearance|citizenship|permanent residency|last 4 digits)\b/i;
const REFERRAL_OPTION_RE = /\b(referr|recommend)\b/i;

const HOW_DID_YOU_HEAR_PATTERNS = [
  /\blinkedin\b/i,
  /\bindeed\b/i,
  /\b(online\s+|external\s+)?job\s*board\b/i,
  /\b(company|career(s)?)\s*(web\s*)?(site|portal)\b/i,
  /^website$/i,
  /\bsocial\s*media\b/i,
  /\b(internet|search\s*engine|web\s*search|google)\b/i,
  /\bjob\s*fair\b/i,
  /\bnewsletter\b/i,
  /^other$/i,
];

/**
 * Declarative Tier 1 rules for recurring required form questions.
 * Onboarding values always take precedence when present.
 *
 * @type {Array<{
 *   match: (labelNorm: string, field: any) => boolean,
 *   resolve: (candidate: any, field: any, location: any) => any,
 *   source?: string
 * }>}
 */
export const FIELD_RULES = [
  {
    match: (labelNorm) => labelNorm === 'preferred first name' || labelNorm === 'preferred name',
    resolve: (candidate) => candidate.identity?.firstName || null,
    source: 'tier1_field_rule'
  },
  {
    match: (labelNorm, field) => !['radio', 'radio_pills', 'select', 'checkbox'].includes(field?.type)
      && /\btotal\s+(?:years\s+of\s+)?experience(?:\s+in\s+years)?\b/.test(labelNorm),
    resolve: (candidate) => candidate.experienceYears || candidate.computedExperienceYears || null,
    source: 'tier1_field_rule'
  },
  {
    match: (labelNorm, field) => ['input', 'text', 'textarea'].includes(field?.type)
      && /\binitials\b/.test(labelNorm)
      && /\b(attest|electronic|signature|represent)\b/.test(labelNorm),
    resolve: (candidate) => candidate.identity?.initials || null,
    source: 'tier1_field_rule'
  },
  {
    match: (labelNorm, field) => ['input', 'text', 'textarea'].includes(field?.type)
      && !SENSITIVE_TEXT_EXCLUDE_RE.test(labelNorm)
      && !/\binitials\b/.test(labelNorm)
      && /\b(hereby\s+certify|attest|electronic\s+signature|full\s+name\s+signature)\b/.test(labelNorm)
      && /\b(true|complete|accurate|supplement|signature|representation)\b/.test(labelNorm),
    resolve: (candidate) => candidate.identity?.fullName || null,
    source: 'tier1_field_rule'
  },
  {
    match: (labelNorm, field) => ['radio', 'radio_pills', 'select', 'checkbox'].includes(field?.type)
      && /\bmilitary\s+spouse\b/.test(labelNorm),
    resolve: (_candidate, field) => {
      if (field?.type === 'checkbox') return false;
      return pickMatchingOption(field?.options, [
        /^no\b/i,
        /not an armed forces/i,
        /do not wish to answer|prefer not|decline/i,
      ]);
    },
    source: 'tier1_field_rule'
  },
  {
    match: (labelNorm, field) => ['radio', 'radio_pills', 'select'].includes(field?.type)
      && /\b(how\s+did\s+you\s+(?:first\s+)?hear\s+about|where\s+did\s+you\s+(?:first\s+)?hear\s+about|how\s+did\s+you\s+learn\s+about)\b/.test(labelNorm),
    resolve: (_candidate, field) => {
      const nonReferralOptions = (Array.isArray(field?.options) ? field.options : [])
        .filter((/** @type {string} */ opt) => !REFERRAL_OPTION_RE.test(opt) && !/^no results were found\.?$/i.test(String(opt || '').trim()));
      return pickMatchingOption(nonReferralOptions, HOW_DID_YOU_HEAR_PATTERNS);
    },
    source: 'tier1_field_rule'
  },
  {
    match: (labelNorm, field) => ['radio', 'radio_pills', 'select', 'checkbox'].includes(field?.type)
      && /\b(drug\s+test|drug\s+screen|background\s+(?:check|investigation))\b/.test(labelNorm),
    resolve: (candidate, field) => {
      const explicit = /\bdrug\b/i.test(String(field?.label || ''))
        ? candidate.legalDisclosures?.willingDrugScreen
        : candidate.legalDisclosures?.willingBackgroundCheck;
      const affirmative = explicit === false ? false : true;
      if (field?.type === 'checkbox') return affirmative;
      return affirmative
        ? pickMatchingOption(field?.options, [/^yes$/i, /^i\s+agree/i, /^agree$/i])
        : pickMatchingOption(field?.options, [/^no$/i, /^i\s+disagree/i, /^disagree$/i]);
    },
    source: 'tier1_field_rule'
  },
  {
    match: (labelNorm, field) => ['radio', 'radio_pills', 'select', 'checkbox'].includes(field?.type)
      && !SENSITIVE_CHOICE_EXCLUDE_RE.test(labelNorm)
      && (/\b(attest|hereby\s+certify|certify\s+that|reviewed\s+my\s+answers|accurate\s+to\s+the\s+best|true\s+and\s+complete|consent\s+to\s+the\s+release|public\s+records\s+law|terms\s+and\s+conditions)\b/.test(labelNorm)
        || (/\bconsent\b/.test(labelNorm) && /\b(application|terms|privacy|release|truthful|internal\s+university\s+business)\b/.test(labelNorm))),
    resolve: (_candidate, field) => {
      if (field?.type === 'checkbox') return true;
      return pickMatchingOption(field?.options, [
        /^i\s+agree\b/i,
        /^agree$/i,
        /^yes\b/i,
        /^i\s+accept\b/i,
        /^i\s+consent\b/i,
      ]);
    },
    source: 'tier1_field_rule'
  }
];

/**
 * Evaluates declarative Tier 1 field rules against a normalized field label.
 *
 * @param {string} labelNorm
 * @param {any} field
 * @param {any} candidate
 * @param {any} location
 * @returns {{ value: any, source: string } | null}
 */
export function resolveFieldRule(labelNorm, field, candidate, location) {
  for (const rule of FIELD_RULES) {
    if (!rule.match(labelNorm, field)) continue;
    const value = rule.resolve(candidate, field, location);
    if (value !== null && value !== undefined && value !== '') {
      return { value, source: rule.source || 'tier1_field_rule' };
    }
  }
  return null;
}

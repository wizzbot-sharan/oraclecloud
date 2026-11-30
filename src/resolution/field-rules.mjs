// Status: DRAFT

/**
 * Declarative Tier 1 rules for recurring required form questions.
 * Add new entries here as new required fields are encountered in scans.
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

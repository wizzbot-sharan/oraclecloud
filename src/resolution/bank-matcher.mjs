// Status: DRAFT
import { canonicalizeQuestion, reconcileChoice, reconcileMultiChoice } from './deterministic-mapper.mjs';

/**
 * Normalizes text for comparison using canonical question normalization.
 * @param {string} text
 */
function cleanText(text) {
  return canonicalizeQuestion(text)
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Maps a field definition or bank type string to a compatibility group.
 * @param {string} type
 * @param {boolean} [multiple]
 */
function fieldTypeGroup(type, multiple = false) {
  const t = String(type || '').toLowerCase();
  if (t === 'checkbox_group' || t === 'multi_select' || (t === 'select' && multiple)) return 'multi_choice';
  if (t === 'radio' || t === 'radio_pills' || t === 'select') return 'single_choice';
  if (['input', 'text', 'textarea', 'email', 'url'].includes(t)) return 'text';
  return t;
}

/**
 * Checks if a stored bank row's field_type is compatible with the target form field.
 * @param {any} question
 * @param {string|undefined} bankFieldType
 */
function areFieldTypesCompatible(question, bankFieldType) {
  if (!bankFieldType) return true;
  return fieldTypeGroup(question.type, Boolean(question.multiple)) === fieldTypeGroup(bankFieldType, false);
}

/**
 * Extracts an explicit company token from employer-specific questions (e.g. "employed by BNY" vs "employed by WSP").
 * @param {string} label
 */
function extractMentionedEmployer(label) {
  const match = String(label || '').match(/\b(?:employed\s+(?:by|with|at)|worked\s+(?:for|with|at))\s+([A-Z][A-Za-z0-9&.-]{1,30})/);
  if (!match || !match[1]) return null;
  const candidate = match[1].toLowerCase();
  if (['the', 'company', 'any', 'our', 'a', 'an'].includes(candidate)) return null;
  return candidate;
}

/**
 * Token overlap similarity (Sørensen–Dice coefficient) on canonicalized text.
 * @param {string} strA
 * @param {string} strB
 */
export function calculateTokenSimilarity(strA, strB) {
  const normA = cleanText(strA);
  const normB = cleanText(strB);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1.0;

  const tokensA = new Set(normA.split(' '));
  const tokensB = new Set(normB.split(' '));

  let intersection = 0;
  for (const token of tokensA) {
    if (tokensB.has(token)) intersection++;
  }

  const dice = (2 * intersection) / (tokensA.size + tokensB.size);
  return Number(dice.toFixed(3));
}

/**
 * Validates and reconciles a stored bank answer against the form field's type and options.
 * @param {any} field
 * @param {any} storedValue
 */
function validateBankAnswer(field, storedValue) {
  if (storedValue === null || storedValue === undefined) return null;

  if (field.type === 'phone' || field.type === 'datepicker') {
    try {
      const value = typeof storedValue === 'string' ? JSON.parse(storedValue) : storedValue;
      return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
    } catch { return null; }
  }
  if (field.type === 'file') return null;

  if (field.type === 'checkbox_group' || (field.type === 'select' && field.multiple)) {
    let rawList;
    if (Array.isArray(storedValue)) {
      rawList = storedValue.map(s => String(s).trim());
    } else if (typeof storedValue === 'string' && storedValue.trim().startsWith('[')) {
      try {
        const parsed = JSON.parse(storedValue);
        rawList = Array.isArray(parsed) ? parsed.map(s => String(s).trim()) : [];
      } catch {
        rawList = String(storedValue).split(',').map(s => s.trim());
      }
    } else {
      rawList = String(storedValue).split(',').map(s => s.trim());
    }
    return reconcileMultiChoice(rawList, field.options || []);
  }

  if (['radio', 'radio_pills', 'select'].includes(field.type)) {
    const stringVal = String(storedValue).trim();
    if (field.options?.length) {
      const reconciled = reconcileChoice(stringVal, field.options);
      if (reconciled) return reconciled;
      return field.type === 'select' && field.options.length >= 500 ? (stringVal || null) : null;
    }
    return stringVal || null;
  }

  if (field.type === 'checkbox') {
    if (typeof storedValue === 'boolean') return storedValue;
    const lower = String(storedValue).trim().toLowerCase();
    if (lower === 'true' || lower === 'yes') return true;
    if (lower === 'false' || lower === 'no') return false;
    return null;
  }

  return typeof storedValue === 'string' ? storedValue : String(storedValue);
}

/** A manual correction overrides only its exact question and repeated-entry context.
 * @param {any} tier1
 * @param {any} scanMap
 * @param {any[]} bankRows
 */
export function applyManualCorrections(tier1, scanMap, bankRows) {
  const fields = new Map();
  for (const section of scanMap?.sections || []) {
    for (const field of section.fields || []) fields.set(field.key, field);
    for (const branch of section.conditionalBranches || []) for (const field of branch.revealedFields || []) fields.set(field.key, field);
    for (const group of section.repeatableGroups || []) for (const field of group.subFields || []) fields.set(field.key, field);
  }
  return {
    ...tier1,
    resolvedAnswers: tier1.resolvedAnswers.map((/** @type {any} */ answer) => {
      const field = fields.get(answer.questionKey);
      if (!field?.label) return answer;
      const label = answer.entryKey ? `${answer.entryContext || answer.entryKey} :: ${field.label}` : field.label;
      const row = bankRows.find((/** @type {any} */ item) => item.source === 'manual' && cleanText(item.question_label) === cleanText(label) && areFieldTypesCompatible(field, item.field_type));
      const value = row ? validateBankAnswer(field, row.value) : null;
      return value === null || value === undefined ? answer : { ...answer, value, source: 'manual_question_bank', confidence: 1.0 };
    }),
  };
}

/**
 * Tier 2 Question Bank Semantic Matcher.
 * Matches unresolved questions against verified candidate bank rows.
 * Validates field type, employer-name consistency, and choice strictly against form options.
 *
 * @param {any[]} unresolvedQuestions
 * @param {any[]} candidateBankRows
 * @param {{ threshold?: number }} [options]
 */
export function matchQuestionBank(unresolvedQuestions, candidateBankRows, options = {}) {
  const threshold = options.threshold ?? 0.88;
  const resolvedAnswers = [];
  const remainingUnresolved = [];

  for (const question of unresolvedQuestions) {
    let bestMatch = null;
    let highestSim = 0;
    const qEmployer = extractMentionedEmployer(question.label);

    for (const bankRow of candidateBankRows) {
      if (!areFieldTypesCompatible(question, bankRow.field_type)) continue;
      const separator = String(bankRow.question_label || '').indexOf(' :: ');
      if (separator !== -1) {
        const context = String(bankRow.question_label).slice(0, separator);
        if (!question.entryContext || cleanText(context) !== cleanText(question.entryContext)) continue;
      } else if (question.entryContext) {
        continue;
      }
      const bEmployer = extractMentionedEmployer(bankRow.question_label);
      if (qEmployer && bEmployer && qEmployer !== bEmployer) continue;

      const bankLabel = separator === -1 ? bankRow.question_label : String(bankRow.question_label).slice(separator + 4);
      const sim = calculateTokenSimilarity(question.label, bankLabel);
      if (sim > highestSim) {
        highestSim = sim;
        bestMatch = bankRow;
      }
    }

    if (bestMatch && highestSim >= threshold) {
      const validatedValue = validateBankAnswer(question, bestMatch.value);
      if (validatedValue !== null && validatedValue !== undefined) {
        resolvedAnswers.push({
          questionKey: question.key,
          value: validatedValue,
          source: 'tier2_question_bank',
          confidence: Number(bestMatch.confidence) || 0.95,
          similarity: highestSim,
          matchedLabel: bestMatch.question_label
        });
        continue;
      }
    }

    remainingUnresolved.push(question);
  }

  return {
    resolvedAnswers,
    remainingUnresolved
  };
}

// Status: DRAFT
import { createHash } from 'node:crypto';
import { saveBankUpserts } from './ai-resolver.mjs';

/**
 * Computes a deterministic SHA-256 hex digest of a Version 2 FormMap.
 * @param {any} scanMap
 * @returns {string}
 */
export function computeScanDigest(scanMap) {
  return createHash('sha256').update(JSON.stringify(scanMap || {})).digest('hex');
}

/**
 * Indexes all fields in a FormMap by `questionKey`.
 * @param {any} scanMap
 * @returns {Map<string, { field: any, repeater: boolean }>}
 */
function indexScanFields(scanMap) {
  const map = new Map();
  for (const section of scanMap?.sections || []) {
    for (const f of section.fields || []) {
      if (f?.key) map.set(f.key, { field: f, repeater: false });
    }
    for (const branch of section.conditionalBranches || []) {
      for (const f of branch.revealedFields || []) {
        if (f?.key) map.set(f.key, { field: f, repeater: false });
      }
    }
    for (const group of section.repeatableGroups || []) {
      for (const f of group.subFields || []) {
        if (f?.key) map.set(f.key, { field: f, repeater: true });
      }
    }
  }
  return map;
}

/**
 * Checks whether an answer value is non-empty.
 * @param {any} val
 * @returns {boolean}
 */
function hasAnswerValue(val) {
  if (val === null || val === undefined) return false;
  if (typeof val === 'string') return val.trim().length > 0;
  if (Array.isArray(val)) return val.length > 0;
  if (typeof val === 'object') return Object.values(val).some(v => v !== null && v !== undefined && String(v).trim().length > 0);
  return true;
}

/**
 * Upserts a resolved answer set for `(job_key, applywizz_id)`.
 * @param {any} dbClient
 * @param {{
 *   jobKey: string,
 *   applywizzId: string,
 *   templateId?: string | null,
 *   scanDigest: string,
 *   answers: any[],
 *   unresolvedQuestions: any[],
 *   tierSummary?: Record<string, number>,
 * }} record
 * @returns {Promise<{ id: string, status: 'ready' | 'needs_review' }>}
 */
export async function upsertResolvedAnswers(dbClient, record) {
  if (!dbClient) throw new Error('dbClient is required');
  const status = Array.isArray(record.unresolvedQuestions) && record.unresolvedQuestions.length > 0
    ? 'needs_review'
    : 'ready';

  const res = await dbClient.query(`
    INSERT INTO public.resolved_answers (
      job_key, applywizz_id, template_id, scan_digest,
      answers, unresolved_questions, tier_summary, status, created_at, updated_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now(), now())
    ON CONFLICT (job_key, applywizz_id) DO UPDATE SET
      template_id = EXCLUDED.template_id,
      scan_digest = EXCLUDED.scan_digest,
      answers = EXCLUDED.answers,
      unresolved_questions = EXCLUDED.unresolved_questions,
      tier_summary = EXCLUDED.tier_summary,
      status = EXCLUDED.status,
      updated_at = now()
    RETURNING id, status
  `, [
    record.jobKey,
    record.applywizzId,
    record.templateId || null,
    record.scanDigest,
    JSON.stringify(record.answers || []),
    JSON.stringify(record.unresolvedQuestions || []),
    JSON.stringify(record.tierSummary || {}),
    status,
  ]);

  return res.rows[0];
}

/**
 * Lists rows from `public.resolved_answers` with optional status/client/job filters.
 * @param {any} dbClient
 * @param {{ status?: string, applywizzId?: string, jobKey?: string, limit?: number }} [filters]
 * @returns {Promise<any[]>}
 */
export async function listResolvedAnswers(dbClient, filters = {}) {
  if (!dbClient) throw new Error('dbClient is required');
  const clauses = [];
  /** @type {any[]} */
  const params = [];

  if (filters.status && filters.status !== 'all') {
    params.push(filters.status);
    clauses.push(`ra.status = $${params.length}`);
  }
  if (filters.applywizzId) {
    params.push(filters.applywizzId);
    clauses.push(`LOWER(ra.applywizz_id) = LOWER($${params.length})`);
  }
  if (filters.jobKey) {
    params.push(filters.jobKey);
    clauses.push(`ra.job_key = $${params.length}`);
  }

  const limit = typeof filters.limit === 'number' && filters.limit > 0 ? Math.floor(filters.limit) : 100;
  params.push(limit);

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const res = await dbClient.query(`
    SELECT
      ra.id, ra.job_key, ra.applywizz_id, ra.template_id, ra.status,
      jsonb_array_length(ra.answers) AS answers_count,
      jsonb_array_length(ra.unresolved_questions) AS unresolved_count,
      ra.tier_summary, ra.created_at, ra.updated_at,
      j.job_url
    FROM public.resolved_answers ra
    LEFT JOIN public.jobs j ON j.job_key = ra.job_key
    ${where}
    ORDER BY ra.updated_at DESC
    LIMIT $${params.length}
  `, params);

  return res.rows;
}

/**
 * Fetches one `resolved_answers` row joined with `form_templates.scan_metadata` and `jobs.job_url`.
 * @param {any} dbClient
 * @param {string} id
 * @returns {Promise<{ record: any, scanMap: any, jobUrl: string | null, stale: boolean } | null>}
 */
export async function getResolvedAnswerSet(dbClient, id) {
  if (!dbClient) throw new Error('dbClient is required');
  const res = await dbClient.query(`
    SELECT
      ra.*,
      ft.scan_metadata,
      j.job_url
    FROM public.resolved_answers ra
    LEFT JOIN public.form_templates ft ON ft.job_key = ra.job_key
    LEFT JOIN public.jobs j ON j.job_key = ra.job_key
    WHERE ra.id = $1
    LIMIT 1
  `, [id]);

  const row = res.rows[0];
  if (!row) return null;

  const scanMap = row.scan_metadata || null;
  const stale = Boolean(scanMap && computeScanDigest(scanMap) !== row.scan_digest);

  const record = {
    id: row.id,
    job_key: row.job_key,
    applywizz_id: row.applywizz_id,
    template_id: row.template_id,
    scan_digest: row.scan_digest,
    answers: Array.isArray(row.answers) ? row.answers : [],
    unresolved_questions: Array.isArray(row.unresolved_questions) ? row.unresolved_questions : [],
    tier_summary: row.tier_summary || {},
    status: row.status,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };

  return {
    record,
    scanMap,
    jobUrl: row.job_url || null,
    stale,
  };
}

/**
 * Updates an existing `resolved_answers` row in place, recomputes `unresolved_questions`
 * and `status`, and upserts changed/newly-answered non-repeatable fields into `public.question_bank`.
 *
 * @param {any} dbClient
 * @param {{ id: string, answers: any[] }} input
 * @returns {Promise<{ record: any, bankUpsertsCount: number }>}
 */
export async function updateResolvedAnswerSetInPlace(dbClient, { id, answers }) {
  if (!dbClient) throw new Error('dbClient is required');
  if (!id) throw new Error('resolved_answer_id_required');
  if (!Array.isArray(answers)) throw new Error('invalid_answers');

  const existing = await getResolvedAnswerSet(dbClient, id);
  if (!existing) throw new Error('resolved_answer_not_found');

  const { record, scanMap } = existing;
  const fieldIndex = indexScanFields(scanMap);

  const previousByIdentity = new Map();
  for (const prev of record.answers || []) {
    const identity = `${prev.entryKey || ''}:${prev.questionKey}`;
    previousByIdentity.set(identity, prev.value);
  }

  /** @type {any[]} */
  const cleanedAnswers = [];
  /** @type {Set<string>} */
  const answeredKeys = new Set();
  /** @type {any[]} */
  const bankUpserts = [];

  for (const ans of answers) {
    if (!ans?.questionKey || !hasAnswerValue(ans.value)) continue;
    const def = fieldIndex.get(ans.questionKey);
    if (fieldIndex.size > 0 && !def) {
      throw new Error(`unknown_question: ${ans.questionKey}`);
    }

    const normalized = ans.entryKey
      ? { questionKey: ans.questionKey, entryKey: ans.entryKey, value: ans.value }
      : { questionKey: ans.questionKey, value: ans.value };
    cleanedAnswers.push(normalized);

    const identity = `${ans.entryKey || ''}:${ans.questionKey}`;
    answeredKeys.add(ans.questionKey);
    answeredKeys.add(identity);

    const prevVal = previousByIdentity.get(identity);
    const changed = JSON.stringify(prevVal) !== JSON.stringify(ans.value);

    if (changed && def && !def.repeater && def.field?.label) {
      const f = def.field;
      const val = ans.value;
      bankUpserts.push({
        applywizzId: record.applywizz_id,
        questionLabel: f.label,
        fieldType: f.multiple ? 'multi_select' : f.type,
        value: Array.isArray(val)
          ? JSON.stringify(val)
          : (typeof val === 'boolean' ? (val ? 'Yes' : 'No') : String(val)),
        source: 'manual',
        confidence: 1.0,
      });
    }
  }

  const remainingUnresolved = (record.unresolved_questions || []).filter((/** @type {any} */ q) => {
    const key = q?.key || q?.questionKey;
    if (!key) return false;
    const identity = `${q.entryKey || ''}:${key}`;
    return !answeredKeys.has(identity) && !(q.entryKey ? false : answeredKeys.has(key));
  });

  const nextStatus = remainingUnresolved.length > 0 ? 'needs_review' : 'ready';
  const bankUpsertsCount = await saveBankUpserts(dbClient, bankUpserts);

  const updated = await dbClient.query(`
    UPDATE public.resolved_answers
    SET answers = $2,
        unresolved_questions = $3,
        status = $4,
        updated_at = now()
    WHERE id = $1
    RETURNING *
  `, [
    id,
    JSON.stringify(cleanedAnswers),
    JSON.stringify(remainingUnresolved),
    nextStatus,
  ]);

  return {
    record: updated.rows[0],
    bankUpsertsCount,
  };
}

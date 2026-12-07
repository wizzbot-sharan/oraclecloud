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

/** @param {any[]} answers */
export function computeAnswersDigest(answers) {
  const stableJson = JSON.stringify(answers || [], (_key, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
      : value);
  return createHash('sha256').update(stableJson).digest('hex');
}

/** Lists all linked client–job pairs, including those without a scan or answer set.
 * @param {any} dbClient
 */
export async function listLinkedPairWorkspace(dbClient) {
  const result = await dbClient.query(`
    SELECT DISTINCT ON (LOWER(oj.applywizz_id), oj.job_key)
      oj.applywizz_id, oj.job_key, COALESCE(j.job_url, oj.job_url) AS job_url,
      ft.scan_metadata, ra.id AS resolved_answer_id, ra.status AS resolution_status,
      ra.answers, ra.unresolved_questions, ra.scan_digest, ra.reviewed_at,
      ra.reviewed_scan_digest, ra.reviewed_answers_digest,
      fri.status AS last_fill_status, fri.error_code AS last_fill_error
    FROM public.oracle_jobs oj
    LEFT JOIN public.jobs j ON j.job_key = oj.job_key
    LEFT JOIN public.form_templates ft ON ft.job_key = oj.job_key
    LEFT JOIN public.resolved_answers ra ON ra.job_key = oj.job_key AND LOWER(ra.applywizz_id) = LOWER(oj.applywizz_id)
    LEFT JOIN LATERAL (
      SELECT status, error_code FROM public.fill_run_items
      WHERE job_key = oj.job_key AND LOWER(applywizz_id) = LOWER(oj.applywizz_id)
      ORDER BY finished_at DESC LIMIT 1
    ) fri ON TRUE
    WHERE oj.applywizz_id IS NOT NULL AND oj.job_key IS NOT NULL
    ORDER BY LOWER(oj.applywizz_id), oj.job_key
  `);
  return result.rows.map((/** @type {any} */ row) => {
    const stale = Boolean(row.scan_metadata && row.scan_digest && computeScanDigest(row.scan_metadata) !== row.scan_digest);
    const unresolvedCount = row.unresolved_questions?.length || 0;
    const reviewValid = !row.reviewed_at || (row.reviewed_scan_digest === row.scan_digest && row.reviewed_answers_digest === computeAnswersDigest(row.answers));
    const eligibleForApply = Boolean(!stale && unresolvedCount === 0 && reviewValid && ['ready', 'filled', 'blocked'].includes(row.resolution_status));
    const reviewed = Boolean(row.reviewed_at && !stale && reviewValid);
    return {
      applywizzId: row.applywizz_id, jobKey: row.job_key, jobUrl: row.job_url,
      resolvedAnswerId: row.resolved_answer_id,
      status: !row.scan_metadata ? 'unscanned' : !row.resolved_answer_id ? 'unresolved' : stale ? 'stale' : row.resolution_status,
      resolvedCount: row.answers?.length || 0,
      unresolvedCount, reviewed, eligibleForApply,
      lastFillStatus: row.last_fill_status || null, lastFillError: row.last_fill_error || null,
    };
  });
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

/** Uses the employer or school answer to identify one repeatable entry across forms.
 * @param {any} scanMap
 * @param {any[]} answers
 * @param {string | undefined} entryKey
 */
function findEntryAnchor(scanMap, answers, entryKey) {
  if (!entryKey) return null;
  for (const section of scanMap?.sections || []) {
    for (const group of section.repeatableGroups || []) {
      const anchor = (group.subFields || []).find((/** @type {any} */ field) => /^(employer|company|school|university|institution)( name)?$/i.test(String(field.label || '').replace(/\*$/, '').trim()));
      const value = answers.find((/** @type {any} */ answer) => answer.entryKey === entryKey && answer.questionKey === anchor?.key)?.value;
      if (typeof value === 'string' && value.trim()) return value.trim();
    }
  }
  return entryKey;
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

/** @param {any} answer @param {{field:any,repeater:boolean}} def */
function validateEditedAnswer(answer, def) {
  if (Boolean(answer.entryKey) !== def.repeater) throw new Error('invalid_entry_key');
  if (answer.entryKey && !/^[A-Za-z0-9_-]{1,64}$/.test(answer.entryKey)) throw new Error('invalid_entry_key');
  const field = def.field;
  const value = answer.value;
  const options = Array.isArray(field.options) ? field.options : [];
  const dynamic = field.type === 'select' && options.length >= 500;
  const multi = field.type === 'checkbox_group' || (field.type === 'select' && field.multiple);
  if (multi && (!Array.isArray(value) || !value.length || new Set(value).size !== value.length || value.some(item => typeof item !== 'string' || (!dynamic && options.length && !options.includes(item))))) throw new Error('invalid_choice');
  if (['radio', 'radio_pills', 'select'].includes(field.type) && !multi && (typeof value !== 'string' || !value.trim() || (!dynamic && options.length && !options.includes(value)))) throw new Error('invalid_choice');
  if (field.type === 'checkbox' && typeof value !== 'boolean') throw new Error('invalid_answer_value');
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
      reviewed_at = NULL,
      reviewed_scan_digest = NULL,
      reviewed_answers_digest = NULL,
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
    reviewed_at: row.reviewed_at,
    reviewed: Boolean(row.reviewed_at && !stale && row.reviewed_scan_digest === row.scan_digest && row.reviewed_answers_digest === computeAnswersDigest(row.answers)),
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

  const tx = typeof dbClient.connect === 'function' ? await dbClient.connect() : dbClient;
  try {
  await tx.query('BEGIN');
  const existing = await getResolvedAnswerSet(tx, id);
  if (!existing) throw new Error('resolved_answer_not_found');
  if (existing.stale) throw new Error('stale_scan_digest');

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
  const seenAnswers = new Set();
  /** @type {any[]} */
  const bankUpserts = [];

  for (const ans of answers) {
    if (!ans?.questionKey || !hasAnswerValue(ans.value)) continue;
    const def = fieldIndex.get(ans.questionKey);
    if (fieldIndex.size > 0 && !def) {
      throw new Error(`unknown_question: ${ans.questionKey}`);
    }
    if (def) validateEditedAnswer(ans, def);
    const identity = `${ans.entryKey || ''}:${ans.questionKey}`;
    if (seenAnswers.has(identity)) throw new Error('duplicate_answer');
    seenAnswers.add(identity);

    const normalized = ans.entryKey
      ? { questionKey: ans.questionKey, entryKey: ans.entryKey, ...(ans.entryContext ? { entryContext: ans.entryContext } : {}), value: ans.value }
      : { questionKey: ans.questionKey, value: ans.value };
    cleanedAnswers.push(normalized);

    answeredKeys.add(ans.questionKey);
    answeredKeys.add(identity);

    const prevVal = previousByIdentity.get(identity);
    const changed = JSON.stringify(prevVal) !== JSON.stringify(ans.value);

    if (changed && def && def.field?.label && def.field.type !== 'file') {
      const f = def.field;
      const val = ans.value;
      const entryAnchor = def.repeater
        ? ans.entryContext || (record.unresolved_questions || []).find((/** @type {any} */ q) => q.entryKey === ans.entryKey && q.entryContext)?.entryContext
          || findEntryAnchor(scanMap, answers, ans.entryKey)
        : null;
      bankUpserts.push({
        applywizzId: record.applywizz_id,
        questionLabel: entryAnchor ? `${entryAnchor} :: ${f.label}` : f.label,
        fieldType: f.multiple ? 'multi_select' : f.type,
        value: val && typeof val === 'object' && !Array.isArray(val)
          ? JSON.stringify(val)
          : Array.isArray(val)
          ? JSON.stringify(val)
          : (typeof val === 'boolean' ? (val ? 'Yes' : 'No') : String(val)),
        source: 'manual',
        confidence: 1.0,
      });
    }
  }

  const requiredCandidates = [...(record.unresolved_questions || [])];
  for (const previous of record.answers || []) {
    const def = fieldIndex.get(previous.questionKey);
    if (def?.field?.required === true && !requiredCandidates.some(q => (q.key || q.questionKey) === previous.questionKey && (q.entryKey || '') === (previous.entryKey || ''))) {
      requiredCandidates.push({ ...def.field, entryKey: previous.entryKey });
    }
  }
  for (const section of scanMap?.sections || []) for (const group of section.repeatableGroups || []) {
    const entryKeys = new Set(cleanedAnswers.filter(ans => ans.entryKey && group.subFields?.some((/** @type {any} */ f) => f.key === ans.questionKey)).map(ans => ans.entryKey));
    for (const entryKey of entryKeys) for (const field of group.subFields || []) {
      if (field.required === true && !requiredCandidates.some(q => (q.key || q.questionKey) === field.key && q.entryKey === entryKey)) requiredCandidates.push({ ...field, entryKey });
    }
  }
  const remainingUnresolved = requiredCandidates.filter((/** @type {any} */ q) => {
    const key = q?.key || q?.questionKey;
    if (!key) return false;
    const identity = `${q.entryKey || ''}:${key}`;
    return !answeredKeys.has(identity) && !(q.entryKey ? false : answeredKeys.has(key));
  });

  const nextStatus = remainingUnresolved.length > 0 ? 'needs_review' : 'ready';
  const bankUpsertsCount = await saveBankUpserts(tx, bankUpserts);

  const updated = await tx.query(`
    UPDATE public.resolved_answers
    SET answers = $2,
        unresolved_questions = $3,
        status = $4,
        reviewed_at = CASE WHEN $5 THEN now() ELSE NULL END,
        reviewed_scan_digest = CASE WHEN $5 THEN scan_digest ELSE NULL END,
        reviewed_answers_digest = CASE WHEN $5 THEN $6 ELSE NULL END,
        updated_at = now()
    WHERE id = $1
    RETURNING *
  `, [
    id,
    JSON.stringify(cleanedAnswers),
    JSON.stringify(remainingUnresolved),
    nextStatus,
    remainingUnresolved.length === 0,
    computeAnswersDigest(cleanedAnswers),
  ]);

  await tx.query('COMMIT');

  return {
    record: updated.rows[0],
    bankUpsertsCount,
  };
  } catch (error) {
    await tx.query('ROLLBACK');
    throw error;
  } finally {
    if (tx !== dbClient) tx.release();
  }
}

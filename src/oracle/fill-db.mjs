// Status: DRAFT
import { computeScanDigest } from '../resolution/resolved-answers-store.mjs';
import { getJobKeyByUrl, parseJobKeyRange } from '../jobs/job-sync.mjs';

/**
 * @typedef {{
 *   resolvedAnswerId: string,
 *   jobKey: string,
 *   applywizzId: string,
 *   jobUrl: string,
 *   tenantHost: string,
 *   email: string,
 *   surname?: string | undefined,
 *   scanMap: any,
 *   answers: any[],
 *   status: string,
 * }} FillQueueItem
 */

/**
 * @param {string} jobUrl
 * @returns {string}
 */
function tenantHostFromUrl(jobUrl) {
  try {
    return new globalThis.URL(jobUrl).hostname.toLowerCase();
  } catch {
    return 'unknown';
  }
}

/**
 * @param {any} row
 * @returns {FillQueueItem}
 */
function mapRowToFillItem(row) {
  if (!row.scan_metadata || !Array.isArray(row.scan_metadata.sections)) {
    throw new Error(`missing_scan_map: ${row.job_key}`);
  }
  if (computeScanDigest(row.scan_metadata) !== row.scan_digest) {
    throw new Error(`stale_scan_digest: ${row.job_key}`);
  }
  const email = (row.company_email || '').trim();
  if (!email) {
    throw new Error(`missing_company_email: ${row.applywizz_id}`);
  }
  const jobUrl = (row.job_url || '').trim();
  if (!jobUrl) {
    throw new Error(`missing_job_url: ${row.job_key}`);
  }
  return {
    resolvedAnswerId: row.id,
    jobKey: row.job_key,
    applywizzId: row.applywizz_id,
    jobUrl,
    tenantHost: tenantHostFromUrl(jobUrl),
    email,
    surname: (row.last_name || '').trim() || undefined,
    scanMap: row.scan_metadata,
    answers: Array.isArray(row.answers) ? row.answers : [],
    status: row.status,
  };
}

/**
 * Loads one DB-backed fill job by `(applywizzId, jobKey | jobUrl)`.
 * @param {any} dbClient
 * @param {{ applywizzId: string, jobKey?: string | undefined, jobUrl?: string | undefined }} params
 * @returns {Promise<FillQueueItem>}
 */
export async function getFillJobByClientAndKey(dbClient, { applywizzId, jobKey, jobUrl }) {
  if (!dbClient) throw new Error('dbClient is required');
  if (!applywizzId) throw new Error('applywizz_id_required');

  let resolvedJobKey = jobKey;
  if (!resolvedJobKey && jobUrl) {
    resolvedJobKey = await getJobKeyByUrl(dbClient, jobUrl) || undefined;
  }
  if (!resolvedJobKey) throw new Error('job_key_not_found');

  const res = await dbClient.query(`
    SELECT
      ra.id, ra.job_key, ra.applywizz_id, ra.scan_digest, ra.answers, ra.status,
      ft.scan_metadata,
      j.job_url,
      cod.company_email,
      cod.last_name
    FROM public.resolved_answers ra
    LEFT JOIN public.form_templates ft ON ft.job_key = ra.job_key
    LEFT JOIN public.jobs j ON j.job_key = ra.job_key
    LEFT JOIN public.client_onboarding_details cod ON LOWER(cod.applywizz_id) = LOWER(ra.applywizz_id)
    WHERE ra.job_key = $1 AND LOWER(ra.applywizz_id) = LOWER($2)
    LIMIT 1
  `, [resolvedJobKey, applywizzId]);

  const row = res.rows[0];
  if (!row) throw new Error(`resolved_answer_not_found: ${resolvedJobKey}/${applywizzId}`);
  return mapRowToFillItem(row);
}

/**
 * Loads eligible `ready` and `needs_review` rows from `public.resolved_answers`
 * within a `job_<N>..job_<M>` range. Skips stale-digest or missing-email rows cleanly
 * unless `includeInvalid` is true.
 *
 * @param {any} dbClient
 * @param {string} rangeStr
 * @param {{ force?: boolean }} [options]
 * @returns {Promise<FillQueueItem[]>}
 */
export async function getFillJobsByRange(dbClient, rangeStr, options = {}) {
  if (!dbClient) throw new Error('dbClient is required');
  const { startNum, endNum } = parseJobKeyRange(rangeStr);
  const force = Boolean(options.force);

  const statusClause = force
    ? "ra.status IN ('ready', 'needs_review', 'filled', 'blocked')"
    : "ra.status IN ('ready', 'needs_review')";

  const res = await dbClient.query(`
    SELECT
      ra.id, ra.job_key, ra.applywizz_id, ra.scan_digest, ra.answers, ra.status,
      ft.scan_metadata,
      j.job_url,
      cod.company_email,
      cod.last_name
    FROM public.resolved_answers ra
    JOIN public.form_templates ft ON ft.job_key = ra.job_key
    JOIN public.jobs j ON j.job_key = ra.job_key
    JOIN public.client_onboarding_details cod ON LOWER(cod.applywizz_id) = LOWER(ra.applywizz_id)
    WHERE ${statusClause}
      AND ra.job_key ~ '^job_[0-9]+$'
      AND substring(ra.job_key FROM 5)::INTEGER BETWEEN $1 AND $2
    ORDER BY substring(ra.job_key FROM 5)::INTEGER ASC, ra.applywizz_id ASC
  `, [startNum, endNum]);

  /** @type {FillQueueItem[]} */
  const items = [];
  for (const row of res.rows || []) {
    try {
      items.push(mapRowToFillItem(row));
    } catch (err) {
      console.warn(`[WARN] Skipping ${row.job_key}/${row.applywizz_id}: ${err instanceof Error ? err.message : err}`);
    }
  }
  return items;
}

/**
 * Updates `public.resolved_answers.status` after a dry-run fill (`filled` | `blocked`).
 * @param {any} dbClient
 * @param {string} id
 * @param {'filled' | 'blocked'} status
 */
export async function updateResolvedAnswerStatus(dbClient, id, status) {
  if (!dbClient || !id) return;
  await dbClient.query(
    'UPDATE public.resolved_answers SET status = $2, updated_at = now() WHERE id = $1',
    [id, status]
  );
}

/**
 * Inserts a new batch row in `public.fill_runs`.
 * @param {any} dbClient
 * @param {{ runId: string, mode: string, argsSummary?: string, workersCount: number, totalJobs: number }} run
 */
export async function createFillRun(dbClient, run) {
  if (!dbClient) throw new Error('dbClient is required');
  await dbClient.query(`
    INSERT INTO public.fill_runs (run_id, mode, args_summary, workers_count, total_jobs, status, started_at)
    VALUES ($1, $2, $3, $4, $5, 'running', now())
  `, [run.runId, run.mode, run.argsSummary || null, run.workersCount, run.totalJobs]);
}

/**
 * Inserts a per-`(job_key, applywizz_id)` item result into `public.fill_run_items`.
 * @param {any} dbClient
 * @param {{
 *   runId: string,
 *   resolvedAnswerId?: string | null,
 *   jobKey?: string | null,
 *   applywizzId: string,
 *   jobUrl: string,
 *   tenantHost: string,
 *   workerIndex: number,
 *   status: string,
 *   filledCount?: number,
 *   prefilledCount?: number,
 *   skippedCount?: number,
 *   unmappedCount?: number,
 *   failingQuestionKey?: string | null,
 *   failingStage?: string | null,
 *   errorCode?: string | null,
 *   errorMessage?: string | null,
 *   reportPath?: string | null,
 *   capturesDir?: string | null,
 *   durationMs?: number | null,
 *   startedAt?: Date,
 *   finishedAt?: Date,
 * }} item
 */
export async function recordFillRunItem(dbClient, item) {
  if (!dbClient) throw new Error('dbClient is required');
  await dbClient.query(`
    INSERT INTO public.fill_run_items (
      run_id, resolved_answer_id, job_key, applywizz_id, job_url, tenant_host,
      worker_index, status, filled_count, prefilled_count, skipped_count, unmapped_count,
      failing_question_key, failing_stage, error_code, error_message,
      report_path, captures_dir, duration_ms, started_at, finished_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21)
  `, [
    item.runId,
    item.resolvedAnswerId || null,
    item.jobKey || null,
    item.applywizzId,
    item.jobUrl,
    item.tenantHost,
    item.workerIndex,
    item.status,
    item.filledCount ?? 0,
    item.prefilledCount ?? 0,
    item.skippedCount ?? 0,
    item.unmappedCount ?? 0,
    item.failingQuestionKey || null,
    item.failingStage || null,
    item.errorCode || null,
    item.errorMessage || null,
    item.reportPath || null,
    item.capturesDir || null,
    typeof item.durationMs === 'number' ? Math.round(item.durationMs) : null,
    item.startedAt || new Date(),
    item.finishedAt || new Date(),
  ]);
}

/**
 * Finalizes a `public.fill_runs` row.
 * @param {any} dbClient
 * @param {string} runId
 * @param {{ succeededCount: number, blockedCount: number, timedOutCount: number, pausedCount: number, status: string }} summary
 */
export async function finishFillRun(dbClient, runId, summary) {
  if (!dbClient) throw new Error('dbClient is required');
  await dbClient.query(`
    UPDATE public.fill_runs
    SET succeeded_count = $2,
        blocked_count = $3,
        timed_out_count = $4,
        paused_count = $5,
        status = $6,
        finished_at = now()
    WHERE run_id = $1
  `, [runId, summary.succeededCount, summary.blockedCount, summary.timedOutCount, summary.pausedCount, summary.status]);
}

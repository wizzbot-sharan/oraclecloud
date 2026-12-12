// Status: DRAFT
import { randomUUID } from 'node:crypto';
import { computeScanDigest, computeAnswersDigest } from '../resolution/resolved-answers-store.mjs';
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
 *   scanDigest: string,
 *   answersDigest: string,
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
  const unresolvedCount = Array.isArray(row.unresolved_questions) ? row.unresolved_questions.length : 0;
  if (row.status === 'needs_review' || unresolvedCount > 0) {
    throw new Error(`required_answers_unresolved: ${row.job_key}`);
  }
  if (!['ready', 'filled', 'blocked'].includes(row.status)) {
    throw new Error(`answer_set_not_ready: ${row.job_key}`);
  }
  if (row.reviewed_at && (row.reviewed_scan_digest !== row.scan_digest || row.reviewed_answers_digest !== computeAnswersDigest(row.answers))) {
    throw new Error(`answer_set_not_reviewed: ${row.job_key}`);
  }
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
    scanDigest: row.scan_digest,
    answersDigest: computeAnswersDigest(row.answers),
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
      ra.unresolved_questions, ra.reviewed_at, ra.reviewed_scan_digest, ra.reviewed_answers_digest,
      ft.scan_metadata,
      j.job_url,
      cod.company_email,
      cod.last_name
    FROM public.resolved_answers ra
    JOIN public.oracle_jobs oj ON oj.job_key = ra.job_key AND LOWER(oj.applywizz_id) = LOWER(ra.applywizz_id)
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
 * Loads eligible `unresolved = 0` rows from `public.resolved_answers`
 * within a `job_<N>..job_<M>` range. Skips stale-digest or missing-email rows cleanly.
 *
 * @param {any} dbClient
 * @param {string} rangeStr
 * @returns {Promise<FillQueueItem[]>}
 */
export async function getFillJobsByRange(dbClient, rangeStr) {
  if (!dbClient) throw new Error('dbClient is required');
  const { startNum, endNum } = parseJobKeyRange(rangeStr);

  const res = await dbClient.query(`
    SELECT
      ra.id, ra.job_key, ra.applywizz_id, ra.scan_digest, ra.answers, ra.status,
      ra.unresolved_questions, ra.reviewed_at, ra.reviewed_scan_digest, ra.reviewed_answers_digest,
      ft.scan_metadata,
      j.job_url,
      cod.company_email,
      cod.last_name
    FROM public.resolved_answers ra
    JOIN public.form_templates ft ON ft.job_key = ra.job_key
    JOIN public.jobs j ON j.job_key = ra.job_key
    JOIN public.client_onboarding_details cod ON LOWER(cod.applywizz_id) = LOWER(ra.applywizz_id)
    LEFT JOIN LATERAL (
      SELECT fri.error_code FROM public.fill_run_items fri
      WHERE fri.job_key = ra.job_key AND LOWER(fri.applywizz_id) = LOWER(ra.applywizz_id)
      ORDER BY fri.finished_at DESC NULLS LAST, fri.id DESC LIMIT 1
    ) latest_fill ON true
    WHERE ra.status IN ('ready', 'filled', 'blocked')
      AND latest_fill.error_code IS DISTINCT FROM 'already_applied'
      AND jsonb_array_length(COALESCE(ra.unresolved_questions, '[]'::jsonb)) = 0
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
 * @param {{ runId: string, mode: string, argsSummary?: string, workersCount: number, totalJobs: number, dashboardRunId?:string|null }} run
 */
export async function createFillRun(dbClient, run) {
  if (!dbClient) throw new Error('dbClient is required');
  await dbClient.query(`
    INSERT INTO public.fill_runs (run_id, dashboard_run_id, mode, args_summary, workers_count, total_jobs, status, started_at)
    VALUES ($1, $2, $3, $4, $5, $6, 'running', now())
  `, [run.runId, run.dashboardRunId || null, run.mode, run.argsSummary || null, run.workersCount, run.totalJobs]);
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
 *   submissionOutcome?: string | null,
 *   submissionUrl?: string | null,
 *   submissionReason?: string | null,
 * }} item
 */
export async function recordFillRunItem(dbClient, item) {
  if (!dbClient) throw new Error('dbClient is required');
  await dbClient.query(`
    INSERT INTO public.fill_run_items (
      run_id, resolved_answer_id, job_key, applywizz_id, job_url, tenant_host,
      worker_index, status, filled_count, prefilled_count, skipped_count, unmapped_count,
      failing_question_key, failing_stage, error_code, error_message,
      report_path, captures_dir, duration_ms, started_at, finished_at,
      submission_outcome, submission_url, submission_reason
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24)
  `, [
    item.runId,
    item.resolvedAnswerId || null,
    item.jobKey || null,
    item.applywizzId,
    safeSubmissionUrl(item.jobUrl),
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
    item.submissionOutcome || null, item.submissionUrl || null, item.submissionReason || null,
  ]);
}

/** Reject a repeat only when Submit was already clicked (or outcome is submitted/success/unknown). @param {any} dbClient @param {{jobKey:string,applywizzId:string}} pair */
export async function assertNoSubmissionAttempt(dbClient, pair) {
  const prior = await dbClient.query(`
    SELECT 1 FROM public.submission_attempts
    WHERE job_key=$1 AND LOWER(applywizz_id)=LOWER($2)
      AND retry_authorized_at IS NULL
      AND (clicked_at IS NOT NULL OR submission_outcome IN ('submitted','success','unknown'))
    LIMIT 1
  `, [pair.jobKey, pair.applywizzId]);
  if (prior.rows.length) throw new Error('submission_attempt_exists');
}

/** Remove query, fragment, and credentials before a URL is stored in submission history. @param {string} value */
export function safeSubmissionUrl(value) {
  try {
    const url = new globalThis.URL(value);
    url.username = '';
    url.password = '';
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch { return ''; }
}

/** Persist the pre-click state only if the linked pair and scan snapshot are still current. @param {any} dbClient @param {{runId:string,resolvedAnswerId:string,expectedScanDigest:string,expectedAnswersDigest:string,jobKey:string,applywizzId:string,postingUrl:string,captureRef:string|null}} attempt */
export async function createSubmissionAttempt(dbClient, attempt) {
  if (!dbClient) throw new Error('dbClient is required');
  const current = await dbClient.query(`
    SELECT ra.status,ra.scan_digest,ra.answers,ra.unresolved_questions,ra.reviewed_at,ra.reviewed_scan_digest,
      ra.reviewed_answers_digest,ft.scan_metadata
    FROM public.resolved_answers ra
    JOIN public.oracle_jobs oj ON oj.job_key=ra.job_key AND LOWER(oj.applywizz_id)=LOWER(ra.applywizz_id)
    JOIN public.form_templates ft ON ft.job_key=ra.job_key
    WHERE ra.id=$1 AND ra.job_key=$2 AND LOWER(ra.applywizz_id)=LOWER($3)
    LIMIT 1
  `, [attempt.resolvedAnswerId, attempt.jobKey, attempt.applywizzId]);
  const row = current.rows[0];
  const unresolvedCount = Array.isArray(row?.unresolved_questions) ? row.unresolved_questions.length : 0;
  const reviewInvalid = Boolean(row?.reviewed_at && (row.reviewed_scan_digest !== row.scan_digest || row.reviewed_answers_digest !== computeAnswersDigest(row.answers)));
  if (!row || !['ready', 'filled', 'blocked'].includes(row.status) || unresolvedCount > 0 || reviewInvalid ||
      row.scan_digest !== attempt.expectedScanDigest ||
      computeScanDigest(row.scan_metadata) !== row.scan_digest ||
      computeAnswersDigest(row.answers) !== attempt.expectedAnswersDigest) {
    throw new Error('submission_eligibility_changed');
  }
  await dbClient.query(`
    UPDATE public.submission_attempts
    SET submission_outcome='failed',
        reason_code=COALESCE(reason_code,'pre_click_aborted'),
        retry_authorized_at=now(),
        retry_reason='pre_click_retry'
    WHERE job_key=$1 AND LOWER(applywizz_id)=LOWER($2)
      AND clicked_at IS NULL
      AND submission_outcome IN ('submitting','failed')
      AND retry_authorized_at IS NULL
  `, [attempt.jobKey, attempt.applywizzId]);
  const id = randomUUID();
  await dbClient.query(`
    INSERT INTO public.submission_attempts
      (id,fill_run_id,job_key,applywizz_id,posting_url,submission_outcome,pre_submit_capture_ref)
    VALUES ($1,$2,$3,$4,$5,'submitting',$6)
  `, [id, attempt.runId, attempt.jobKey, attempt.applywizzId, safeSubmissionUrl(attempt.postingUrl), attempt.captureRef]);
  return id;
}

/** Record that the browser clicked Submit; a click alone does not prove success. @param {any} dbClient @param {string} id @param {{resultUrl:string}} result */
export async function markSubmissionClicked(dbClient, id, result) {
  await dbClient.query(`
    UPDATE public.submission_attempts
    SET submission_outcome='submitted', clicked_at=now(), result_url=$2
    WHERE id=$1 AND submission_outcome='submitting'
  `, [id, safeSubmissionUrl(result.resultUrl)]);
}

/** Record the observed post-click result. @param {any} dbClient @param {string} id @param {{outcome:'success'|'failed'|'unknown',resultUrl:string,reasonCode:string|null,captureRef:string|null}} result */
export async function finishSubmissionAttempt(dbClient, id, result) {
  await dbClient.query(`
    UPDATE public.submission_attempts
    SET submission_outcome=$2, result_url=$3, reason_code=$4, result_capture_ref=$5, finished_at=now()
    WHERE id=$1 AND submission_outcome IN ('submitting','submitted')
  `, [id, result.outcome, safeSubmissionUrl(result.resultUrl), result.reasonCode, result.captureRef]);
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

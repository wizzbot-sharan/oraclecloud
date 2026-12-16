// Status: DRAFT
/* global fetch, URL */
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { basename } from 'node:path';
import { getJobsByRange, getUnscannedJobs, getUrlByJobKey } from '../jobs/job-sync.mjs';
import { getLinkedPairsForResolution } from '../resolution/batch-resolver.mjs';
import { getFillJobByClientAndKey, getFillJobsByRange, assertNoSubmissionAttempt } from '../oracle/fill-db.mjs';

const COMMANDS = new Set(['sync_clients', 'parse_resumes', 'sync_jobs', 'scan', 'resolve', 'scan_resolve', 'fill', 'submit']);
/** @type {Record<string, string[]>} */
const MODES = {
  sync_clients: ['all', 'limit'], parse_resumes: ['client', 'unparsed', 'all'], sync_jobs: ['all', 'limit'],
  scan: ['job_key', 'range', 'unscanned'], resolve: ['job_key', 'range', 'client', 'all_pending'],
  scan_resolve: ['job_key', 'range', 'unscanned'], fill: ['pair', 'range'], submit: ['pair'],
};

/** @typedef {{mode:string,value?:string,clientId?:string,limit?:number}} CommandScope */
/** @typedef {{jobKey?:string,applywizzId?:string,jobUrl?:string}} CommandTarget */
/** @typedef {{command:string,scope:CommandScope,targets:CommandTarget[],count:number}} CommandPreview */

/** @param {string} command @param {CommandScope} scope */
export function validateCommandScope(command, scope) {
  if (!COMMANDS.has(command) || !MODES[command]?.includes(scope?.mode)) throw new Error('invalid_command_scope');
  if (command === 'submit' && process.env.DRY_FILL !== 'false') throw new Error('submission_disabled_by_dry_fill');
  if (['job_key', 'client', 'pair'].includes(scope.mode) && !String(scope.value || '').trim()) throw new Error('target_required');
  if (scope.mode === 'pair' && !String(scope.clientId || '').trim()) throw new Error('client_required');
  if (scope.mode === 'job_key' || scope.mode === 'pair') {
    if (!/^job_\d+$/.test(scope.value || '')) throw new Error('invalid_job_key');
  }
  if (scope.mode === 'range' && !/^job_\d+\.\.job_\d+$/.test(scope.value || '')) throw new Error('invalid_job_range');
  if (command === 'fill' && process.env.DRY_FILL === 'false' && scope.mode !== 'pair') throw new Error('live_submission_requires_single_pair');
  if (scope.mode === 'limit' && scope.limit === undefined) throw new Error('invalid_limit');
  if (scope.mode === 'limit' || scope.mode === 'unscanned') {
    if (scope.limit !== undefined && (!Number.isInteger(scope.limit) || scope.limit < 1 || scope.limit > 200)) throw new Error('invalid_limit');
  }
  return { mode: scope.mode, ...(scope.value ? { value: scope.value.trim() } : {}), ...(scope.clientId ? { clientId: scope.clientId.trim() } : {}), ...(scope.limit ? { limit: scope.limit } : {}) };
}

/** Read-only target preview. Identifiers only; no client records or answers.
 * @param {any} db @param {string} command @param {CommandScope} input
 * @returns {Promise<CommandPreview>}
 */
export async function previewCommand(db, command, input) {
  const scope = validateCommandScope(command, input);
  /** @type {CommandTarget[]} */
  let targets = [];
  if (command === 'sync_clients') {
    const response = await fetch(process.env.ACTIVE_CLIENTS_API_URL || '');
    if (!response.ok) throw new Error('active_clients_unavailable');
    const body = await response.json();
    const ids = Array.isArray(body.applywizz_ids) ? body.applywizz_ids : [];
    targets = ids.slice(0, scope.mode === 'limit' ? scope.limit : undefined).map((/** @type {unknown} */ id) => ({ applywizzId: String(id) }));
  } else if (command === 'parse_resumes') {
    const result = await db.query(`SELECT cod.applywizz_id, rp.applywizz_id AS parsed_id FROM public.client_onboarding_details cod LEFT JOIN public.resume_parsed rp ON LOWER(rp.applywizz_id)=LOWER(cod.applywizz_id) ORDER BY cod.applywizz_id`);
    targets = result.rows.filter((/** @type {any} */ row) => scope.mode === 'all' || (scope.mode === 'unparsed' && !row.parsed_id) || (scope.mode === 'client' && row.applywizz_id.toLowerCase() === (scope.value || '').toLowerCase())).map((/** @type {any} */ row) => ({ applywizzId: row.applywizz_id }));
  } else if (command === 'sync_jobs') {
    const result = await db.query('SELECT job_url FROM public.oracle_jobs WHERE job_key IS NULL ORDER BY id ASC');
    targets = result.rows.slice(0, scope.mode === 'limit' ? scope.limit : undefined).map((/** @type {any} */ row) => ({ jobUrl: row.job_url }));
  } else if (command === 'scan' || command === 'scan_resolve') {
    if (scope.mode === 'job_key') {
      const url = await getUrlByJobKey(db, scope.value || '');
      targets = url ? [{ jobKey: scope.value }] : [];
    } else {
      targets = scope.mode === 'range' ? await getJobsByRange(db, scope.value || '') : await getUnscannedJobs(db, { limit: scope.limit });
      targets = targets.map(item => ({ jobKey: item.jobKey }));
    }
  } else if (command === 'resolve') {
    /** @type {any} */
    const opts = scope.mode === 'job_key' ? { mode: 'job_key', jobKey: scope.value } : scope.mode === 'range' ? { mode: 'range', range: scope.value } : scope.mode === 'client' ? { mode: 'client', clientId: scope.value } : { mode: 'all_pending' };
    targets = (await getLinkedPairsForResolution(db, opts)).map(item => ({ jobKey: item.jobKey, applywizzId: item.applywizzId }));
  } else if (command === 'fill' || command === 'submit') {
    if (scope.mode === 'pair') {
      try {
        const item = await getFillJobByClientAndKey(db, { applywizzId: scope.clientId || '', jobKey: scope.value });
        if (command === 'submit') {
          await assertNoSubmissionAttempt(db, item);
        }
        targets = [{ jobKey: item.jobKey, applywizzId: item.applywizzId }];
      } catch (error) {
        if (error instanceof Error && error.message === 'submission_attempt_exists') throw error;
        targets = [];
      }
    } else targets = (await getFillJobsByRange(db, scope.value || '')).map(item => ({ jobKey: item.jobKey, applywizzId: item.applywizzId }));
  }
  return { command, scope, targets, count: targets.length };
}

/** Map validated scope to fixed CLI arguments.
 * @param {string} command @param {CommandScope} scope
 */
export function commandArgs(command, scope) {
  const target = scope.mode === 'pair' ? ['--client', scope.clientId, '--job-key', scope.value] :
    scope.mode === 'job_key' ? ['--job-key', scope.value] :
    scope.mode === 'range' ? ['--range', scope.value] :
    scope.mode === 'client' ? ['--client', scope.value] :
    scope.mode === 'unscanned' ? ['--unscanned', ...(scope.limit ? ['--limit', String(scope.limit)] : [])] :
    scope.mode === 'all_pending' ? ['--all-pending'] :
    scope.mode === 'unparsed' ? ['--unparsed'] :
    scope.mode === 'limit' ? ['--limit', String(scope.limit)] :
    scope.mode === 'all' && command === 'parse_resumes' ? ['--all'] : [];
  /** @type {Record<string,string>} */
  const scripts = {
    sync_clients: 'scripts/sync-clients.mjs', parse_resumes: 'scripts/parse-resumes.mjs', sync_jobs: 'scripts/sync-jobs.mjs',
    scan: 'scripts/oracle-scan-cli.mjs', scan_resolve: 'scripts/oracle-scan-cli.mjs',
    resolve: 'scripts/resolve-cli.mjs', fill: 'scripts/oracle-fill-cli.mjs', submit: 'scripts/oracle-fill-cli.mjs',
  };
  const script = scripts[command];
  return [script, ...target, ...(command === 'scan_resolve' ? ['--resolve'] : []), ...(command === 'submit' ? ['--submit'] : [])].filter((/** @type {string | undefined} */ item) => item !== undefined);
}

/** @param {CommandTarget} target */
function safeTargetRef(target) {
  if (target.jobKey || target.applywizzId) return target.jobKey || target.applywizzId;
  if (target.jobUrl) {
    try { const url = new URL(target.jobUrl); return `${url.hostname}${url.pathname}`; } catch { return 'invalid_job_url'; }
  }
  return null;
}

/** @param {any} db @param {CommandPreview} preview @param {{spawnImpl?:(exec:string,args:string[],opts:any)=>any, cwd?:string}} [options] */
export async function startDashboardRun(db, preview, options = {}) {
  if (!preview.count) throw new Error('no_targets');
  const id = randomUUID();
  const tx = typeof db.connect === 'function' ? await db.connect() : db;
  try {
    await tx.query('BEGIN');
    await tx.query(`INSERT INTO public.dashboard_runs (id, command, scope, status, total_items) VALUES ($1,$2,$3,'running',$4)`, [id, preview.command, JSON.stringify(preview.scope), preview.count]);
    for (const target of preview.targets) {
      await tx.query('INSERT INTO public.dashboard_run_items (run_id,job_key,applywizz_id,target_ref,status) VALUES ($1,$2,$3,$4,$5)', [id, target.jobKey || null, target.applywizzId || null, safeTargetRef(target), 'queued']);
    }
    await tx.query('COMMIT');
  } catch (error) {
    await tx.query('ROLLBACK').catch(() => {});
    if (/** @type {any} */ (error)?.code === '23505') throw new Error('run_already_active', { cause: error });
    throw error;
  } finally {
    if (tx !== db) tx.release();
  }
  const args = commandArgs(preview.command, preview.scope);
  if (['scan', 'scan_resolve', 'resolve', 'fill', 'submit'].includes(preview.command)) args.push('--dashboard-run-id', id);
  const child = (options.spawnImpl || spawn)(process.execPath, args, { cwd: options.cwd || process.cwd(), stdio: ['ignore', 'ignore', 'pipe'], shell: false });
  let stderrTail = '';
  if (child.stderr && typeof child.stderr.on === 'function') {
    child.stderr.on('data', (/** @type {Buffer | string} */ chunk) => {
      stderrTail = `${stderrTail}${String(chunk)}`.slice(-4096);
    });
  }
  let finished = false;
  const extractSafeErrorCode = () => {
    const match = stderrTail.match(/\b(?:Error|error|failed):[ \t]*(?=[a-z0-9_]*_)([a-z][a-z0-9_]{2,48})[ \t]*(?:\r?\n|$)/);
    return match?.[1] || 'command_failed';
  };
  const complete = (/** @type {boolean} */ ok) => { if (!finished) { finished = true; void finishRun(db, id, preview, ok, ok ? null : extractSafeErrorCode()); } };
  child.once('error', () => complete(false));
  child.once('exit', (/** @type {number | null} */ code) => complete(code === 0));
  return { id, status: 'running', count: preview.count };
}

/** Store safe result metadata; never persist child stdout/stderr. */
/** @param {any} db @param {string} id @param {CommandPreview} preview @param {boolean} succeeded @param {string | null} [failureCode] */
async function finishRun(db, id, preview, succeeded, failureCode = 'command_failed') {
  try {
    const itemIds = (await db.query('SELECT id FROM public.dashboard_run_items WHERE run_id=$1 ORDER BY id ASC', [id])).rows.map((/** @type {any} */ row) => row.id);
    let issueCount = 0;
    for (const [index, target] of preview.targets.entries()) {
      let status = succeeded ? 'completed' : 'failed';
      let errorCode = succeeded ? null : (failureCode || 'command_failed');
      let captureRef = null;
      let submissionOutcome = null;
      let submissionUrl = null;
      let submissionReason = null;
      let submissionPreCaptureRef = null;
      let submissionResultCaptureRef = null;
      if (['scan', 'scan_resolve'].includes(preview.command) && target.jobKey) {
        const result = await db.query('SELECT status, error_code FROM public.scan_run_items WHERE job_key=$1 AND run_id IN (SELECT id FROM public.pipeline_runs WHERE dashboard_run_id=$2 AND operation=$3) ORDER BY started_at DESC LIMIT 1', [target.jobKey, id, 'scan']);
        if (result.rows[0]) { status = result.rows[0].status; errorCode = result.rows[0].error_code; }
        else if (succeeded) { status = 'not_observed'; errorCode = 'missing_scan_result'; }
        if (preview.command === 'scan_resolve' && status === 'succeeded') {
          const coverage = await db.query(`SELECT COUNT(DISTINCT LOWER(oj.applywizz_id))::int AS linked_count,
            COUNT(DISTINCT CASE WHEN ra.id IS NOT NULL THEN LOWER(oj.applywizz_id) END)::int AS resolved_count
            FROM public.oracle_jobs oj LEFT JOIN public.resolved_answers ra
              ON ra.job_key=oj.job_key AND LOWER(ra.applywizz_id)=LOWER(oj.applywizz_id)
            WHERE oj.job_key=$1 AND oj.applywizz_id IS NOT NULL`, [target.jobKey]);
          if (Number(coverage.rows[0]?.linked_count || 0) > Number(coverage.rows[0]?.resolved_count || 0)) {
            status = 'partial_resolution'; errorCode = 'some_pairs_unresolved';
          }
        }
      } else if (preview.command === 'fill' && target.jobKey && target.applywizzId) {
        const result = await db.query('SELECT status, error_code, report_path FROM public.fill_run_items WHERE job_key=$1 AND LOWER(applywizz_id)=LOWER($2) AND run_id IN (SELECT id FROM public.pipeline_runs WHERE dashboard_run_id=$3 AND operation=$4) ORDER BY started_at DESC LIMIT 1', [target.jobKey, target.applywizzId, id, 'fill']);
        if (result.rows[0]) {
          status = result.rows[0].status; errorCode = result.rows[0].error_code;
          const name = basename(String(result.rows[0].report_path || ''));
          if (/^[0-9a-f-]{36}\.json$/i.test(name)) captureRef = name;
        }
        else if (succeeded) { status = 'not_observed'; errorCode = 'missing_fill_result'; }
      } else if (preview.command === 'submit' && target.jobKey && target.applywizzId) {
        const result = await db.query(`SELECT sa.submission_outcome,sa.result_url,sa.reason_code,sa.fill_run_id,
          sa.pre_submit_capture_ref,sa.result_capture_ref,fri.report_path FROM public.submission_attempts sa
          JOIN public.fill_runs fr ON fr.run_id=sa.fill_run_id
          LEFT JOIN public.fill_run_items fri ON fri.run_id=sa.fill_run_id AND fri.job_key=sa.job_key AND LOWER(fri.applywizz_id)=LOWER(sa.applywizz_id)
          WHERE sa.job_key=$1 AND LOWER(sa.applywizz_id)=LOWER($2) AND fr.dashboard_run_id=$3
          ORDER BY sa.started_at DESC LIMIT 1`, [target.jobKey, target.applywizzId, id]);
        const attempt = result.rows[0];
        if (attempt) {
          const outcome = attempt.submission_outcome;
          status = outcome === 'success' ? 'submitted_confirmed' : outcome === 'failed' ? 'submission_failed' : 'submission_unknown';
          errorCode = attempt.reason_code || (outcome === 'success' ? null : 'submission_outcome_requires_review');
          submissionOutcome = outcome;
          submissionUrl = attempt.result_url || null;
          submissionReason = attempt.reason_code || null;
          submissionPreCaptureRef = attempt.pre_submit_capture_ref || null;
          submissionResultCaptureRef = attempt.result_capture_ref || null;
          const name = basename(String(attempt.report_path || ''));
          if (/^[0-9a-f-]{36}\.json$/i.test(name)) captureRef = name;
        } else {
          const fillResult = await db.query(`SELECT status,error_code,report_path FROM public.fill_run_items
            WHERE job_key=$1 AND LOWER(applywizz_id)=LOWER($2)
            AND run_id IN (SELECT run_id FROM public.fill_runs WHERE dashboard_run_id=$3)
            ORDER BY started_at DESC LIMIT 1`, [target.jobKey, target.applywizzId, id]);
          if (fillResult.rows[0]) {
            status = fillResult.rows[0].status;
            errorCode = fillResult.rows[0].error_code;
            const name = basename(String(fillResult.rows[0].report_path || ''));
            if (/^[0-9a-f-]{36}\.json$/i.test(name)) captureRef = name;
          } else if (succeeded) { status = 'not_observed'; errorCode = 'missing_submission_result'; }
        }
      } else if (preview.command === 'resolve' && target.jobKey && target.applywizzId) {
        const result = await db.query("SELECT status FROM public.pipeline_events WHERE job_key=$1 AND LOWER(applywizz_id)=LOWER($2) AND stage='answer_save' AND run_id IN (SELECT id FROM public.pipeline_runs WHERE dashboard_run_id=$3 AND operation=$4) ORDER BY id DESC LIMIT 1", [target.jobKey, target.applywizzId, id, 'resolve']);
        if (result.rows[0]) status = result.rows[0].status;
        else if (succeeded) { status = 'not_observed'; errorCode = 'missing_resolution_result'; }
      } else if (preview.command === 'sync_clients' && target.applywizzId) {
        const result = await db.query('SELECT 1 FROM public.client_onboarding_details WHERE LOWER(applywizz_id)=LOWER($1) AND synced_at >= (SELECT started_at FROM public.dashboard_runs WHERE id=$2) LIMIT 1', [target.applywizzId, id]);
        if (!result.rows[0] && succeeded) { status = 'not_observed'; errorCode = 'missing_sync_result'; }
      } else if (preview.command === 'parse_resumes' && target.applywizzId) {
        const result = await db.query('SELECT 1 FROM public.resume_parsed WHERE LOWER(applywizz_id)=LOWER($1) AND updated_at >= (SELECT started_at FROM public.dashboard_runs WHERE id=$2) LIMIT 1', [target.applywizzId, id]);
        if (!result.rows[0] && succeeded) { status = 'not_observed'; errorCode = 'missing_parse_result'; }
      } else if (preview.command === 'sync_jobs' && target.jobUrl) {
        const result = await db.query('SELECT job_key FROM public.oracle_jobs WHERE job_url=$1 AND job_key IS NOT NULL LIMIT 1', [target.jobUrl]);
        if (!result.rows[0] && succeeded) { status = 'not_observed'; errorCode = 'missing_job_sync_result'; }
      }
      if (!['completed', 'succeeded', 'ready', 'submit_visible', 'submitted_confirmed'].includes(status)) issueCount += 1;
      await db.query(`UPDATE public.dashboard_run_items SET status=$2,error_code=$3,capture_ref=$4,
        submission_outcome=$5,submission_url=$6,submission_reason=$7,
        submission_pre_capture_ref=$8,submission_result_capture_ref=$9,finished_at=now() WHERE id=$1`,
      [itemIds[index], status, errorCode, captureRef, submissionOutcome || null, submissionUrl || null, submissionReason || null, submissionPreCaptureRef, submissionResultCaptureRef]);
    }
    await db.query('UPDATE public.dashboard_runs SET status=$2,error_code=$3,finished_at=now() WHERE id=$1', [id, !succeeded ? 'failed' : issueCount ? 'partial' : 'completed', !succeeded ? (failureCode || 'command_failed') : issueCount ? 'item_attention_required' : null]);
  } catch {
    await db.query("UPDATE public.dashboard_runs SET status='failed',error_code='history_write_failed',finished_at=now() WHERE id=$1", [id]).catch(() => {});
  }
}

/** @param {any} db @param {string | undefined} date */
export async function listDashboardRuns(db, date) {
  const result = await db.query(`SELECT id,command,scope,status,total_items,started_at,finished_at,error_code
    FROM public.dashboard_runs WHERE ($1::date IS NULL OR (started_at >= $1::date AND started_at < $1::date + INTERVAL '1 day'))
    ORDER BY started_at DESC LIMIT 100`, [date || null]);
  return result.rows;
}

/** @param {any} db @param {string} id */
export async function listDashboardRunItems(db, id) {
  const result = await db.query('SELECT id,job_key,applywizz_id,target_ref,status,error_code,capture_ref,submission_outcome,submission_url,submission_reason,submission_pre_capture_ref,submission_result_capture_ref,finished_at FROM public.dashboard_run_items WHERE run_id=$1 ORDER BY id ASC', [id]);
  return result.rows;
}

/** Mark an orphaned local child run after the viewer process restarts. @param {any} db */
export async function recoverInterruptedDashboardRuns(db) {
  await db.query("UPDATE public.dashboard_runs SET status='interrupted',error_code='viewer_restarted',finished_at=now() WHERE status='running'");
  await db.query(`UPDATE public.submission_attempts sa SET submission_outcome='unknown',
    reason_code='submission_interrupted_requires_review',finished_at=now()
    FROM public.fill_runs fr JOIN public.dashboard_runs dr ON dr.id=fr.dashboard_run_id
    WHERE sa.fill_run_id=fr.run_id AND sa.submission_outcome IN ('submitting','submitted')
      AND dr.status='interrupted' AND dr.error_code='viewer_restarted'`);
  await db.query("UPDATE public.dashboard_run_items SET status='interrupted',error_code='viewer_restarted',finished_at=now() WHERE status='queued' AND run_id IN (SELECT id FROM public.dashboard_runs WHERE status='interrupted' AND error_code='viewer_restarted')");
  await db.query(`UPDATE public.dashboard_run_items dri SET
    submission_outcome=sa.submission_outcome, submission_url=sa.result_url,
    submission_reason=COALESCE(sa.reason_code,'submission_interrupted_requires_review'),
    submission_pre_capture_ref=sa.pre_submit_capture_ref,
    submission_result_capture_ref=sa.result_capture_ref,
    status=CASE sa.submission_outcome WHEN 'success' THEN 'submitted_confirmed' WHEN 'failed' THEN 'submission_failed' ELSE 'submission_unknown' END,
    error_code=CASE WHEN sa.submission_outcome IN ('success','failed') THEN sa.reason_code ELSE 'submission_interrupted_requires_review' END,
    finished_at=COALESCE(dri.finished_at,now())
    FROM public.fill_runs fr JOIN public.submission_attempts sa ON sa.fill_run_id=fr.run_id
    WHERE fr.dashboard_run_id=dri.run_id AND dri.job_key=sa.job_key AND LOWER(dri.applywizz_id)=LOWER(sa.applywizz_id)
      AND EXISTS (SELECT 1 FROM public.dashboard_runs dr WHERE dr.id=dri.run_id AND dr.status='interrupted')`);
}

/** Mark orphaned `running` dashboard runs and queued/running items as failed on server startup. @param {any} db */
export async function recoverStaleDashboardRuns(db) {
  const runsResult = await db.query(
    `UPDATE public.dashboard_runs
     SET status='failed', error_code='server_restarted', finished_at=now()
     WHERE status='running'
     RETURNING id`,
  );
  const runIds = (runsResult?.rows || []).map((/** @type {any} */ row) => row.id).filter(Boolean);
  if (runIds.length > 0) {
    await db.query(
      `UPDATE public.dashboard_run_items
       SET status='failed', error_code='server_restarted', finished_at=COALESCE(finished_at, now())
       WHERE run_id = ANY($1::uuid[]) AND status IN ('queued', 'running')`,
      [runIds],
    );
  }
  return runIds.length;
}

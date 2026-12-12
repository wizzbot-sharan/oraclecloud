// Status: DRAFT
/* global document, AbortController */
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { startPipelineRun, appendPipelineEvent, finishPipelineRun, failPipelineRunIfRunning } from '../src/dashboard/pipeline-activity.mjs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline/promises';
import { createStealthContext, humanClick, parseProxyUrls, selectProxyForKey } from '../src/oracle/browser-factory.mjs';
import { loginPhase, checkAlreadyApplied } from '../src/oracle/login-phase.mjs';
import { dryRunFillCurrentSection } from '../src/oracle/fill-phase.mjs';
import { safeFillDiagnostic } from '../src/oracle/fill-diagnostics.mjs';
import { extractVisibleFields } from '../src/oracle/scan-phase.mjs';
import { createTestAnswerStore, postingKeyFromUrl } from '../src/oracle/test-answer-store.mjs';
import { downloadTestFile } from '../src/oracle/test-file-download.mjs';
import {
  getFillJobByClientAndKey,
  getFillJobsByRange,
  updateResolvedAnswerStatus,
  createFillRun,
  recordFillRunItem,
  finishFillRun,
  createSubmissionAttempt,
  markSubmissionClicked,
  finishSubmissionAttempt,
  safeSubmissionUrl,
  assertNoSubmissionAttempt,
} from '../src/oracle/fill-db.mjs';
import { interleaveByClientAndTenant, runFillQueue } from '../src/oracle/fill-queue.mjs';

try { process.loadEnvFile('.env'); } catch { /* optional local environment */ }

/**
 * Returns a sanitized per-client `storageState` JSON path (~10-50 KB per client).
 * @param {string} clientId
 * @param {string} [rootDir]
 * @returns {string}
 */
export function clientStorageStatePath(clientId, rootDir = process.cwd()) {
  const safe = String(clientId || 'default').replace(/[^A-Za-z0-9_-]/g, '_');
  return join(rootDir, '.diagnostics', 'profiles', 'clients', `${safe}.json`);
}

/**
 * Parses CLI arguments for all 3 fill modes:
 * 1. `--answer-set <uuid> --url <url>` (single URL with TEST_EMAIL / local store)
 * 2. `--client <applywizz_id> (--job-key <key> | --url <url>)` (single DB-backed fill)
 * 3. `--range <job_a..job_b>` (multi-worker DB-backed fill queue)
 *
 * @param {string[]} args
 */
export function parseFillCliArgs(args) {
  const flagValue = (/** @type {string} */ flag) => {
    const idx = args.indexOf(flag);
    return idx !== -1 && idx + 1 < args.length ? args[idx + 1] : undefined;
  };

  const answerSetId = flagValue('--answer-set');
  const url = flagValue('--url');
  const clientId = flagValue('--client');
  const jobKey = flagValue('--job-key');
  const range = flagValue('--range');
  const submit = args.includes('--submit');
  const dashboardRunId = flagValue('--dashboard-run-id');
  const workersRaw = flagValue('--workers');

  /** @type {'answer_set' | 'client_job' | 'range' | null} */
  let mode = null;
  if (answerSetId && url) mode = 'answer_set';
  else if (range) mode = 'range';
  else if (clientId && (jobKey || url)) mode = 'client_job';

  if (!mode) {
    throw new Error('usage_fill_target_required');
  }
  const dryFill = process.env.DRY_FILL !== 'false';
  if (submit && dryFill) throw new Error('submission_disabled_by_dry_fill');
  if (!dryFill && (!submit || mode !== 'client_job')) throw new Error('live_submission_requires_single_pair');
  if (dashboardRunId && !/^[0-9a-f-]{36}$/i.test(dashboardRunId)) throw new Error('invalid_dashboard_run_id');

  const defaultWorkers = mode === 'range' ? 3 : 1;
  const parsedWorkers = workersRaw ? Number.parseInt(workersRaw, 10) : defaultWorkers;
  const workers = Number.isFinite(parsedWorkers) && parsedWorkers >= 1 ? parsedWorkers : defaultWorkers;

  return {
    mode,
    answerSetId,
    url,
    clientId,
    jobKey,
    range,
    workers,
    headed: args.includes('--headed'),
    force: args.includes('--force'),
    dryRun: args.includes('--dry-run'),
    submit,
    dashboardRunId,
  };
}

/** Fill known pages and stop at Submit unless explicitly enabled for one approved pair.
 * @param {import('playwright').Page} page
 * @param {any} scanMap
 * @param {any} answerSet
 * @param {{resolveFile:(ref:string)=>Promise<any>,saveCapture:(page:import('playwright').Page)=>Promise<string>}} store
 * @param {{sectionWaitMs?:number,humanPace?:boolean,submit?:boolean,wait?:(ms:number)=>Promise<void>,shouldAbort?:()=>boolean,recordCheckpoint?:(value:any)=>void,onSubmissionStarted?:(event:{captureRef:string|null})=>Promise<string>,onSubmissionClicked?:(event:{resultUrl:string},attemptId:string)=>Promise<void>,onSubmissionFinished?:(event:{outcome:'success'|'failed'|'unknown',resultUrl:string,reasonCode:string|null,captureRef:string|null},attemptId:string)=>Promise<void>}} [options]
 */
export async function runDryRunOnPage(page, scanMap, answerSet, store, options = {}) {
  const sectionWaitMs = options.sectionWaitMs ?? 800;
  const humanPace = Boolean(options.humanPace);
  /** @type {{answerSetId:string, postingKey:string, status:string, sections:any[], error:string|null, submission?:{outcome:string,clickedAt:string|null,resultUrl:string,reasonCode:string|null,capture:string|null}}} */
  const report = { answerSetId: answerSet.answerSetId, postingKey: answerSet.postingKey, status: 'started', sections: [], error: null };
  for (const [index, section] of scanMap.sections.entries()) {
    options.recordCheckpoint?.({ failureSite: 'fill.unknown', sectionKey: section.key });
    /** @type {{key:string, filledKeys:string[], prefilledKeys:string[], skippedKeys:string[], unmappedLive:string[], capture:string|null, status:string, diagnostic?:any, failure?:{questionKey:string,controlType:string,stage:string,completedKeys:string[]}}} */
    const sectionReport = { key: section.key, filledKeys: [], prefilledKeys: [], skippedKeys: [], unmappedLive: [], capture: null, status: 'started' };
    report.sections.push(sectionReport);
    try {
      await checkAlreadyApplied(page);
      const answers = answerSet.answers.filter((/** @type {any} */ answer) => [
        ...(section.fields || []),
        ...(section.conditionalBranches || []).flatMap((/** @type {any} */ branch) => branch.revealedFields || []),
        ...(section.repeatableGroups || []).flatMap((/** @type {any} */ group) => group.subFields || []),
      ].some((/** @type {any} */ field) => field.key === answer.questionKey));
      options.recordCheckpoint?.({ failureSite: 'fill.match.saved_to_live', sectionKey: section.key });
      const result = await dryRunFillCurrentSection(page, section, answers, { resolveFile: ref => store.resolveFile(ref), humanPace, captureFailure: () => store.saveCapture(page), recordCheckpoint: options.recordCheckpoint });
      sectionReport.filledKeys = result.filledKeys;
      sectionReport.prefilledKeys = result.prefilledKeys || [];
      sectionReport.skippedKeys = result.skippedKeys;
      sectionReport.unmappedLive = result.unmappedLive;
      sectionReport.capture = await store.saveCapture(page);
      options.recordCheckpoint?.({ failureSite: 'fill.unknown', sectionKey: section.key, captureRef: sectionReport.capture });
      const submit = page.getByRole('button', { name: /^submit( application)?$/i }).filter({ visible: true });
      if (await submit.count()) {
        const onSubmissionStarted = options.onSubmissionStarted;
        const onSubmissionClicked = options.onSubmissionClicked;
        const onSubmissionFinished = options.onSubmissionFinished;
        if (options.submit && process.env.DRY_FILL === 'false') {
          if (index !== scanMap.sections.length - 1 || await submit.count() !== 1 || !await submit.first().isEnabled()) {
            sectionReport.status = 'blocked';
            report.status = 'blocked';
            report.error = 'submission_form_mismatch';
            sectionReport.capture = sectionReport.capture || await store.saveCapture(page).catch(() => null);
            break;
          }
          if (!onSubmissionStarted || !onSubmissionClicked || !onSubmissionFinished) {
            sectionReport.status = 'blocked';
            report.status = 'blocked';
            report.error = 'submission_log_unavailable';
            sectionReport.capture = sectionReport.capture || await store.saveCapture(page).catch(() => null);
            break;
          }
        }
        sectionReport.status = 'submit_visible';
        report.status = 'submit_visible';
        if (options.submit && process.env.DRY_FILL === 'false') {
          report.submission = { outcome: 'unknown', clickedAt: null, resultUrl: safeSubmissionUrl(page.url()), reasonCode: null, capture: null };
          let clickAttempted = false;
          let attemptId = '';
          try {
            attemptId = await onSubmissionStarted?.({ captureRef: sectionReport.capture }) || '';
            if (!attemptId) throw new Error('submission_log_unavailable');
            if (options.shouldAbort?.()) throw new Error('submission_aborted_before_click');
            await (options.wait ? options.wait(5000) : page.waitForTimeout(5000));
            if (options.shouldAbort?.()) throw new Error('submission_aborted_before_click');
            if (await submit.count() !== 1 || !await submit.first().isEnabled()) throw new Error('submit_control_changed_before_click');
            clickAttempted = true;
            await submit.first().click({ timeout: 10000 });
            report.submission.clickedAt = new Date().toISOString();
            await onSubmissionClicked?.({ resultUrl: safeSubmissionUrl(page.url()) }, attemptId);
            await (options.wait ? options.wait(10000) : page.waitForTimeout(10000));
            report.submission.resultUrl = safeSubmissionUrl(page.url());
            report.submission.capture = await store.saveCapture(page);
            if (await page.getByText(/unable to submit|could not submit|application cannot be submitted|please correct the following/i).first().isVisible().catch(() => false)) {
              report.submission.outcome = 'failed'; report.submission.reasonCode = 'oracle_submission_rejected'; report.status = 'submission_failed';
            } else if (await page.getByText(/application (has been )?submitted(?: successfully)?|thank you for applying/i).first().isVisible().catch(() => false)) {
              report.submission.outcome = 'confirmed'; report.status = 'submitted_confirmed';
            } else { report.submission.reasonCode = 'confirmation_not_detected'; report.status = 'submission_unknown'; }
          } catch (error) {
            const safeCode = error instanceof Error && /^[a-z_]+$/.test(error.message) ? error.message : 'submit_control_changed_before_click';
            report.submission.reasonCode = clickAttempted ? 'submission_result_unknown' : attemptId ? safeCode : 'submission_not_started';
            report.status = clickAttempted || attemptId ? 'submission_unknown' : 'blocked';
            if (!clickAttempted && !attemptId) report.error = 'submission_not_started';
            report.submission.resultUrl = safeSubmissionUrl(page.url());
            report.submission.capture = await store.saveCapture(page).catch(() => null);
          } finally {
            if (attemptId) {
              const outcome = report.submission.outcome === 'confirmed' ? 'success' : report.submission.outcome;
              try {
                await onSubmissionFinished?.({
                  outcome: outcome === 'failed' ? 'failed' : outcome === 'success' ? 'success' : 'unknown',
                  resultUrl: report.submission.resultUrl,
                  reasonCode: report.submission.reasonCode,
                  captureRef: report.submission.capture,
                }, attemptId);
              } catch {
                report.submission.outcome = 'unknown';
                report.submission.reasonCode = 'submission_outcome_log_failed';
                report.status = 'submission_unknown';
              }
            }
          }
        }
        break;
      }
      if (index === scanMap.sections.length - 1) throw new Error('scan_ended_before_submit');
      const next = page.getByRole('button', { name: /^next$/i }).filter({ visible: true });
      if (await next.count() !== 1) throw new Error('next_missing');
      if (!await next.isEnabled()) throw new Error('oracle_validation_blocked');
      const beforeUrl = page.url();
      const beforeFields = (await extractVisibleFields(page)).map(field => `${field.label}:${field.type}`).join('|');
      if (humanPace) await humanClick(page, next);
      else await next.click();
      if (sectionWaitMs >= 1000) console.log(`Advancing to section ${index + 2}. Waiting ${Math.round(sectionWaitMs / 1000)}s for page hydration...`);
      await page.waitForTimeout(sectionWaitMs);
      const currentTitle = await page.evaluate(() => (document.querySelector('main h1, main h2, .apply-flow-section h2, .apply-flow-section h3')?.textContent || document.title).trim());
      const afterFields = (await extractVisibleFields(page)).map(field => `${field.label}:${field.type}`).join('|');
      if (currentTitle === section.sectionTitle && beforeUrl === page.url() && beforeFields === afterFields) throw new Error('oracle_validation_blocked');
      sectionReport.status = 'next_complete';
    } catch (error) {
      sectionReport.status = 'blocked';
      if (!sectionReport.capture) sectionReport.capture = await store.saveCapture(page).catch(() => null);
      const code = error instanceof Error ? error.message : 'fill_failed';
      console.error(`[DRY-RUN BLOCKED] ${section.key}: ${/^[a-z_]+$/.test(code) ? code : 'fill_failed'}`);
      report.error = /^[a-z_]+$/.test(code) ? code : 'fill_failed';
      if (report.error === 'already_applied') sectionReport.diagnostic = safeFillDiagnostic({ code: report.error, phase: 'login', failureSite: 'login.already_applied', sectionKey: section.key, captureRef: sectionReport.capture });
      if (error && typeof error === 'object' && 'failure' in error) {
        const failure = error.failure;
        if (failure && typeof failure === 'object' && 'questionKey' in failure && 'controlType' in failure && 'stage' in failure && 'completedKeys' in failure) {
          sectionReport.failure = /** @type {any} */ (failure);
          sectionReport.filledKeys = /** @type {any} */ (failure).completedKeys;
          sectionReport.diagnostic = safeFillDiagnostic({ code: report.error, phase: 'fill', failureSite: /** @type {any} */ (failure).failureSite || 'fill.unknown', sectionKey: section.key, questionKey: /** @type {any} */ (failure).questionKey, controlType: /** @type {any} */ (failure).controlType, optionCount: /** @type {any} */ (failure).optionCount, candidateCount: /** @type {any} */ (failure).candidateCount, popupExpanded: /** @type {any} */ (failure).popupExpanded, captureRef: /** @type {any} */ (failure).captureRef || sectionReport.capture, captureStatus: /** @type {any} */ (failure).captureRef ? 'at_failure' : 'last_completed' });
        }
      }
      report.status = 'blocked';
      break;
    }
  }
  return report;
}

/** @param {any} section */
export function sectionActivityDetails(section) {
  return { filled: section.filledKeys.length, skipped: section.skippedKeys.length, capture: section.capture, diagnostic: section.diagnostic || null };
}

/**
 * Looks up company_email and last_name from public.client_onboarding_details for normal client dry-runs.
 * @param {string} applywizzId
 * @param {Record<string, string|undefined>} env
 */
async function defaultLookupClient(applywizzId, env) {
  const dbUrl = env.DATABASE_URL;
  if (!dbUrl) throw new Error('missing_database_url');
  let Client;
  try { Client = createRequire(process.cwd() + '/package.json')('pg').Client; }
  catch { Client = createRequire('/tmp/db-inspect/')('pg').Client; }
  const client = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    const res = await client.query('SELECT company_email, last_name FROM public.client_onboarding_details WHERE LOWER(applywizz_id) = LOWER($1) LIMIT 1', [applywizzId]);
    return res.rows[0] || null;
  } finally {
    await client.end();
  }
}

/**
 * Resolves login/store email and optional surname: TEST_EMAIL/ORACLE_TEST_EMAIL takes precedence
 * for dummy/field-detection runs; otherwise --client <applywizz_id> looks up company_email.
 * @param {string[]} args
 * @param {Record<string, string|undefined>} env
 * @param {(applywizzId:string)=>Promise<{company_email?:string,last_name?:string}|null>} [lookupClientFn]
 */
export async function resolveFillIdentity(args, env = process.env, lookupClientFn) {
  const envEmail = (env.TEST_EMAIL || env.ORACLE_TEST_EMAIL || '').trim();
  if (envEmail) {
    return { email: envEmail, surname: env.ORACLE_TEST_SURNAME };
  }
  const clientIdx = args.indexOf('--client');
  const applywizzId = clientIdx !== -1 ? (args[clientIdx + 1] || '').trim() : '';
  if (applywizzId) {
    const row = lookupClientFn ? await lookupClientFn(applywizzId) : await defaultLookupClient(applywizzId, env);
    const companyEmail = (row?.company_email || '').trim();
    if (companyEmail) {
      return { email: companyEmail, surname: row?.last_name || env.ORACLE_TEST_SURNAME || undefined };
    }
  }
  throw new Error('missing_test_email');
}

/**
 * Materializes any `{ sourceUrl }` file answers into `storeDirectory/files/` for `runDryRunOnPage`.
 * @param {any[]} answers
 * @param {string} storeDirectory
 * @param {typeof fetch} [fetchImpl]
 */
export async function prepareFileAnswers(answers, storeDirectory, fetchImpl) {
  const prepared = [];
  for (const ans of answers) {
    if (ans?.value && typeof ans.value === 'object' && 'sourceUrl' in ans.value && ans.value.sourceUrl) {
      try {
        const downloaded = await downloadTestFile(ans.value.sourceUrl, storeDirectory, fetchImpl);
        prepared.push({ ...ans, value: { fileRef: downloaded.fileRef } });
      } catch (err) {
        console.warn(`[WARN] Skipping file answer ${ans.questionKey}: ${err instanceof Error ? err.message : err}`);
      }
    } else {
      prepared.push(ans);
    }
  }
  return prepared;
}

/**
 * Executes one DB-backed dry-run fill item, capturing every page through `submit_visible`
 * and any pre-form/form blocker, saving a private report, and updating `resolved_answers.status`.
 *
 * @param {import('../src/oracle/fill-db.mjs').FillQueueItem} item
 * @param {number} workerIndex
 * @param {AbortSignal | undefined} signal
 * @param {{ headed: boolean, store: ReturnType<typeof createTestAnswerStore>, pool: any, runId:string, submit?: boolean, submissionAttemptId?:string }} ctx
 */
async function fillDbItem(item, workerIndex, signal, ctx, recordCheckpoint = /** @type {(value:any)=>void} */ (() => {})) {
  const tag = `[W${workerIndex + 1}][${item.jobKey}/${item.applywizzId}]`;
  console.log(`${tag} Starting dry-run fill...`);

  const proxies = parseProxyUrls(process.env.PROXY_URLS);
  const proxy = selectProxyForKey(proxies, item.applywizzId || item.jobKey);
  const session = await createStealthContext({
    persistent: false,
    storageStatePath: clientStorageStatePath(item.applywizzId),
    fingerprintKey: item.applywizzId,
    ...(proxy ? { proxy } : {}),
    headless: !ctx.headed,
  });
  const { page } = session;
  const onAbort = () => { void session.close().catch(() => {}); };
  signal?.addEventListener('abort', onAbort, { once: true });

  try {
    recordCheckpoint({ failureSite: 'login.unknown' });
    await appendPipelineEvent(ctx.pool, { runId: ctx.runId, jobKey: item.jobKey, applywizzId: item.applywizzId, stage: 'login', status: 'started' });
    await loginPhase({ page, url: item.jobUrl, email: item.email, surname: item.surname });
    await appendPipelineEvent(ctx.pool, { runId: ctx.runId, jobKey: item.jobKey, applywizzId: item.applywizzId, stage: 'login', status: 'completed' });
    await page.waitForURL(/\/apply\/(section\/\d+|email)/, { timeout: 30000 }).catch(() => {});
    await page.locator('.apply-flow-section, form-builder, [data-scroll-spy="apply-flow-blocks"]').first().waitFor({ state: 'visible', timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(20000);
    await checkAlreadyApplied(page);

    const preparedAnswers = await prepareFileAnswers(item.answers, ctx.store.directory);
    const report = await runDryRunOnPage(
      page,
      item.scanMap,
      {
        answerSetId: item.resolvedAnswerId,
        postingKey: postingKeyFromUrl(item.jobUrl),
        answers: preparedAnswers,
      },
      ctx.store,
      {
        sectionWaitMs: 5000,
        humanPace: true,
        recordCheckpoint,
        submit: Boolean(ctx.submit),
        shouldAbort: () => Boolean(signal?.aborted),
        onSubmissionStarted: async ({ captureRef }) => {
          ctx.submissionAttemptId = await createSubmissionAttempt(ctx.pool, {
            runId: ctx.runId,
            resolvedAnswerId: item.resolvedAnswerId,
            expectedScanDigest: item.scanDigest,
            expectedAnswersDigest: item.answersDigest,
            jobKey: item.jobKey,
            applywizzId: item.applywizzId,
            postingUrl: item.jobUrl,
            captureRef,
          });
          return ctx.submissionAttemptId;
        },
        onSubmissionClicked: async ({ resultUrl }) => {
          if (ctx.submissionAttemptId) await markSubmissionClicked(ctx.pool, ctx.submissionAttemptId, { resultUrl });
        },
        onSubmissionFinished: async result => {
          if (ctx.submissionAttemptId) await finishSubmissionAttempt(ctx.pool, ctx.submissionAttemptId, result);
        },
      }
    );
    for (const section of report.sections) await appendPipelineEvent(ctx.pool, { runId: ctx.runId, jobKey: item.jobKey, applywizzId: item.applywizzId, stage: `section:${section.key}`, status: section.status, errorCode: section.failure?.stage, details: sectionActivityDetails(section) });
    if (report.submission) await appendPipelineEvent(ctx.pool, { runId: ctx.runId, jobKey: item.jobKey, applywizzId: item.applywizzId, stage: 'submission', status: report.status, errorCode: report.submission.reasonCode || undefined, details: { capture: report.submission.capture } });

    const reportFile = await ctx.store.saveReport({ ...report, jobKey: item.jobKey, applywizzId: item.applywizzId });
    const reportPath = join(ctx.store.directory, 'reports', reportFile);
    const capturesDir = join(ctx.store.directory, 'captures');

    const filledCount = report.sections.reduce((acc, s) => acc + (s.filledKeys?.length || 0), 0);
    const prefilledCount = report.sections.reduce((acc, s) => acc + (s.prefilledKeys?.length || 0), 0);
    const skippedCount = report.sections.reduce((acc, s) => acc + (s.skippedKeys?.length || 0), 0);
    const unmappedCount = report.sections.reduce((acc, s) => acc + (s.unmappedLive?.length || 0), 0);
    const failedSection = report.sections.find(s => s.status === 'blocked');

    const reachedSubmit = ['submit_visible', 'submitted_confirmed', 'submission_failed', 'submission_unknown'].includes(report.status);
    if (reachedSubmit) {
      await updateResolvedAnswerStatus(ctx.pool, item.resolvedAnswerId, 'filled');
    }

    console.log(`${tag} ${report.status}${report.error ? ` (${report.error})` : ''} | filled=${filledCount}, prefilled=${prefilledCount}, skipped=${skippedCount}, unmapped=${unmappedCount}`);
    return {
      status: report.status,
      filledCount,
      prefilledCount,
      skippedCount,
      unmappedCount,
      failingQuestionKey: failedSection?.failure?.questionKey ?? null,
      failingStage: failedSection?.failure?.stage ?? null,
      diagnostic: failedSection?.diagnostic ?? null,
      errorCode: report.error ?? null,
      errorMessage: report.error ?? null,
      submissionUrl: report.submission?.resultUrl ?? null,
      submissionReason: report.submission?.reasonCode ?? null,
      submissionOutcome: report.submission?.reasonCode === 'submission_not_started' ? null : report.submission?.outcome === 'confirmed' ? 'success' : report.submission?.outcome ?? null,
      reportPath,
      capturesDir,
      sections: report.sections,
    };
  } catch (err) {
    const capture = await ctx.store.saveCapture(page).catch(() => null);
    const code = err instanceof Error && /^[a-z_]+$/.test(err.message) ? err.message : 'fill_failed';
    const failure = /** @type {any} */ (err);
    const diagnostic = safeFillDiagnostic({ code, phase: 'login', failureSite: code === 'already_applied' ? 'login.already_applied' : failure?.failureSite || 'login.unknown', httpStatus: failure?.httpStatus, captureRef: capture });
    const reportFile = await ctx.store.saveReport({
      answerSetId: item.resolvedAnswerId,
      jobKey: item.jobKey,
      applywizzId: item.applywizzId,
      status: 'blocked',
      error: code,
      capture,
      diagnostic,
    }).catch(() => null);

    console.error(`${tag} [FAILED] ${code}${capture ? ` (capture: ${capture})` : ''}`);
    if (err instanceof Error && (code === 'oracle_service_error' || code === 'captcha_detected')) {
      throw err;
    }
    const cancelled = Boolean(signal?.aborted);
    return {
      status: cancelled ? 'cancelled' : 'blocked',
      filledCount: 0,
      prefilledCount: 0,
      skippedCount: 0,
      unmappedCount: 0,
      errorCode: cancelled ? 'aborted' : /^[a-z_]+$/.test(code) ? code : 'fill_failed',
      errorMessage: cancelled ? 'Fill cancelled' : code.slice(0, 500),
      diagnostic,
      reportPath: reportFile ? join(ctx.store.directory, 'reports', reportFile) : null,
      capturesDir: join(ctx.store.directory, 'captures'),
      sections: [],
    };
  } finally {
    signal?.removeEventListener('abort', onAbort);
    await session.close().catch(() => {});
  }
}

/** @param {string[]} args */
async function main(args) {
  const opts = parseFillCliArgs(args);

  // Mode 1: Legacy single-URL TEST_EMAIL dummy store mode
  if (opts.mode === 'answer_set' && opts.answerSetId && opts.url) {
    const { email, surname } = await resolveFillIdentity(args, process.env);
    const store = createTestAnswerStore({ scanDirectory: join(process.cwd(), '.diagnostics', 'scans') });
    const { answerSet, scanMap } = await store.load(opts.answerSetId, { testEmail: email });
    if (postingKeyFromUrl(opts.url) !== answerSet.postingKey) throw new Error('posting_mismatch');
    const proxies = parseProxyUrls(process.env.PROXY_URLS);
    const clientKey = opts.clientId || answerSet.testClientKey || 'test-client';
    const proxy = selectProxyForKey(proxies, clientKey);
    const session = await createStealthContext({
      persistent: false,
      storageStatePath: clientStorageStatePath(clientKey),
      fingerprintKey: clientKey,
      ...(proxy ? { proxy } : {}),
      headless: !opts.headed,
    });
    try {
      await loginPhase({ page: session.page, url: opts.url, email, surname });
      console.log('Login complete. Waiting for apply section to load and hydrate (20s)...');
      await session.page.waitForURL(/\/apply\/(section\/\d+|email)/, { timeout: 30000 }).catch(() => {});
      await session.page.locator('.apply-flow-section, form-builder, [data-scroll-spy="apply-flow-blocks"]').first().waitFor({ state: 'visible', timeout: 30000 }).catch(() => {});
      await session.page.waitForTimeout(20000);
      const report = await runDryRunOnPage(session.page, scanMap, answerSet, store, { sectionWaitMs: 5000, humanPace: true });
      const reportFile = await store.saveReport(report);
      console.log(`Dry-run status: ${report.status}${report.error ? ` (${report.error})` : ''}`);
      for (const section of report.sections) console.log(`${section.key}: ${section.status}, filled ${section.filledKeys.length} (prefilled ${section.prefilledKeys.length}), skipped ${section.skippedKeys.length}, unmapped live ${section.unmappedLive.length}, capture ${section.capture || 'unavailable'}`);
      console.log(`Private report: ${join(store.directory, 'reports', reportFile)}`);
      console.log(`Private captures: ${join(store.directory, 'captures')}`);
      if (opts.headed) {
        const terminal = createInterface({ input: process.stdin, output: process.stdout });
        try { await terminal.question('Inspect Oracle in the browser, then press Enter to close it. '); } finally { terminal.close(); }
      }
      if (report.status !== 'submit_visible') process.exitCode = 1;
    } finally { await session.close(); }
    return;
  }

  // Modes 2 & 3: DB-backed single client+job or multi-worker range fill queue
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) throw new Error('missing_database_url');
  let Pool;
  try { Pool = createRequire(process.cwd() + '/package.json')('pg').Pool; }
  catch { Pool = createRequire('/tmp/db-inspect/')('pg').Pool; }
  const pool = new Pool({ connectionString: dbUrl, max: 5, ssl: { rejectUnauthorized: false } });

  let activeRunId;
  try {
    const items = opts.mode === 'client_job' && opts.clientId
      ? [await getFillJobByClientAndKey(pool, { applywizzId: opts.clientId, jobKey: opts.jobKey, jobUrl: opts.url })]
      : opts.range
        ? await getFillJobsByRange(pool, opts.range)
        : [];

    if (items.length === 0) {
      console.log('No eligible resolved_answers rows matched the fill criteria.');
      return;
    }

    const firstItem = items[0];
    if (!firstItem) return;
    if (opts.submit) await assertNoSubmissionAttempt(pool, firstItem);

    const interleaved = interleaveByClientAndTenant(items);
    if (opts.dryRun) {
      console.log(`\n[DRY RUN] Fill mode=${opts.mode}, Workers=${opts.workers}, Total=${interleaved.length}`);
      interleaved.forEach((it, idx) => console.log(`  ${idx + 1}. ${it.jobKey} | ${it.applywizzId} | ${it.status} | ${it.tenantHost}`));
      return;
    }

    const store = createTestAnswerStore({ scanDirectory: join(process.cwd(), '.diagnostics', 'scans') });
    const fillsDir = join(process.cwd(), '.diagnostics', 'fills');
    await mkdir(fillsDir, { recursive: true });

    const runId = randomUUID();
    await startPipelineRun(pool, { id: runId, operation: 'fill', dashboardRunId: opts.dashboardRunId || undefined, scope: opts.mode });
    activeRunId = runId;
    let fillRunsDbEnabled = true;
    try {
      await createFillRun(pool, {
        runId,
        mode: opts.mode,
        argsSummary: `mode=${opts.mode};workers=${Math.min(opts.workers, interleaved.length)};submit=${opts.submit}`,
        workersCount: Math.min(opts.workers, interleaved.length),
        totalJobs: interleaved.length,
        dashboardRunId: opts.dashboardRunId,
      });
    } catch (err) {
      fillRunsDbEnabled = false;
      console.warn(`[WARN] fill_runs DB tracking disabled (${err instanceof Error ? err.message : err})`);
      if (opts.submit) throw new Error('submission_log_unavailable', { cause: err });
    }

    const ac = new AbortController();
    const onSigint = () => {
      console.warn('\n[SIGINT] Draining active fill workers...');
      ac.abort();
    };
    process.once('SIGINT', onSigint);

    console.log(`\n======================================================`);
    console.log(`[FILLER] Run ${runId}`);
    console.log(`Mode: ${opts.mode} | Items: ${interleaved.length} | Workers: ${Math.min(opts.workers, interleaved.length)}`);
    console.log(`Execution: ${opts.submit ? 'LIVE SUBMISSION (single reviewed pair)' : 'DRY FILL (Submit will not be clicked)'}`);
    console.log(`Stagger: 0s/10s/20s | Worker gap: 30s | Client cool-off: 60s | Tenant buffer: 60s | Timeout: 10m`);
    console.log(`======================================================\n`);

    const summary = await runFillQueue({
      items: interleaved,
      workersCount: opts.workers,
      fillItemFn: (item, workerIdx, signal, recordCheckpoint) => fillDbItem(item, workerIdx, signal, { headed: opts.headed, store, pool, runId, submit: opts.submit }, recordCheckpoint),
      options: {
        staggerMs: 10_000,
        workerCooldownMs: 30_000,
        clientCooldownMs: 60_000,
        tenantBufferMs: 60_000,
        jobTimeoutMs: 600_000,
        blockThreshold: 2,
        abortSignal: ac.signal,
        onTenantPaused: ({ tenantHost, reason, pausedJobsCount }) => {
          console.warn(`[TENANT PAUSED] ${tenantHost}: ${reason} (${pausedJobsCount} queued items skipped)`);
        },
        onItemComplete: async (result) => {
          if (result.status === 'timed_out' && !result.reportPath) {
            const reportFile = await store.saveReport({ jobKey: result.jobKey, applywizzId: result.applywizzId, status: result.status, error: result.errorCode, diagnostic: result.diagnostic }).catch(() => null);
            if (reportFile) result.reportPath = join(store.directory, 'reports', reportFile);
          }
          await appendPipelineEvent(pool, { runId, jobKey: result.jobKey, applywizzId: result.applywizzId, stage: 'target', status: result.status, errorCode: result.errorCode || undefined, details: { durationMs: result.durationMs, diagnostic: result.diagnostic || null } });
          if (fillRunsDbEnabled) {
            await recordFillRunItem(pool, {
              runId,
              resolvedAnswerId: result.resolvedAnswerId ?? null,
              jobKey: result.jobKey,
              applywizzId: result.applywizzId,
              jobUrl: result.jobUrl,
              tenantHost: result.tenantHost,
              workerIndex: result.workerIndex,
              status: result.status,
              filledCount: result.filledCount,
              prefilledCount: result.prefilledCount,
              skippedCount: result.skippedCount,
              unmappedCount: result.unmappedCount,
              failingQuestionKey: result.failingQuestionKey ?? null,
              failingStage: result.failingStage ?? null,
              errorCode: result.errorCode ?? null,
              errorMessage: result.errorCode ?? null,
              reportPath: result.reportPath ?? null,
              capturesDir: result.capturesDir ?? null,
              submissionOutcome: result.submissionOutcome ?? null,
              submissionUrl: result.submissionUrl ?? null,
              submissionReason: result.submissionReason ?? null,
              durationMs: result.durationMs,
              startedAt: result.startedAt,
              finishedAt: result.finishedAt,
            }).catch((e) => {
              console.warn(`[WARN] Failed to record fill_run_item: ${e instanceof Error ? e.message : e}`);
            });
          }
        },
      },
    });

    process.removeListener('SIGINT', onSigint);

    const finalStatus = ac.signal.aborted
      ? 'cancelled'
      : summary.blockedCount > 0 || summary.timedOutCount > 0 || summary.pausedCount > 0
        ? 'completed_with_errors'
        : 'completed';
    await finishPipelineRun(pool, runId, finalStatus);

    if (fillRunsDbEnabled) {
      await finishFillRun(pool, runId, {
        succeededCount: summary.succeededCount,
        blockedCount: summary.blockedCount,
        timedOutCount: summary.timedOutCount,
        pausedCount: summary.pausedCount,
        status: finalStatus,
      }).catch((e) => {
        console.warn(`[WARN] Failed to finalize fill_run: ${e instanceof Error ? e.message : e}`);
      });
    }

    const batchLogPath = join(fillsDir, `batch-fill-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    await writeFile(batchLogPath, JSON.stringify({
      runId,
      mode: opts.mode,
      status: finalStatus,
      counts: {
        total: interleaved.length,
        succeeded: summary.succeededCount,
        blocked: summary.blockedCount,
        timedOut: summary.timedOutCount,
        paused: summary.pausedCount,
        cancelled: summary.cancelledCount,
      },
      pausedTenants: summary.pausedTenants,
      capturesDir: join(store.directory, 'captures'),
      reportsDir: join(store.directory, 'reports'),
      results: summary.results,
    }, null, 2), 'utf8');

    console.log(`\n======================================================`);
    console.log(`[FILLER COMPLETE] Status: ${finalStatus}`);
    console.log(`Completed: ${summary.succeededCount} | Blocked: ${summary.blockedCount} | Timed out: ${summary.timedOutCount} | Paused: ${summary.pausedCount} | Cancelled: ${summary.cancelledCount}`);
    console.log(`Local batch log: ${batchLogPath}`);
    console.log(`Private captures: ${join(store.directory, 'captures')}`);
    console.log(`======================================================\n`);

    if (summary.blockedCount > 0 || summary.timedOutCount > 0) {
      process.exitCode = 1;
    }
  } finally {
    if (activeRunId) await failPipelineRunIfRunning(pool, activeRunId).catch(() => {});
    await pool.end();
  }
}

if (process.argv[1]?.endsWith('oracle-fill-cli.mjs')) {
  main(process.argv.slice(2)).catch(error => {
    const code = error instanceof Error ? error.message : 'fill_failed';
    console.error(`Dry-run error: ${/^[a-z_]+$/.test(code) ? code : 'fill_failed'}`);
    process.exitCode = 1;
  });
}

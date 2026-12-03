// Status: DRAFT
/* global document, AbortController */
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline/promises';
import { createStealthContext, humanClick } from '../src/oracle/browser-factory.mjs';
import { loginPhase } from '../src/oracle/login-phase.mjs';
import { dryRunFillCurrentSection } from '../src/oracle/fill-phase.mjs';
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
} from '../src/oracle/fill-db.mjs';
import { interleaveByClientAndTenant, runFillQueue } from '../src/oracle/fill-queue.mjs';

try { process.loadEnvFile('.env'); } catch { /* optional local environment */ }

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
  const workersRaw = flagValue('--workers');

  /** @type {'answer_set' | 'client_job' | 'range' | null} */
  let mode = null;
  if (answerSetId && url) mode = 'answer_set';
  else if (range) mode = 'range';
  else if (clientId && (jobKey || url)) mode = 'client_job';

  if (!mode) {
    throw new Error('usage_fill_target_required');
  }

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
  };
}

/** Fill known pages and stop at the visible Submit control. Never clicks Submit.
 * @param {import('playwright').Page} page
 * @param {any} scanMap
 * @param {any} answerSet
 * @param {{resolveFile:(ref:string)=>Promise<any>,saveCapture:(page:import('playwright').Page)=>Promise<string>}} store
 * @param {{sectionWaitMs?:number,humanPace?:boolean}} [options]
 */
export async function runDryRunOnPage(page, scanMap, answerSet, store, options = {}) {
  const sectionWaitMs = options.sectionWaitMs ?? 800;
  const humanPace = Boolean(options.humanPace);
  /** @type {{answerSetId:string, postingKey:string, status:string, sections:any[], error:string|null}} */
  const report = { answerSetId: answerSet.answerSetId, postingKey: answerSet.postingKey, status: 'started', sections: [], error: null };
  for (const [index, section] of scanMap.sections.entries()) {
    /** @type {{key:string, filledKeys:string[], prefilledKeys:string[], skippedKeys:string[], unmappedLive:string[], capture:string|null, status:string, failure?:{questionKey:string,controlType:string,stage:string,completedKeys:string[]}}} */
    const sectionReport = { key: section.key, filledKeys: [], prefilledKeys: [], skippedKeys: [], unmappedLive: [], capture: null, status: 'started' };
    report.sections.push(sectionReport);
    try {
      const answers = answerSet.answers.filter((/** @type {any} */ answer) => [
        ...(section.fields || []),
        ...(section.conditionalBranches || []).flatMap((/** @type {any} */ branch) => branch.revealedFields || []),
        ...(section.repeatableGroups || []).flatMap((/** @type {any} */ group) => group.subFields || []),
      ].some((/** @type {any} */ field) => field.key === answer.questionKey));
      const result = await dryRunFillCurrentSection(page, section, answers, { resolveFile: ref => store.resolveFile(ref), humanPace });
      sectionReport.filledKeys = result.filledKeys;
      sectionReport.prefilledKeys = result.prefilledKeys || [];
      sectionReport.skippedKeys = result.skippedKeys;
      sectionReport.unmappedLive = result.unmappedLive;
      sectionReport.capture = await store.saveCapture(page);
      const submit = page.getByRole('button', { name: /^submit( application)?$/i }).filter({ visible: true });
      if (await submit.count()) {
        sectionReport.status = 'submit_visible';
        report.status = 'submit_visible';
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
      console.error(`[DRY-RUN BLOCKED] ${section.key}: ${error instanceof Error ? error.message.split('\n')[0] : code}`);
      report.error = /^[a-z_]+$/.test(code) ? code : 'fill_failed';
      if (error && typeof error === 'object' && 'failure' in error) {
        const failure = error.failure;
        if (failure && typeof failure === 'object' && 'questionKey' in failure && 'controlType' in failure && 'stage' in failure && 'completedKeys' in failure) {
          sectionReport.failure = /** @type {any} */ (failure);
          sectionReport.filledKeys = /** @type {any} */ (failure).completedKeys;
        }
      }
      report.status = 'blocked';
      break;
    }
  }
  return report;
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
  try { Client = createRequire(process.cwd())('pg').Client; }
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
      return { email: companyEmail, surname: env.ORACLE_TEST_SURNAME || row?.last_name || undefined };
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
 * @param {{ headed: boolean, store: ReturnType<typeof createTestAnswerStore>, pool: any }} ctx
 */
async function fillDbItem(item, workerIndex, signal, ctx) {
  const tag = `[W${workerIndex + 1}][${item.jobKey}/${item.applywizzId}]`;
  console.log(`${tag} Starting dry-run fill...`);

  const session = await createStealthContext({ persistent: false, headless: !ctx.headed });
  const { page } = session;
  const onAbort = () => { void session.close().catch(() => {}); };
  signal?.addEventListener('abort', onAbort, { once: true });

  try {
    await loginPhase({ page, url: item.jobUrl, email: item.email, surname: item.surname });
    await page.waitForURL(/\/apply\/(section\/\d+|email)/, { timeout: 30000 }).catch(() => {});
    await page.locator('.apply-flow-section, form-builder, [data-scroll-spy="apply-flow-blocks"]').first().waitFor({ state: 'visible', timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(20000);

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
      { sectionWaitMs: 5000, humanPace: true }
    );

    const reportFile = await ctx.store.saveReport({ ...report, jobKey: item.jobKey, applywizzId: item.applywizzId });
    const reportPath = join(ctx.store.directory, 'reports', reportFile);
    const capturesDir = join(ctx.store.directory, 'captures');

    const filledCount = report.sections.reduce((acc, s) => acc + (s.filledKeys?.length || 0), 0);
    const prefilledCount = report.sections.reduce((acc, s) => acc + (s.prefilledKeys?.length || 0), 0);
    const skippedCount = report.sections.reduce((acc, s) => acc + (s.skippedKeys?.length || 0), 0);
    const unmappedCount = report.sections.reduce((acc, s) => acc + (s.unmappedLive?.length || 0), 0);
    const failedSection = report.sections.find(s => s.status === 'blocked');

    await updateResolvedAnswerStatus(ctx.pool, item.resolvedAnswerId, report.status === 'submit_visible' ? 'filled' : 'blocked');

    console.log(`${tag} ${report.status}${report.error ? ` (${report.error})` : ''} | filled=${filledCount}, prefilled=${prefilledCount}, skipped=${skippedCount}, unmapped=${unmappedCount}`);
    return {
      status: report.status === 'submit_visible' ? 'submit_visible' : 'blocked',
      filledCount,
      prefilledCount,
      skippedCount,
      unmappedCount,
      failingQuestionKey: failedSection?.failure?.questionKey ?? null,
      failingStage: failedSection?.failure?.stage ?? null,
      errorCode: report.error ?? null,
      errorMessage: report.error ?? null,
      reportPath,
      capturesDir,
      sections: report.sections,
    };
  } catch (err) {
    const capture = await ctx.store.saveCapture(page).catch(() => null);
    const code = err instanceof Error ? err.message : 'fill_failed';
    const reportFile = await ctx.store.saveReport({
      answerSetId: item.resolvedAnswerId,
      jobKey: item.jobKey,
      applywizzId: item.applywizzId,
      status: 'blocked',
      error: code,
      capture,
    }).catch(() => null);

    await updateResolvedAnswerStatus(ctx.pool, item.resolvedAnswerId, 'blocked').catch(() => {});
    console.error(`${tag} [FAILED] ${code}${capture ? ` (capture: ${capture})` : ''}`);
    if (err instanceof Error && (code === 'oracle_service_error' || code === 'captcha_detected')) {
      throw err;
    }
    return {
      status: 'blocked',
      filledCount: 0,
      prefilledCount: 0,
      skippedCount: 0,
      unmappedCount: 0,
      errorCode: /^[a-z_]+$/.test(code) ? code : 'fill_failed',
      errorMessage: code.slice(0, 500),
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
    const session = await createStealthContext({ persistent: false, headless: !opts.headed });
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
  try { Pool = createRequire(process.cwd())('pg').Pool; }
  catch { Pool = createRequire('/tmp/db-inspect/')('pg').Pool; }
  const pool = new Pool({ connectionString: dbUrl, max: 5, ssl: { rejectUnauthorized: false } });

  try {
    const items = opts.mode === 'client_job' && opts.clientId
      ? [await getFillJobByClientAndKey(pool, { applywizzId: opts.clientId, jobKey: opts.jobKey, jobUrl: opts.url })]
      : opts.range
        ? await getFillJobsByRange(pool, opts.range, { force: opts.force })
        : [];

    if (items.length === 0) {
      console.log('No eligible resolved_answers rows matched the fill criteria.');
      return;
    }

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
    let fillRunsDbEnabled = true;
    try {
      await createFillRun(pool, {
        runId,
        mode: opts.mode,
        argsSummary: args.join(' ').slice(0, 300),
        workersCount: Math.min(opts.workers, interleaved.length),
        totalJobs: interleaved.length,
      });
    } catch (err) {
      fillRunsDbEnabled = false;
      console.warn(`[WARN] fill_runs DB tracking disabled (${err instanceof Error ? err.message : err})`);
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
    console.log(`Stagger: 0s/10s/20s | Worker gap: 30s | Client cool-off: 60s | Tenant buffer: 30s | Timeout: 10m`);
    console.log(`======================================================\n`);

    const summary = await runFillQueue({
      items: interleaved,
      workersCount: opts.workers,
      fillItemFn: (item, workerIdx, signal) => fillDbItem(item, workerIdx, signal, { headed: opts.headed, store, pool }),
      options: {
        staggerMs: 10_000,
        workerCooldownMs: 30_000,
        clientCooldownMs: 60_000,
        tenantBufferMs: 30_000,
        jobTimeoutMs: 600_000,
        blockThreshold: 2,
        abortSignal: ac.signal,
        onTenantPaused: ({ tenantHost, reason, pausedJobsCount }) => {
          console.warn(`[TENANT PAUSED] ${tenantHost}: ${reason} (${pausedJobsCount} queued items skipped)`);
        },
        onItemComplete: async (result) => {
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
              errorMessage: result.errorMessage ?? null,
              reportPath: result.reportPath ?? null,
              capturesDir: result.capturesDir ?? null,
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
    console.log(`Submit-visible: ${summary.succeededCount} | Blocked: ${summary.blockedCount} | Timed out: ${summary.timedOutCount} | Paused: ${summary.pausedCount} | Cancelled: ${summary.cancelledCount}`);
    console.log(`Local batch log: ${batchLogPath}`);
    console.log(`Private captures: ${join(store.directory, 'captures')}`);
    console.log(`======================================================\n`);

    if (summary.blockedCount > 0 || summary.timedOutCount > 0) {
      process.exitCode = 1;
    }
  } finally {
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

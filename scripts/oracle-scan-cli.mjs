// Status: DRAFT
/* global AbortController */
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { startPipelineRun, appendPipelineEvent, finishPipelineRun, failPipelineRunIfRunning } from '../src/dashboard/pipeline-activity.mjs';
import { join } from 'node:path';
import { URL } from 'node:url';
import { createRequire } from 'node:module';
import { createStealthContext, parseProxyUrls, selectProxyForKey } from '../src/oracle/browser-factory.mjs';
import { loginPhase } from '../src/oracle/login-phase.mjs';
import { scanFullApplication } from '../src/oracle/scan-phase.mjs';
import {
  getJobKeyByUrl,
  getUrlByJobKey,
  getJobsByRange,
  getUnscannedJobs,
  saveScannedFormTemplate,
  createScanRun,
  recordScanRunItem,
  finishScanRun,
  dropJobKeyForSsn,
} from '../src/jobs/job-sync.mjs';
import { interleaveByTenant, runScanQueue } from '../src/oracle/scan-queue.mjs';
import { getLinkedPairsForResolution, resolveLinkedBatch } from '../src/resolution/batch-resolver.mjs';
import { hasSsnRequirement } from '../src/resolution/deterministic-mapper.mjs';

try {
  process.loadEnvFile('.env');
} catch {
  // .env absent or loaded via shell
}

/**
 * @param {string[]} argv
 * @returns {{
 *   mode: 'url' | 'job_key' | 'range' | 'unscanned',
 *   url: string | undefined,
 *   jobKey: string | undefined,
 *   range: string | undefined,
 *   limit: number | undefined,
 *   skipFailed: boolean,
 *   force: boolean,
 *   workers: number,
 *   headed: boolean,
 *   dryRun: boolean,
 *   resolve: boolean,
 * }}
 */
export function parseScanCliArgs(argv) {
  const flagValue = (/** @type {string} */ flag) => {
    const idx = argv.indexOf(flag);
    return idx !== -1 && idx + 1 < argv.length ? argv[idx + 1] : undefined;
  };

  const url = flagValue('--url');
  const jobKey = flagValue('--job-key');
  const range = flagValue('--range');
  const unscanned = argv.includes('--unscanned');
  const limitRaw = flagValue('--limit');
  const workersRaw = flagValue('--workers');

  /** @type {'url' | 'job_key' | 'range' | 'unscanned' | null} */
  let mode = null;
  if (url) mode = 'url';
  else if (jobKey) mode = 'job_key';
  else if (range) mode = 'range';
  else if (unscanned) mode = 'unscanned';

  if (!mode) {
    throw new Error('usage_scan_target_required');
  }

  const defaultWorkers = mode === 'range' || mode === 'unscanned' ? 3 : 1;
  const parsedWorkers = workersRaw ? Number.parseInt(workersRaw, 10) : defaultWorkers;
  const workers = Number.isFinite(parsedWorkers) && parsedWorkers >= 1 ? parsedWorkers : defaultWorkers;

  const parsedLimit = limitRaw ? Number.parseInt(limitRaw, 10) : undefined;
  const limit = parsedLimit && Number.isFinite(parsedLimit) && parsedLimit > 0 ? parsedLimit : undefined;

  return {
    mode,
    url,
    jobKey,
    range,
    limit,
    skipFailed: argv.includes('--skip-failed'),
    force: argv.includes('--force'),
    workers,
    headed: argv.includes('--headed'),
    dryRun: argv.includes('--dry-run'),
    resolve: argv.includes('--resolve'),
  };
}

/**
 * Returns the isolated persistent Chromium profile directory for a scan worker.
 * @param {number} workerIndex
 * @param {string} [rootDir]
 * @returns {string}
 */
export function scanProfileDirForWorker(workerIndex, rootDir = process.cwd()) {
  const slot = Number.isInteger(workerIndex) && workerIndex >= 0 ? workerIndex + 1 : 1;
  return join(rootDir, '.diagnostics', 'profiles', `scan-${slot}`);
}

/**
 * Loads distinct test accounts for parallel scan workers.
 * Uses TEST_EMAIL_1..N (plus optional ORACLE_TEST_SURNAME_1..N) when available,
 * falling back to TEST_EMAIL / ORACLE_TEST_EMAIL for single-worker runs.
 *
 * @param {Record<string, string | undefined>} env
 * @param {number} workers
 * @returns {Array<{ index: number, email: string, surname?: string }>}
 */
export function loadScanAccounts(env, workers) {
  const defaultSurname = env.ORACLE_TEST_SURNAME?.trim() || undefined;
  /** @type {Array<{ index: number, email: string, surname?: string }>} */
  const accounts = [];
  const seen = new Set();

  for (let i = 1; i <= workers; i += 1) {
    const email = env[`TEST_EMAIL_${i}`]?.trim();
    const surname = env[`ORACLE_TEST_SURNAME_${i}`]?.trim() || defaultSurname;
    if (email && !seen.has(email.toLowerCase())) {
      seen.add(email.toLowerCase());
      accounts.push({ index: accounts.length, email, ...(surname ? { surname } : {}) });
    }
  }

  if (workers === 1 && accounts.length === 0) {
    const fallbackEmail = (env.TEST_EMAIL || env.ORACLE_TEST_EMAIL)?.trim();
    if (fallbackEmail) {
      accounts.push({ index: 0, email: fallbackEmail, ...(defaultSurname ? { surname: defaultSurname } : {}) });
    }
  }

  if (accounts.length < workers) {
    throw new Error(`missing_scan_accounts: need ${workers} distinct TEST_EMAIL_1..${workers} values (found ${accounts.length})`);
  }

  return accounts.slice(0, workers);
}

/**
 * Resolves a single target URL from `--url` or `--job-key` (preserved for backward compatibility).
 * @param {string[]} args
 * @returns {Promise<{ targetUrl: string, explicitJobKey?: string }>}
 */
export async function resolveTarget(args) {
  const urlIdx = args.indexOf('--url');
  const specifiedUrl = urlIdx !== -1 ? args[urlIdx + 1] : undefined;
  if (specifiedUrl) {
    return { targetUrl: specifiedUrl };
  }
  const jobKeyIdx = args.indexOf('--job-key');
  const jobKey = jobKeyIdx !== -1 ? args[jobKeyIdx + 1] : undefined;
  if (jobKey) {
    const pool = await createPgPool();
    if (pool) {
      try {
        const foundUrl = await getUrlByJobKey(pool, jobKey);
        if (foundUrl) return { targetUrl: foundUrl, explicitJobKey: jobKey };
      } finally {
        await pool.end();
      }
    }
    throw new Error(`job_key_not_found_in_jobs: ${jobKey}`);
  }
  throw new Error('usage_url_or_job_key_required');
}

/**
 * @returns {Promise<any | null>}
 */
async function createPgPool() {
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) return null;
  let Pool;
  try {
    Pool = createRequire(process.cwd() + '/package.json')('pg').Pool;
  } catch {
    Pool = createRequire('/tmp/db-inspect/')('pg').Pool;
  }
  return new Pool({ connectionString: dbUrl, max: 5, ssl: { rejectUnauthorized: false } });
}

/**
 * @param {string} jobUrl
 * @returns {string}
 */
function tenantHostFromUrl(jobUrl) {
  try {
    return new URL(jobUrl).hostname.toLowerCase();
  } catch {
    return 'unknown';
  }
}

/**
 * @param {string} jobUrl
 * @returns {string}
 */
function slugFromUrl(jobUrl) {
  const urlObj = new URL(jobUrl);
  return `${urlObj.hostname.split('.')[0]}-${urlObj.pathname.split('/').filter(Boolean).pop()}`;
}

/**
 * Resolves the list of jobs to scan for the chosen CLI mode.
 * @param {ReturnType<typeof parseScanCliArgs>} opts
 * @param {any | null} pool
 * @returns {Promise<Array<{ jobKey?: string | null, jobUrl: string, tenantHost: string }>>}
 */
async function resolveTargetJobs(opts, pool) {
  if (opts.mode === 'url' && opts.url) {
    const jobKey = pool ? await getJobKeyByUrl(pool, opts.url).catch(() => null) : null;
    return [{ jobKey, jobUrl: opts.url, tenantHost: tenantHostFromUrl(opts.url) }];
  }

  if (!pool) {
    throw new Error(`missing_database_url: ${opts.mode} mode requires DATABASE_URL`);
  }

  if (opts.mode === 'job_key' && opts.jobKey) {
    const foundUrl = await getUrlByJobKey(pool, opts.jobKey);
    if (!foundUrl) throw new Error(`job_key_not_found_in_jobs: ${opts.jobKey}`);
    return [{ jobKey: opts.jobKey, jobUrl: foundUrl, tenantHost: tenantHostFromUrl(foundUrl) }];
  }

  if (opts.mode === 'range' && opts.range) {
    return getJobsByRange(pool, opts.range, { force: opts.force });
  }

  if (opts.mode === 'unscanned') {
    return getUnscannedJobs(pool, {
      ...(opts.limit ? { limit: opts.limit } : {}),
      skipFailed: opts.skipFailed,
    });
  }

  throw new Error('usage_scan_target_required');
}

/**
 * Scans a single job with an isolated ephemeral browser and saves artifacts + DB template.
 * @param {{ jobKey?: string | null, jobUrl: string, tenantHost: string }} job
 * @param {{ index: number, email: string, surname?: string }} account
 * @param {{ headed: boolean, outputDir: string, pool: any | null, signal?: AbortSignal | undefined, runId?: string }} ctx
 */
async function scanSingleJob(job, account, ctx) {
  const slug = slugFromUrl(job.jobUrl);
  const label = job.jobKey ? `${job.jobKey} (${slug})` : slug;
  const workerTag = `[W${account.index + 1}]`;

  console.log(`${workerTag} Starting scan for ${label}`);

  const proxies = parseProxyUrls(process.env.PROXY_URLS);
  const proxy = selectProxyForKey(proxies, account.email || `scan-${account.index + 1}`);
  const session = await createStealthContext({
    persistent: true,
    profileDir: scanProfileDirForWorker(account.index),
    fingerprintKey: `scan-${account.index + 1}`,
    ...(proxy ? { proxy } : {}),
    headless: !ctx.headed,
  });
  const { page } = session;
  const onAbort = () => {
    void session.close().catch(() => {});
  };
  ctx.signal?.addEventListener('abort', onAbort, { once: true });

  try {
    if (ctx.pool && ctx.runId) await appendPipelineEvent(ctx.pool, { runId: ctx.runId, jobKey: job.jobKey || undefined, stage: 'login', status: 'started' });
    await loginPhase({
      page,
      url: job.jobUrl,
      email: account.email,
      ...(account.surname ? { surname: account.surname } : {}),
    });
    if (ctx.pool && ctx.runId) await appendPipelineEvent(ctx.pool, { runId: ctx.runId, jobKey: job.jobKey || undefined, stage: 'login', status: 'completed' });

    await page.locator('.apply-flow-section, form-builder, [data-scroll-spy="apply-flow-blocks"]').first().waitFor({ state: 'visible', timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(20000);

    const formMap = await scanFullApplication(page);
    if (hasSsnRequirement(formMap)) {
      let dropKey = job.jobKey ?? null;
      if (!dropKey && ctx.pool) {
        dropKey = await getJobKeyByUrl(ctx.pool, job.jobUrl);
      }
      if (ctx.pool && dropKey) {
        await dropJobKeyForSsn(ctx.pool, dropKey);
      }
      if (ctx.pool && ctx.runId) {
        await appendPipelineEvent(ctx.pool, { runId: ctx.runId, jobKey: dropKey || undefined, stage: 'ssn_drop', status: 'dropped_ssn' });
      }
      console.warn(`${workerTag} ✗ Dropped ${dropKey || label} (explicitly requires SSN / last 4 digits)`);
      return;
    }
    if (ctx.pool && ctx.runId) await appendPipelineEvent(ctx.pool, { runId: ctx.runId, jobKey: job.jobKey || undefined, stage: 'scan', status: 'completed', details: { sections: formMap.totalSections, fields: formMap.totalFields } });

    const outputPath = join(ctx.outputDir, `${slug}-form-map.json`);
    await writeFile(outputPath, JSON.stringify(formMap, null, 2), 'utf8');
    console.log(`${workerTag} ✓ Scanned ${label}: ${formMap.totalSections} sections, ${formMap.totalFields} fields`);

    if (ctx.pool) {
      let jobKey = job.jobKey ?? null;
      if (!jobKey) {
        jobKey = await getJobKeyByUrl(ctx.pool, job.jobUrl);
      }
      if (jobKey) {
        const upsertResult = await saveScannedFormTemplate(ctx.pool, jobKey, formMap);
        if (ctx.runId) await appendPipelineEvent(ctx.pool, { runId: ctx.runId, jobKey, stage: 'form_save', status: 'completed', details: { fields: upsertResult.fieldsCount } });
        const jobKeyPath = join(ctx.outputDir, `${jobKey}-form-map.json`);
        await writeFile(jobKeyPath, JSON.stringify({ ...formMap, jobKey }, null, 2), 'utf8');
        console.log(`${workerTag} ✓ Saved DB template for ${jobKey} (fields=${upsertResult.fieldsCount})`);
      } else {
        console.warn(`${workerTag} [WARN] No job_key matched in public.jobs; skipped DB template upsert.`);
      }
    }
  } catch (err) {
    const filePrefix = job.jobKey || slug;
    const screenshotPath = join(ctx.outputDir, `${filePrefix}-error.png`);
    await page.screenshot({ path: screenshotPath, fullPage: true }).catch(() => {});
    console.error(`${workerTag} [FAILED] ${label}: ${err instanceof Error ? err.message : err}`);
    throw err;
  } finally {
    ctx.signal?.removeEventListener('abort', onAbort);
    await session.close().catch(() => {});
  }
}

async function main() {
  const argv = process.argv.slice(2);
  const opts = parseScanCliArgs(argv);
  const pool = await createPgPool();
  let activeRunId;
  const outputDir = join(process.cwd(), '.diagnostics', 'scans');
  await mkdir(outputDir, { recursive: true });

  try {
    const jobs = await resolveTargetJobs(opts, pool);
    if (jobs.length === 0) {
      console.log('No eligible jobs matched the scan criteria.');
      return;
    }

    const interleaved = interleaveByTenant(jobs);
    if (opts.dryRun) {
      console.log(`\n[DRY RUN] Mode=${opts.mode}, Workers=${opts.workers}, Total=${interleaved.length}`);
      interleaved.forEach((j, idx) => {
        console.log(`  ${idx + 1}. ${j.jobKey || 'no-key'} | ${j.tenantHost} | ${j.jobUrl}`);
      });
      return;
    }

    const effectiveWorkers = Math.min(opts.workers, interleaved.length);
    const accounts = loadScanAccounts(process.env, effectiveWorkers);
    const runId = randomUUID();
    if (pool) await startPipelineRun(pool, { id: runId, operation: 'scan', dashboardRunId: argv.includes('--dashboard-run-id') ? argv[argv.indexOf('--dashboard-run-id') + 1] : undefined, scope: opts.mode });
    activeRunId = runId;
    let scanRunsDbEnabled = Boolean(pool);

    if (pool && scanRunsDbEnabled) {
      try {
        await createScanRun(pool, {
          runId,
          mode: opts.mode,
          argsSummary: argv.join(' ').slice(0, 300),
          workersCount: effectiveWorkers,
          totalJobs: interleaved.length,
        });
      } catch (err) {
        scanRunsDbEnabled = false;
        console.warn(`[WARN] scan_runs DB tracking disabled (${err instanceof Error ? err.message : err})`);
      }
    }

    const ac = new AbortController();
    const onSigint = () => {
      console.warn('\n[SIGINT] Draining active workers and cancelling remaining queued jobs...');
      ac.abort();
    };
    process.once('SIGINT', onSigint);

    console.log(`\n======================================================`);
    console.log(`[SCANNER] Run ${runId}`);
    console.log(`Mode: ${opts.mode} | Jobs: ${interleaved.length} | Workers: ${effectiveWorkers}`);
    console.log(`Stagger: 0s/10s/20s | Tenant buffer: 60s | Account cooldown: 60s | Timeout: 5m`);
    console.log(`======================================================\n`);

    const summary = await runScanQueue({
      jobs: interleaved,
      accounts,
      scanJobFn: (job, account, _workerIndex, signal) => scanSingleJob(job, account, { headed: opts.headed, outputDir, pool, signal, runId }),
      options: {
        staggerMs: 10_000,
        tenantBufferMs: 60_000,
        accountCooldownMs: 60_000,
        jobTimeoutMs: 300_000,
        blockThreshold: 2,
        onServiceErrorPause: ({ tenantHost, errorCode, pauseMs, resumeAt }) => {
          console.warn(`[QUEUE PAUSE] ${errorCode} on ${tenantHost}: pausing new scans for ${Math.round(pauseMs / 1000)}s until ${resumeAt.toISOString()}`);
        },
        abortSignal: ac.signal,
        onTenantPaused: ({ tenantHost, reason, pausedJobsCount }) => {
          console.warn(`[TENANT PAUSED] ${tenantHost}: ${reason} (${pausedJobsCount} queued jobs skipped)`);
        },
        onItemComplete: async (item) => {
          if (pool) await appendPipelineEvent(pool, { runId, jobKey: item.jobKey || undefined, stage: 'target', status: item.status, errorCode: item.errorCode || undefined, details: { durationMs: item.durationMs } });
          if (pool && scanRunsDbEnabled) {
            await recordScanRunItem(pool, {
              runId,
              jobKey: item.jobKey ?? null,
              jobUrl: item.jobUrl,
              tenantHost: item.tenantHost,
              workerIndex: item.workerIndex,
              status: item.status,
              errorCode: item.errorCode ?? null,
              errorMessage: item.errorMessage ?? null,
              durationMs: item.durationMs,
              startedAt: item.startedAt,
              finishedAt: item.finishedAt,
            }).catch((e) => {
              console.warn(`[WARN] Failed to record scan_run_item: ${e instanceof Error ? e.message : e}`);
            });
          }
        },
      },
    });

    process.removeListener('SIGINT', onSigint);

    const finalStatus = ac.signal.aborted
      ? 'cancelled'
      : summary.failedCount > 0 || summary.timedOutCount > 0 || summary.pausedCount > 0
        ? 'completed_with_errors'
        : 'completed';
    if (pool) await finishPipelineRun(pool, runId, finalStatus);

    if (pool && scanRunsDbEnabled) {
      await finishScanRun(pool, runId, {
        succeededCount: summary.succeededCount,
        failedCount: summary.failedCount + summary.timedOutCount,
        pausedCount: summary.pausedCount,
        status: finalStatus,
      }).catch((e) => {
        console.warn(`[WARN] Failed to finalize scan_run: ${e instanceof Error ? e.message : e}`);
      });
    }

    const batchReportPath = join(outputDir, `batch-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    await writeFile(batchReportPath, JSON.stringify({
      runId,
      mode: opts.mode,
      workers: effectiveWorkers,
      status: finalStatus,
      counts: {
        total: interleaved.length,
        succeeded: summary.succeededCount,
        failed: summary.failedCount,
        timedOut: summary.timedOutCount,
        paused: summary.pausedCount,
        cancelled: summary.cancelledCount,
      },
      pausedTenants: summary.pausedTenants,
      results: summary.results,
    }, null, 2), 'utf8');

    console.log(`\n======================================================`);
    console.log(`[SCANNER COMPLETE] Status: ${finalStatus}`);
    console.log(`Succeeded: ${summary.succeededCount} | Failed: ${summary.failedCount} | Timed out: ${summary.timedOutCount} | Paused: ${summary.pausedCount} | Cancelled: ${summary.cancelledCount}`);
    console.log(`Batch report: ${batchReportPath}`);
    console.log(`======================================================\n`);

    if (opts.resolve && pool) {
      const succeededKeys = summary.results
        .filter(r => r.status === 'succeeded' && r.jobKey)
        .map(r => /** @type {string} */ (r.jobKey));
      if (succeededKeys.length > 0) {
        console.log(`[RESOLVER] Chaining batch resolution for ${succeededKeys.length} scanned job_key(s)...`);
        const pairs = await getLinkedPairsForResolution(pool, {
          mode: 'job_keys',
          jobKeys: succeededKeys,
          force: opts.force,
        });
        if (pairs.length > 0) {
          const resolveRunId = randomUUID();
          await startPipelineRun(pool, { id: resolveRunId, operation: 'resolve', dashboardRunId: argv.includes('--dashboard-run-id') ? argv[argv.indexOf('--dashboard-run-id') + 1] : undefined, scope: 'scanned_jobs' });
          activeRunId = resolveRunId;
          const resolveSummary = await resolveLinkedBatch({
            dbClient: pool,
            pairs,
            onEvent: event => appendPipelineEvent(pool, { runId: resolveRunId, ...event }),
            aiOptions: {
              apiKey: process.env.ANTHROPIC_API_KEY,
              model: process.env.ANTHROPIC_MODEL || 'claude-haiku-5-5',
            },
          });
          await finishPipelineRun(pool, resolveRunId, resolveSummary.failedClients.length ? 'completed_with_errors' : 'completed');
          console.log(`[RESOLVER COMPLETE] Pairs: ${resolveSummary.totalPairs} | Clients OK: ${resolveSummary.succeededClients} | Clients failed: ${resolveSummary.failedClients.length}`);
        } else {
          console.log('[RESOLVER] No linked pending pairs found for scanned job_key(s).');
        }
      }
    }

    if (summary.failedCount > 0 || summary.timedOutCount > 0) {
      process.exitCode = 1;
    }
  } finally {
    if (pool) {
      if (activeRunId) await failPipelineRunIfRunning(pool, activeRunId).catch(() => {});
      await pool.end();
    }
  }
}

if (process.argv[1] && process.argv[1].endsWith('oracle-scan-cli.mjs')) {
  main().catch((err) => {
    console.error('Fatal CLI scan error:', err);
    process.exit(1);
  });
}

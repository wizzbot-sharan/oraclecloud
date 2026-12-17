// Status: DRAFT
/* global Response */
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { startPipelineRun, appendPipelineEvent, finishPipelineRun, failPipelineRunIfRunning } from '../src/dashboard/pipeline-activity.mjs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { resolveApplicationPipeline } from '../src/resolution/resolve-pipeline.mjs';
import { saveBankUpserts } from '../src/resolution/ai-resolver.mjs';
import { getLinkedPairsForResolution, resolveLinkedBatch } from '../src/resolution/batch-resolver.mjs';
import { createTestAnswerStore, postingKeyFromUrl } from '../src/oracle/test-answer-store.mjs';
import { mockSyntheticCandidateData } from '../test/resolution/fixtures/mock-candidate.mjs';

try { process.loadEnvFile('.env'); } catch { /* optional local environment */ }

/**
 * Finds scan map filename in .diagnostics/scans/ matching canonical URL posting key
 * @param {string} scanDirectory
 * @param {string} url
 */
function findScanFileForUrl(scanDirectory, url) {
  const postingKey = postingKeyFromUrl(url); // e.g. "ibtcjb.fa.us2.oraclecloud.com|44354"
  const reqId = postingKey.split('|')[1];
  const files = fs.readdirSync(scanDirectory).filter(f => f.endsWith('-form-map.json'));

  // 1. Try matching reqId in filename
  const matched = files.find(f => f.includes(`-${reqId}-`));
  if (matched) return matched;

  // 2. Read maps to inspect canonicalKey
  for (const f of files) {
    try {
      const content = JSON.parse(fs.readFileSync(path.join(scanDirectory, f), 'utf8'));
      if (content.canonicalKey === postingKey) return f;
    } catch { /* skip */ }
  }

  throw new Error(`no_scan_map_found_for_posting_key: ${postingKey}`);
}

/**
 * Loads candidate data, question bank rows, and location metadata from Postgres.
 * @param {string} applywizzId
 */
async function loadDataFromDb(applywizzId) {
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) throw new Error('missing_database_url');

  let Client;
  try {
    const require = createRequire(process.cwd() + '/package.json');
    Client = require('pg').Client;
  } catch {
    const require = createRequire('/tmp/db-inspect/');
    Client = require('pg').Client;
  }

  const client = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await client.connect();

  try {
    // 1. resume_parsed
    const resumeRes = await client.query('SELECT * FROM public.resume_parsed WHERE LOWER(applywizz_id) = LOWER($1) LIMIT 1', [applywizzId]);
    // 2. client_onboarding_details (unified onboarding table)
    const onboardingRes = await client.query('SELECT * FROM public.client_onboarding_details WHERE LOWER(applywizz_id) = LOWER($1) LIMIT 1', [applywizzId]);
    // 3. question_bank
    const bankRes = await client.query('SELECT * FROM public.question_bank WHERE LOWER(applywizz_id) = LOWER($1)', [applywizzId]);
    // 4. reference_metadata
    const metaRes = await client.query("SELECT payload FROM public.reference_metadata WHERE key = 'oracle_us_locations' LIMIT 1");

    const onboardingRow = onboardingRes.rows[0] || null;
    return {
      rawCandidateData: {
        resumeParsed: resumeRes.rows[0] || null,
        clientOnboarding: onboardingRow,
        clientProfile: onboardingRow,
        clientAdditionalInfo: onboardingRow
      },
      candidateBankRows: bankRes.rows || [],
      locationMetadata: metaRes.rows[0]?.payload || {},
      dbClient: client
    };
  } catch (err) {
    await client.end();
    throw err;
  }
}

/**
 * Parses CLI arguments for both single-URL and multi-client batch resolution.
 * @param {string[]} args
 * @returns {{
 *   mode: 'url' | 'job_key' | 'range' | 'client' | 'all_pending',
 *   clientId: string | undefined,
 *   jobKey: string | undefined,
 *   range: string | undefined,
 *   url: string | undefined,
 *   force: boolean,
 *   dryRun: boolean,
 *   offline: boolean,
 * }}
 */
export function parseResolveCliArgs(args) {
  const flagValue = (/** @type {string} */ flag) => {
    const idx = args.indexOf(flag);
    return idx !== -1 && idx + 1 < args.length ? args[idx + 1] : undefined;
  };
  const clientId = flagValue('--client');
  const jobKey = flagValue('--job-key');
  const range = flagValue('--range');
  const url = flagValue('--url');
  const allPending = args.includes('--all-pending');

  /** @type {'url' | 'job_key' | 'range' | 'client' | 'all_pending' | null} */
  let mode = null;
  if (url) mode = 'url';
  else if (range) mode = 'range';
  else if (jobKey) mode = 'job_key';
  else if (allPending) mode = 'all_pending';
  else if (clientId) mode = 'client';

  if (!mode) {
    throw new Error('usage: node scripts/resolve-cli.mjs (--client <id> --url <url> | --job-key <key> | --range <job_a..job_b> | --client <id> | --all-pending) [--force] [--dry-run] [--offline]');
  }

  return {
    mode,
    clientId,
    jobKey,
    range,
    url,
    force: args.includes('--force'),
    dryRun: args.includes('--dry-run'),
    offline: args.includes('--offline'),
  };
}

/**
 * Main resolution CLI entry point
 * @param {string[]} args
 * @param {{ loadDataFromDbFn?: (applywizzId: string) => Promise<any>, scanDir?: string, answerDirectory?: string }} [options]
 * @returns {Promise<any>}
 */
export async function main(args, options = {}) {
  const parsed = parseResolveCliArgs(args);
  const isBatchMode = !parsed.offline && (
    parsed.mode === 'range' ||
    parsed.mode === 'all_pending' ||
    (parsed.mode === 'client' && !parsed.url) ||
    (parsed.mode === 'job_key' && !parsed.clientId)
  );

  if (isBatchMode) {
    const dbUrl = process.env.DATABASE_URL;
    if (!dbUrl) throw new Error('missing_database_url');
    let Pool;
    try {
      Pool = createRequire(process.cwd() + '/package.json')('pg').Pool;
    } catch {
      Pool = createRequire('/tmp/db-inspect/')('pg').Pool;
    }
    const pool = new Pool({ connectionString: dbUrl, max: 5, ssl: { rejectUnauthorized: false } });
    let activeRunId;
    try {
      const pairs = await getLinkedPairsForResolution(pool, {
        mode: parsed.mode === 'url' ? 'job_key' : parsed.mode,
        jobKey: parsed.jobKey,
        range: parsed.range,
        clientId: parsed.clientId,
        force: parsed.force,
      });

      if (parsed.dryRun) {
        console.log(`\n[DRY RUN] Batch resolve mode=${parsed.mode}, linked pairs=${pairs.length}`);
        pairs.forEach((p, idx) => console.log(`  ${idx + 1}. ${p.applywizzId} | ${p.jobKey}`));
        return { dryRun: true, totalPairs: pairs.length, pairs };
      }

      if (pairs.length === 0) {
        console.log('No linked (applywizz_id, job_key) pairs eligible for resolution.');
        return { totalPairs: 0, succeededClients: 0, failedClients: [], results: [] };
      }

      const runId = randomUUID();
      const dashboardIndex = args.indexOf('--dashboard-run-id');
      await startPipelineRun(pool, { id: runId, operation: 'resolve', dashboardRunId: dashboardIndex >= 0 ? args[dashboardIndex + 1] : undefined, scope: parsed.mode });
      activeRunId = runId;

      const summary = await resolveLinkedBatch({
        dbClient: pool,
        pairs,
        onEvent: event => appendPipelineEvent(pool, { runId, ...event }),
        aiOptions: {
          apiKey: process.env.ANTHROPIC_API_KEY,
          model: process.env.ANTHROPIC_MODEL || 'claude-haiku-5-5',
        },
      });
      await finishPipelineRun(pool, runId, summary.failedClients.length ? 'completed_with_errors' : 'completed');

      console.log(`\n=== Batch Resolution Summary ===`);
      console.log(`Pairs processed: ${summary.totalPairs} | Clients succeeded: ${summary.succeededClients} | Clients failed: ${summary.failedClients.length}`);
      for (const r of summary.results) {
        console.log(`  - [${r.status}] ${r.applywizzId} / ${r.jobKey} (id=${r.id}, T1=${r.tierSummary.tier1}, T2=${r.tierSummary.tier2}, T3=${r.tierSummary.tier3}, unresolved=${r.tierSummary.unresolved})`);
      }
      if (summary.failedClients.length > 0) {
        console.warn('Failed clients:');
        for (const f of summary.failedClients) console.warn(`  - ${f.applywizzId}: ${f.error}`);
        process.exitCode = 1;
      }
      return summary;
    } finally {
      if (activeRunId) await failPipelineRunIfRunning(pool, activeRunId).catch(() => {});
      await pool.end();
    }
  }

  const clientIdx = args.indexOf('--client');
  const urlIdx = args.indexOf('--url');
  const jobKeyIdx = args.indexOf('--job-key');
  const clientArg = clientIdx !== -1 ? args[clientIdx + 1] : undefined;
  let urlArg = urlIdx !== -1 ? args[urlIdx + 1] : undefined;
  const jobKeyArg = jobKeyIdx !== -1 ? args[jobKeyIdx + 1] : undefined;

  if (!clientArg || (!urlArg && !jobKeyArg)) {
    throw new Error('usage: node scripts/resolve-cli.mjs --client <applywizz_id> (--url <job_url> | --job-key <key>) [--offline]');
  }

  const applywizzId = clientArg.trim();
  const isOffline = args.includes('--offline');

  if (!urlArg && jobKeyArg) {
    if (isOffline) throw new Error('offline_mode_requires_url_flag');
    const { getUrlByJobKey } = await import('../src/jobs/job-sync.mjs');
    let Client;
    try {
      Client = createRequire(process.cwd() + '/package.json')('pg').Client;
    } catch {
      Client = createRequire('/tmp/db-inspect/')('pg').Client;
    }
    const tempClient = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
    await tempClient.connect();
    try {
      const found = await getUrlByJobKey(tempClient, jobKeyArg);
      if (!found) throw new Error(`job_key_not_found: ${jobKeyArg}`);
      urlArg = found;
    } finally {
      await tempClient.end();
    }
  }

  const url = (urlArg || '').trim();

  const scanDir = options.scanDir || path.join(process.cwd(), '.diagnostics', 'scans');
  const scanFile = findScanFileForUrl(scanDir, url);
  const scanMap = JSON.parse(fs.readFileSync(path.join(scanDir, scanFile), 'utf8'));

  let rawCandidateData = mockSyntheticCandidateData;
  let candidateBankRows = [];
  let locationMetadata = {};
  let dbClient = null;

  if (!isOffline) {
    console.log(`Connecting to database to load candidate: ${applywizzId}...`);
    const loader = options.loadDataFromDbFn || loadDataFromDb;
    const dbData = await loader(applywizzId);
    const hasResume = Boolean(dbData.rawCandidateData.resumeParsed);
    const hasOnboarding = Boolean(dbData.rawCandidateData.clientOnboarding || dbData.rawCandidateData.clientProfile);
    if (!hasResume || !hasOnboarding) {
      if (dbData.dbClient) await dbData.dbClient.end();
      if (!hasResume && !hasOnboarding) throw new Error(`candidate_not_found: ${applywizzId}`);
      if (!hasResume) throw new Error(`missing_resume_parsed: ${applywizzId}`);
      throw new Error(`missing_client_onboarding: ${applywizzId}`);
    }
    rawCandidateData = dbData.rawCandidateData;
    candidateBankRows = dbData.candidateBankRows;
    locationMetadata = dbData.locationMetadata;
    dbClient = dbData.dbClient;
  }

  console.log(`Resolving questions for URL: ${url}`);
  console.log(`Scan map: ${scanFile} (${scanMap.sections?.length} sections)`);

  const apiKey = process.env.ANTHROPIC_API_KEY;
  const aiModel = process.env.ANTHROPIC_MODEL || 'claude-haiku-5-5';
  if (apiKey) {
    console.log(`AI Resolver enabled with model: ${aiModel}`);
  } else {
    console.log(`AI Resolver disabled (no ANTHROPIC_API_KEY in environment).`);
  }

  const result = await resolveApplicationPipeline({
    scanMap,
    rawCandidateData,
    candidateBankRows,
    locationMetadata,
    aiOptions: {
      apiKey,
      model: aiModel
    }
  });

  // Save resolved answers into test-answer-store for filler
  const offlineFetch = async () => new Response('%PDF-1.4\nsynthetic', { status: 200, headers: { 'content-type': 'application/pdf' } });
  const store = createTestAnswerStore({
    scanDirectory: scanDir,
    ...(options.answerDirectory ? { directory: options.answerDirectory } : {}),
    ...(isOffline ? { fetchImpl: /** @type {typeof fetch} */ (offlineFetch) } : {})
  });
  const testClientKey = applywizzId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const testEmail = process.env.TEST_EMAIL || result.candidate.applicationMailbox.email;

  let saved;
  try {
    saved = await store.save({
      testClientKey,
      testEmail,
      scanFile,
      answers: result.answers
    });
  } catch (saveErr) {
    if (saveErr instanceof Error && saveErr.message === 'file_download_failed') {
      console.warn('[WARN] Resume file download failed (403/expired URL); saving remaining answers without file upload.');
      const nonFileAnswers = result.answers.filter(a => !(a.value && typeof a.value === 'object' && 'sourceUrl' in a.value));
      saved = await store.save({
        testClientKey,
        testEmail,
        scanFile,
        answers: nonFileAnswers
      });
    } else {
      throw saveErr;
    }
  }

  // Persist auto-save bank upserts if dbClient present
  if (dbClient && result.bankUpserts.length > 0) {
    const upsertedCount = await saveBankUpserts(dbClient, result.bankUpserts);
    console.log(`Auto-saved ${upsertedCount} new verified answers to public.question_bank.`);
    await dbClient.end();
  } else if (dbClient) {
    await dbClient.end();
  }

  console.log('\n=== Resolution Summary ===');
  console.log(`Candidate: ${result.candidate.identity.fullName} (${applywizzId})`);
  console.log(`Residential Address: ${result.location.addressLine1}, ${result.location.city}`);
  console.log(`Total questions in form: ${result.breakdown.totalQuestions}`);
  console.log(`Tier 1 (Deterministic Facts): ${result.breakdown.tier1Count} resolved`);
  console.log(`Tier 2 (Question Bank):       ${result.breakdown.tier2Count} resolved`);
  console.log(`Tier 3 (Claude AI):           ${result.breakdown.tier3Count} resolved`);
  console.log(`Total Resolved Answers:       ${result.breakdown.totalResolved}`);
  console.log(`Remaining Unresolved:         ${result.breakdown.unresolvedCount}`);

  if (result.unresolvedQuestions.length > 0) {
    console.log('\nUnresolved Fields requiring review:');
    for (const q of result.unresolvedQuestions) {
      console.log(`  - [${q.key}] ${q.label} (${q.type})`);
    }
  }

  console.log(`\n✔ Answer Set created successfully: ${saved.answerSetId}`);
  console.log('\nRun dry-run form fill with:');
  console.log(`corepack pnpm fill:dry-run --answer-set ${saved.answerSetId} --url "${url}" --headed`);

  return { answerSetId: saved.answerSetId, result };
}

if (process.argv[1]?.endsWith('resolve-cli.mjs')) {
  main(process.argv.slice(2)).catch(err => {
    console.error(`Resolution error: ${err.message}`);
    process.exit(1);
  });
}

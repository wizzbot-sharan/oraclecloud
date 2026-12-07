// Status: DRAFT
/* global fetch */
import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  extractTextFromPdf,
  parseResumeWithClaude,
  upsertResumeParsed
} from '../src/clients/resume-parser.mjs';

try { process.loadEnvFile('.env'); } catch { /* optional local environment */ }

const PARSE_DELAY_MS = 1500;
const DEFAULT_MODEL = process.env.ANTHROPIC_RESUME_MODEL || process.env.ANTHROPIC_MODEL || 'claude-3-5-haiku-20241022';

/**
 * Parses CLI flags for parse-resumes.
 * @param {string[]} args
 */
export function parseCliArgs(args) {
  const getArg = (/** @type {string} */ flag) => {
    const idx = args.indexOf(flag);
    return idx !== -1 && idx + 1 < args.length ? (args[idx + 1] || null) : null;
  };
  const clientArg = getArg('--client');
  const fileArg = getArg('--file');
  const modelArg = getArg('--model') || DEFAULT_MODEL;
  const isAll = args.includes('--all');
  const isDryRun = args.includes('--dry-run');
  const isUnparsed = args.includes('--unparsed') || (!clientArg && !fileArg && !isAll);

  return { clientArg, fileArg, modelArg, isAll, isDryRun, isUnparsed };
}

/**
 * Selects target candidates from onboarding rows and existing resume_parsed IDs.
 * @param {{
 *   parsedArgs: ReturnType<typeof parseCliArgs>,
 *   onboardingRows: Array<{ applywizz_id: string, full_name?: string|null, resume_url?: string|null }>,
 *   existingParsedIds: Set<string>
 * }} input
 */
export function selectTargets({ parsedArgs, onboardingRows, existingParsedIds }) {
  const { clientArg, fileArg, isUnparsed } = parsedArgs;
  const byLowerId = new Map(
    onboardingRows.map(r => [String(r.applywizz_id || '').trim().toLowerCase(), r])
  );

  if (fileArg) {
    const requested = clientArg || 'LOCAL_FILE';
    const matched = byLowerId.get(requested.toLowerCase());
    return [{
      applywizzId: matched?.applywizz_id || requested,
      fullName: matched?.full_name || null,
      resumeUrl: matched?.resume_url || null,
      filePath: path.resolve(fileArg)
    }];
  }

  if (clientArg) {
    const matched = byLowerId.get(clientArg.trim().toLowerCase());
    if (!matched) {
      throw new Error(`client_not_found_in_onboarding: ${clientArg}`);
    }
    return [{
      applywizzId: matched.applywizz_id,
      fullName: matched.full_name || null,
      resumeUrl: matched.resume_url || null,
      filePath: null
    }];
  }

  const targets = [];
  for (const row of onboardingRows) {
    const id = String(row.applywizz_id || '').trim();
    if (!id) continue;
    if (isUnparsed && existingParsedIds.has(id.toLowerCase())) continue;
    targets.push({
      applywizzId: id,
      fullName: row.full_name || null,
      resumeUrl: row.resume_url || null,
      filePath: null
    });
  }
  return targets;
}

/** @returns {Promise<any>} */
async function getPgClient() {
  const dbUrl = (process.env.DATABASE_URL || '').trim();
  if (!dbUrl) throw new Error('missing_database_url');
  let Client;
  try {
    Client = createRequire(process.cwd() + '/package.json')('pg').Client;
  } catch {
    Client = createRequire('/tmp/db-inspect/')('pg').Client;
  }
  const client = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await client.connect();
  return client;
}

/**
 * Fetches PDF bytes from a local file or HTTPS resume URL.
 * @param {{ filePath: string|null, resumeUrl: string|null }} target
 * @returns {Promise<Buffer>}
 */
async function loadPdfBuffer(target) {
  if (target.filePath) {
    return readFile(target.filePath);
  }
  if (!target.resumeUrl || !/^https:\/\//i.test(target.resumeUrl)) {
    throw new Error('missing_or_invalid_resume_url');
  }
  const res = await fetch(target.resumeUrl);
  if (!res.ok) {
    throw new Error(`resume_download_failed_${res.status}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

/** @param {string[]} args */
export async function main(args) {
  const parsedArgs = parseCliArgs(args);
  const apiKey = (process.env.ANTHROPIC_API_KEY || '').trim();
  if (!apiKey) throw new Error('missing_anthropic_api_key');

  const needsDb = !(parsedArgs.fileArg && parsedArgs.isDryRun);
  const dbClient = needsDb ? await getPgClient() : null;

  try {
    let onboardingRows = [];
    /** @type {Set<string>} */
    const existingParsedIds = new Set();

    if (dbClient) {
      const onboardingRes = await dbClient.query(
        'SELECT applywizz_id, full_name, resume_url FROM public.client_onboarding_details ORDER BY applywizz_id'
      );
      onboardingRows = onboardingRes.rows || [];

      const parsedRes = await dbClient.query('SELECT applywizz_id FROM public.resume_parsed');
      for (const r of parsedRes.rows || []) {
        if (r.applywizz_id) existingParsedIds.add(String(r.applywizz_id).trim().toLowerCase());
      }
    }

    const targets = selectTargets({ parsedArgs, onboardingRows, existingParsedIds });
    console.log(`[ResumeParser] Model: ${parsedArgs.modelArg}, Targets: ${targets.length}, Dry-run: ${parsedArgs.isDryRun}`);

    let successCount = 0;
    let skippedCount = 0;
    let failCount = 0;

    for (let i = 0; i < targets.length; i++) {
      const target = targets[i];
      if (!target) continue;
      console.log(`[${i + 1}/${targets.length}] Processing ${target.applywizzId}...`);

      if (!target.filePath && !target.resumeUrl) {
        console.warn(`  -> Skipped ${target.applywizzId}: no resume_url`);
        skippedCount++;
        continue;
      }

      try {
        const buffer = await loadPdfBuffer(target);
        const rawText = await extractTextFromPdf(buffer);
        if (!rawText || rawText.trim().length < 50) {
          console.warn(`  -> Skipped ${target.applywizzId}: extracted text too short`);
          skippedCount++;
          continue;
        }

        const parsed = await parseResumeWithClaude(rawText, {
          apiKey,
          model: parsedArgs.modelArg,
          clientHint: target.fullName ? { full_name: target.fullName } : {}
        });

        if (parsedArgs.isDryRun || !dbClient) {
          console.log(`  -> [Dry-run] Parsed ${target.applywizzId}: experience=${(parsed.work_experience || []).length}, education=${(parsed.education || []).length}, skills=${(parsed.skills || []).length}`);
        } else {
          await upsertResumeParsed(dbClient, target.applywizzId, parsed, rawText);
          console.log(`  -> Upserted ${target.applywizzId} into public.resume_parsed.`);
        }
        successCount++;
      } catch (err) {
        console.error(`  -> Failed ${target.applywizzId}: ${err instanceof Error ? err.message : err}`);
        failCount++;
      }

      if (i < targets.length - 1) {
        await delay(PARSE_DELAY_MS);
      }
    }

    console.log(`\n[ResumeParser] Done: success=${successCount}, skipped=${skippedCount}, failed=${failCount}`);
    if (failCount > 0) process.exitCode = 1;
  } finally {
    if (dbClient) await dbClient.end();
  }
}

if (process.argv[1]?.endsWith('parse-resumes.mjs')) {
  main(process.argv.slice(2)).catch(err => {
    console.error(`Resume parser failed: ${err instanceof Error ? err.message : err}`);
    process.exit(1);
  });
}

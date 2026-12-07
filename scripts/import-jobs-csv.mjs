// Status: DRAFT
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { importOracleJobsCsv } from '../src/jobs/job-sync.mjs';

try { process.loadEnvFile('.env'); } catch { /* optional local environment */ }

/**
 * CLI runner to import new rows from oracle_jobs.csv into public.oracle_jobs.
 * @param {string[]} args
 */
export async function main(args) {
  const dryRun = args.includes('--dry-run');
  const fileIdx = args.indexOf('--file');
  const customFile = fileIdx !== -1 ? args[fileIdx + 1] : undefined;
  const filePath = resolve(customFile || 'oracle_jobs.csv');

  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) throw new Error('missing_database_url_in_env');

  const csvText = await readFile(filePath, 'utf8');

  let Client;
  try {
    Client = createRequire(process.cwd() + '/package.json')('pg').Client;
  } catch {
    Client = createRequire('/tmp/db-inspect/')('pg').Client;
  }

  const client = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await client.connect();

  try {
    const summary = await importOracleJobsCsv(client, csvText, { dryRun });
    console.log(`\n=== CSV Import Summary (${dryRun ? 'DRY-RUN' : 'LIVE'}) ===`);
    console.log(`CSV file:         ${filePath}`);
    console.log(`Total CSV rows:   ${summary.totalCsvRows}`);
    console.log(`Skipped existing: ${summary.skippedExistingCount}`);
    console.log(`Skipped invalid:  ${summary.skippedInvalidCount}`);
    console.log(`${dryRun ? 'Would insert' : 'Inserted new'}:     ${summary.insertedCount}`);
    if (!dryRun && summary.insertedCount > 0) {
      console.log('\nNext: run "corepack pnpm sync:jobs" to assign unique job_keys.');
    }
    return summary;
  } finally {
    await client.end();
  }
}

if (process.argv[1]?.endsWith('import-jobs-csv.mjs')) {
  main(process.argv.slice(2)).catch(err => {
    console.error(`CSV import error: ${err.message}`);
    process.exit(1);
  });
}

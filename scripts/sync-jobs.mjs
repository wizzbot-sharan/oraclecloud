// Status: DRAFT
import { createRequire } from 'node:module';
import { syncOracleJobs } from '../src/jobs/job-sync.mjs';

try { process.loadEnvFile('.env'); } catch { /* optional local environment */ }

/**
 * CLI runner for oracle_jobs synchronization.
 * @param {string[]} args
 */
export async function main(args) {
  const dryRun = args.includes('--dry-run');
  const limitIdx = args.indexOf('--limit');
  const limitArg = limitIdx !== -1 ? args[limitIdx + 1] : undefined;
  const limit = limitArg ? parseInt(limitArg, 10) : undefined;

  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) {
    throw new Error('missing_database_url_in_env');
  }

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
    console.log(`\nConnecting to database... (Mode: ${dryRun ? 'DRY-RUN PREVIEW' : 'LIVE MUTATION'})`);
    const summary = await syncOracleJobs(client, { dryRun, limit });

    console.log('\n=== Synchronization Results ===');
    console.log(`Unmapped oracle_jobs found:  ${summary.unmappedCount}`);
    console.log(`Distinct URLs processed:    ${summary.distinctUrlsCount}`);
    console.log(`New jobs created in jobs:   ${summary.newJobsCount}`);
    console.log(`oracle_jobs backfilled:     ${summary.backfilledCount}`);

    if (summary.assignments.length > 0) {
      console.log('\nSample Key Assignments:');
      for (const item of summary.assignments.slice(0, 10)) {
        console.log(`  - [${item.jobKey}] ${item.isNew ? '(NEW)' : '(REUSED)'} (${item.rowCount} rows) -> ${item.jobUrl.slice(0, 75)}...`);
      }
      if (summary.assignments.length > 10) {
        console.log(`  ... and ${summary.assignments.length - 10} more.`);
      }
    }

    if (dryRun) {
      console.log('\n✔ Dry-run preview complete. No rows were inserted or updated.');
    } else {
      console.log('\n✔ Live sync complete. All unmapped jobs are now bound to canonical job_keys.');
    }

    return summary;
  } finally {
    await client.end();
  }
}

if (process.argv[1]?.endsWith('sync-jobs.mjs')) {
  main(process.argv.slice(2)).catch(err => {
    console.error(`Sync error: ${err.message}`);
    process.exit(1);
  });
}

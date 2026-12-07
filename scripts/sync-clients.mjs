// Status: DRAFT
import { createRequire } from 'node:module';
import { syncActiveClients } from '../src/clients/client-sync.mjs';

try { process.loadEnvFile('.env'); } catch { /* optional local environment */ }

/** @param {string[]} args */
async function main(args) {
  const dryRun = args.includes('--dry-run');
  const limitIdx = args.indexOf('--limit');
  const limit = limitIdx !== -1 ? Number(args[limitIdx + 1]) : undefined;

  const activeClientsUrl = (process.env.ACTIVE_CLIENTS_API_URL || '').trim();
  const onboardingApiUrl = (process.env.CLIENT_ONBOARDING_API_URL || '').trim();
  const dbUrl = (process.env.DATABASE_URL || '').trim();

  if (!activeClientsUrl) throw new Error('missing_active_clients_api_url');
  if (!onboardingApiUrl) throw new Error('missing_client_onboarding_api_url');
  if (!dryRun && !dbUrl) throw new Error('missing_database_url');

  let dbClient = null;
  if (!dryRun) {
    let Client;
    try {
      Client = createRequire(process.cwd() + '/package.json')('pg').Client;
    } catch {
      Client = createRequire('/tmp/db-inspect/')('pg').Client;
    }
    dbClient = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
    await dbClient.connect();
  }

  try {
    const result = await syncActiveClients(dbClient, {
      activeClientsUrl,
      onboardingApiUrl,
      concurrency: 5,
      batchDelayMs: 1000,
      limit,
      dryRun,
    });
    console.log(`Client sync complete (${dryRun ? 'dry-run' : 'live'}): total=${result.totalIds}, synced=${result.syncedCount}, skipped=${result.skippedCount}`);
    if (result.errors.length > 0) {
      console.warn('Sync warnings:', JSON.stringify(result.errors));
    }
  } finally {
    if (dbClient) await dbClient.end();
  }
}

if (process.argv[1]?.endsWith('sync-clients.mjs')) {
  main(process.argv.slice(2)).catch(err => {
    console.error(`Client sync failed: ${err instanceof Error ? err.message : err}`);
    process.exit(1);
  });
}

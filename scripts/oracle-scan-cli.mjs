// Status: DRAFT
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { URL } from 'node:url';
import { createRequire } from 'node:module';
import { createStealthContext } from '../src/oracle/browser-factory.mjs';
import { loginPhase } from '../src/oracle/login-phase.mjs';
import { scanFullApplication } from '../src/oracle/scan-phase.mjs';
import { getJobKeyByUrl, getUrlByJobKey, saveScannedFormTemplate } from '../src/jobs/job-sync.mjs';

try {
  process.loadEnvFile('.env');
} catch {
  // .env absent or loaded via shell
}

const email = process.env.TEST_EMAIL || process.env.ORACLE_TEST_EMAIL;
const surname = process.env.ORACLE_TEST_SURNAME;

async function getPgClient() {
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) return null;
  let Client;
  try {
    Client = createRequire(process.cwd())('pg').Client;
  } catch {
    Client = createRequire('/tmp/db-inspect/')('pg').Client;
  }
  const client = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await client.connect();
  return client;
}

/** 
 * @param {string[]} args 
 * @returns {Promise<{ targetUrl: string, explicitJobKey?: string }>}
 */
async function resolveTarget(args) {
  const urlIdx = args.indexOf('--url');
  const specifiedUrl = urlIdx !== -1 ? args[urlIdx + 1] : undefined;
  if (specifiedUrl) {
    return { targetUrl: specifiedUrl };
  }
  const jobKeyIdx = args.indexOf('--job-key');
  const jobKey = jobKeyIdx !== -1 ? args[jobKeyIdx + 1] : undefined;
  if (jobKey) {
    const client = await getPgClient();
    if (client) {
      try {
        const foundUrl = await getUrlByJobKey(client, jobKey);
        if (foundUrl) return { targetUrl: foundUrl, explicitJobKey: jobKey };
      } finally {
        await client.end();
      }
    }
    throw new Error(`job_key_not_found_in_jobs: ${jobKey}`);
  }
  // Default to Vertiv or American Express if not specified
  return { targetUrl: 'https://egup.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/requisitions/preview/20285788' };
}

async function main() {
  const { targetUrl, explicitJobKey } = await resolveTarget(process.argv.slice(2));
  if (!targetUrl) throw new Error('No target URL specified');
  const urlObj = new URL(targetUrl);
  const slug = `${urlObj.hostname.split('.')[0]}-${urlObj.pathname.split('/').filter(Boolean).pop()}`;

  console.log(`\n======================================================`);
  console.log(`[SCANNER] Starting autonomous scan for ${slug}`);
  console.log(`URL: ${targetUrl}`);
  if (explicitJobKey) {
    console.log(`Job Key: ${explicitJobKey}`);
  }
  console.log(`======================================================\n`);

  if (!email) throw new Error('Missing TEST_EMAIL or ORACLE_TEST_EMAIL in environment');

  const outputDir = join(process.cwd(), '.diagnostics', 'scans');
  await mkdir(outputDir, { recursive: true });

  const isHeaded = process.argv.includes('--headed');
  const session = await createStealthContext({
    persistent: false,
    headless: !isHeaded,
  });
  const { page } = session;

  try {
    console.log(`Step 1: Logging in via loginPhase...`);
    await loginPhase({ page, url: targetUrl, email, surname });
    console.log(`Logged in successfully: reached ${page.url()}`);

    // Allow Oracle JET to complete hydration
    console.log(`Waiting for Oracle JET component hydration (20s)...`);
    await page.locator('.apply-flow-section, form-builder, [data-scroll-spy="apply-flow-blocks"]').first().waitFor({ state: 'visible', timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(20000);

    console.log(`Step 2: Executing scanFullApplication...`);
    const formMap = await scanFullApplication(page);

    console.log(`\nScan Summary:`);
    console.log(`- Topology: ${formMap.topology}`);
    console.log(`- Total Sections: ${formMap.totalSections}`);
    console.log(`- Total Questions/Fields: ${formMap.totalFields}`);

    formMap.sections.forEach(s => {
      console.log(`  Section ${s.stepNumber}: "${s.sectionTitle}" (${s.fields.length} fields, ${s.conditionalBranches.length} conditionals, ${s.repeatableGroups.length} repeatables)`);
    });

    const outputPath = join(outputDir, `${slug}-form-map.json`);
    await writeFile(outputPath, JSON.stringify(formMap, null, 2), 'utf8');
    console.log(`\n✓ Saved normalized FormMap locally to: ${outputPath}`);

    // Step 3: Wire database upsert if DATABASE_URL is configured
    const client = await getPgClient();
    if (client) {
      try {
        /** @type {string | null | undefined} */
        let jobKey = explicitJobKey;
        if (!jobKey) {
          jobKey = await getJobKeyByUrl(client, targetUrl);
        }
        if (jobKey) {
          console.log(`Step 3: Upserting FormMap to database (job_key: ${jobKey})...`);
          const upsertResult = await saveScannedFormTemplate(client, jobKey, formMap);
          console.log(`✓ Saved to public.form_templates: template_id=${upsertResult.templateId}, fields=${upsertResult.fieldsCount}, branches=${upsertResult.branchesCount}, repeatables=${upsertResult.repeatableGroupsCount}`);
          
          // Also save a copy with the job_key filename for quick reference
          const jobKeyPath = join(outputDir, `${jobKey}-form-map.json`);
          await writeFile(jobKeyPath, JSON.stringify({ ...formMap, jobKey }, null, 2), 'utf8');
        } else {
          console.warn(`[WARN] No matching job_key found in public.jobs for URL: ${targetUrl}. Skipping database upsert.`);
        }
      } catch (dbErr) {
        console.error(`[WARN] Failed to upsert to database: ${dbErr instanceof Error ? dbErr.message : dbErr}`);
      } finally {
        await client.end();
      }
    }
  } catch (err) {
    const currentUrl = page ? page.url() : 'unknown';
    const screenshotPath = join(outputDir, `${slug}-error.png`);
    if (page) {
      await page.screenshot({ path: screenshotPath, fullPage: true }).catch(() => {});
      console.error(`\n======================================================`);
      console.error(`[SCANNER FAILED] Error: ${err instanceof Error ? err.message : err}`);
      console.error(`[PAGE URL]: ${currentUrl}`);
      console.error(`[ERROR SCREENSHOT]: ${screenshotPath}`);
      console.error(`======================================================\n`);
    } else {
      console.error(`Scanner error at URL [${currentUrl}]:`, err instanceof Error ? err.message : err);
    }
    process.exitCode = 1;
  } finally {
    await session.close();
  }
}

if (process.argv[1] && process.argv[1].endsWith('oracle-scan-cli.mjs')) {
  main().catch(err => {
    console.error('Fatal CLI scan error:', err);
    process.exit(1);
  });
}

// Status: DRAFT
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { URL } from 'node:url';
import { createStealthContext } from '../src/oracle/browser-factory.mjs';
import { loginPhase } from '../src/oracle/login-phase.mjs';
import { scanFullApplication } from '../src/oracle/scan-phase.mjs';

try {
  process.loadEnvFile('.env');
} catch {
  // .env absent or loaded via shell
}

const email = process.env.TEST_EMAIL || process.env.ORACLE_TEST_EMAIL;
const surname = process.env.ORACLE_TEST_SURNAME;

/** @param {string[]} args */
function getTargetUrl(args) {
  const urlIdx = args.indexOf('--url');
  if (urlIdx !== -1 && args[urlIdx + 1]) {
    return args[urlIdx + 1];
  }
  // Default to Vertiv or American Express if not specified
  return 'https://egup.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/requisitions/preview/20285788';
}

async function main() {
  const targetUrl = getTargetUrl(process.argv.slice(2));
  if (!targetUrl) throw new Error('No target URL specified');
  const urlObj = new URL(targetUrl);
  const slug = `${urlObj.hostname.split('.')[0]}-${urlObj.pathname.split('/').filter(Boolean).pop()}`;

  console.log(`\n======================================================`);
  console.log(`[SCANNER] Starting autonomous scan for ${slug}`);
  console.log(`URL: ${targetUrl}`);
  console.log(`======================================================\n`);

  if (!email) throw new Error('Missing TEST_EMAIL or ORACLE_TEST_EMAIL in environment');

  const outputDir = join(process.cwd(), '.diagnostics', 'scans');
  await mkdir(outputDir, { recursive: true });

  const isHeaded = process.argv.includes('--headed');
  const isClean = process.argv.includes('--clean-profile');
  const session = await createStealthContext({
    persistent: !isClean,
    headless: !isHeaded,
  });
  const { page } = session;

  try {
    console.log(`Step 1: Logging in via loginPhase...`);
    await loginPhase({ page, url: targetUrl, email, surname });
    console.log(`Logged in successfully: reached ${page.url()}`);

    // Allow Oracle JET to complete hydration
    console.log(`Waiting for Oracle JET component hydration (8s)...`);
    await page.waitForTimeout(8000);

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
    console.log(`\n✓ Saved normalized FormMap to: ${outputPath}`);
  } catch (err) {
    console.error(`Scanner error:`, err instanceof Error ? err.message : err);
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

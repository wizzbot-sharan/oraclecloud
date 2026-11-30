// Status: DRAFT
/* global document */
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { createStealthContext } from '../src/oracle/browser-factory.mjs';
import { loginPhase } from '../src/oracle/login-phase.mjs';
import { dryRunFillCurrentSection } from '../src/oracle/fill-phase.mjs';
import { extractVisibleFields } from '../src/oracle/scan-phase.mjs';
import { createTestAnswerStore, postingKeyFromUrl } from '../src/oracle/test-answer-store.mjs';

try { process.loadEnvFile('.env'); } catch { /* optional local environment */ }

/** Fill known pages and stop at the visible Submit control. Never clicks Submit.
 * @param {import('playwright').Page} page
 * @param {any} scanMap
 * @param {any} answerSet
 * @param {{resolveFile:(ref:string)=>Promise<any>,saveCapture:(page:import('playwright').Page)=>Promise<string>}} store
 * @param {{sectionWaitMs?:number}} [options]
 */
export async function runDryRunOnPage(page, scanMap, answerSet, store, options = {}) {
  const sectionWaitMs = options.sectionWaitMs ?? 800;
  /** @type {{answerSetId:string, postingKey:string, status:string, sections:any[], error:string|null}} */
  const report = { answerSetId: answerSet.answerSetId, postingKey: answerSet.postingKey, status: 'started', sections: [], error: null };
  for (const [index, section] of scanMap.sections.entries()) {
    /** @type {{key:string, filledKeys:string[], skippedKeys:string[], unmappedLive:string[], capture:string|null, status:string, failure?:{questionKey:string,controlType:string,stage:string,completedKeys:string[]}}} */
    const sectionReport = { key: section.key, filledKeys: [], skippedKeys: [], unmappedLive: [], capture: null, status: 'started' };
    report.sections.push(sectionReport);
    try {
      const answers = answerSet.answers.filter((/** @type {any} */ answer) => [
        ...(section.fields || []),
        ...(section.conditionalBranches || []).flatMap((/** @type {any} */ branch) => branch.revealedFields || []),
        ...(section.repeatableGroups || []).flatMap((/** @type {any} */ group) => group.subFields || []),
      ].some((/** @type {any} */ field) => field.key === answer.questionKey));
      const result = await dryRunFillCurrentSection(page, section, answers, { resolveFile: ref => store.resolveFile(ref) });
      sectionReport.filledKeys = result.filledKeys;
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
      await next.click();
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

/** @param {string[]} args */
async function main(args) {
  const answerSetId = args[args.indexOf('--answer-set') + 1];
  const url = args[args.indexOf('--url') + 1];
  if (!args.includes('--answer-set') || !args.includes('--url') || !answerSetId || !url) throw new Error('usage_answer_set_and_url_required');
  const email = process.env.TEST_EMAIL || process.env.ORACLE_TEST_EMAIL;
  if (!email) throw new Error('missing_test_email');
  const store = createTestAnswerStore({ scanDirectory: join(process.cwd(), '.diagnostics', 'scans') });
  const { answerSet, scanMap } = await store.load(answerSetId, { testEmail: email });
  if (postingKeyFromUrl(url) !== answerSet.postingKey) throw new Error('posting_mismatch');
  const headed = args.includes('--headed');
  const session = await createStealthContext({ persistent: false, headless: !headed });
  try {
    await loginPhase({ page: session.page, url, email, surname: process.env.ORACLE_TEST_SURNAME });
    console.log('Login complete. Waiting for apply section to load and hydrate (20s)...');
    await session.page.waitForURL(/\/apply\/(section\/\d+|email)/, { timeout: 30000 }).catch(() => {});
    await session.page.locator('.apply-flow-section, form-builder, [data-scroll-spy="apply-flow-blocks"]').first().waitFor({ state: 'visible', timeout: 30000 }).catch(() => {});
    await session.page.waitForTimeout(20000); // 20s wait for Oracle JET component & dropdown hydration
    const report = await runDryRunOnPage(session.page, scanMap, answerSet, store, { sectionWaitMs: 20000 });
    const reportFile = await store.saveReport(report);
    console.log(`Dry-run status: ${report.status}${report.error ? ` (${report.error})` : ''}`);
    for (const section of report.sections) console.log(`${section.key}: ${section.status}, filled ${section.filledKeys.length}, skipped ${section.skippedKeys.length}, unmapped live ${section.unmappedLive.length}, capture ${section.capture || 'unavailable'}`);
    console.log(`Private report: ${join(store.directory, 'reports', reportFile)}`);
    console.log(`Private captures: ${join(store.directory, 'captures')}`);
    if (headed) {
      const terminal = createInterface({ input: process.stdin, output: process.stdout });
      try { await terminal.question('Inspect Oracle in the browser, then press Enter to close it. '); } finally { terminal.close(); }
    }
    if (report.status !== 'submit_visible') process.exitCode = 1;
  } finally { await session.close(); }
}

if (process.argv[1]?.endsWith('oracle-fill-cli.mjs')) {
  main(process.argv.slice(2)).catch(error => {
    const code = error instanceof Error ? error.message : 'fill_failed';
    console.error(`Dry-run error: ${/^[a-z_]+$/.test(code) ? code : 'fill_failed'}`);
    process.exitCode = 1;
  });
}

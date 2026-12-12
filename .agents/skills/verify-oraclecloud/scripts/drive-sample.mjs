// Status: DRAFT
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptPath = fileURLToPath(import.meta.url);
const skillDir = resolve(dirname(scriptPath), '..');
const projectRoot = resolve(skillDir, '../../..');
const runId = process.argv[2] || '';
if (!/^[a-zA-Z0-9_-]{1,40}$/.test(runId)) throw new Error('run_id_required_or_invalid');
const runDir = join(tmpdir(), `oraclecloud-verify-${runId}`);
const runtime = JSON.parse(await readFile(join(runDir, 'runtime.json'), 'utf8'));
if (runtime.runId !== runId || runtime.runDir !== runDir) throw new Error('run_metadata_mismatch');
await mkdir(runtime.evidenceDir, { recursive: true });

const require = createRequire(join(projectRoot, 'package.json'));
const { chromium } = require('playwright');
const { createTestAnswerStore } = await import(new URL('../../../../src/oracle/test-answer-store.mjs', import.meta.url));
const store = createTestAnswerStore({
  directory: runtime.storeDir,
  scanDirectory: join(runtime.appRoot, '.diagnostics', 'scans'),
});
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.origin === runtime.baseUrl ? route.continue() : route.abort();
  });
  await page.goto(runtime.baseUrl, { waitUntil: 'domcontentloaded' });
  await page.locator('[data-question="verify:first-name"]').waitFor();
  await page.screenshot({ path: join(runtime.evidenceDir, 'before.png'), fullPage: true });
  await writeFile(join(runtime.evidenceDir, 'before.aria.txt'), await page.locator('body').ariaSnapshot());

  await page.locator('#testClientKey').fill('verification-client');
  await page.locator('[data-question="verify:first-name"]').fill('Synthetic Candidate');
  await page.locator('#saveAnswerSet').click();
  await page.locator('#saveStatus').getByText(/Saved answer set/).waitFor();
  const saveStatus = await page.locator('#saveStatus').innerText();
  const answerSetId = saveStatus.match(/[0-9a-f-]{36}/i)?.[0];
  if (!answerSetId) throw new Error('saved_answer_set_id_missing');
  const saved = await store.load(answerSetId, { testEmail: runtime.testEmail });
  const persisted = saved.answerSet.answers.some(answer => answer.questionKey === 'verify:first-name' && answer.value === 'Synthetic Candidate');
  if (!persisted) throw new Error('synthetic_answer_not_persisted');
  await page.screenshot({ path: join(runtime.evidenceDir, 'after-save.png'), fullPage: true });
  await writeFile(join(runtime.evidenceDir, 'after-save.aria.txt'), await page.locator('body').ariaSnapshot());

  await page.locator('#loadAnswerSetId').fill(answerSetId);
  await page.locator('#loadAnswerSet').click();
  await page.locator('#saveStatus').getByText(/Loaded saved answer set/).waitFor();
  const restoredValue = await page.locator('[data-question="verify:first-name"]').inputValue();
  if (restoredValue !== 'Synthetic Candidate') throw new Error('saved_answer_not_restored_in_ui');
  await page.screenshot({ path: join(runtime.evidenceDir, 'after-reload.png'), fullPage: true });
  await writeFile(join(runtime.evidenceDir, 'after-reload.aria.txt'), await page.locator('body').ariaSnapshot());

  await writeFile(join(runtime.evidenceDir, 'proof.json'), `${JSON.stringify({
    status: 'passed',
    runId,
    feature: 'save-and-reload-dummy-answer-set',
    baseUrl: runtime.baseUrl,
    sourceHash: runtime.sourceHash,
    answerSetId,
    persistedSyntheticAnswer: persisted,
    restoredValueMatches: restoredValue === 'Synthetic Candidate',
    externalRequestsBlocked: true,
    databaseConnected: false,
    dryFill: true,
    completedAt: new Date().toISOString(),
  }, null, 2)}\n`);
  console.log(JSON.stringify({ status: 'passed', answerSetId, evidenceDir: runtime.evidenceDir, persisted, restored: true }));
} finally {
  await browser.close();
}

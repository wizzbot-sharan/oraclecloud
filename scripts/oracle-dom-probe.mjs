// Status: DRAFT
/* global window, document */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { loginPhase } from '../src/oracle/login-phase.mjs';

try {
  process.loadEnvFile('.env');
} catch {
  // .env absent or loaded via shell
}

const email = process.env.TEST_EMAIL || process.env.ORACLE_TEST_EMAIL;
const surname = process.env.ORACLE_TEST_SURNAME;

const SAMPLE_URLS = [
  'https://hcal.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_xx/requisitions/preview/2406',
  'https://iazbqy.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/requisitions/preview/2004976',
  'https://iazuqy.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/11433',
  'https://fa-evmr-saasfaprod1.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/requisitions/preview/42110',
  'https://ehpv.fa.em2.oraclecloud.com:443/hcmUI/CandidateExperience/en/job/28277',
  'https://fa-exty-saasfaprod1.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/job/120445/?utm_medium=jobshare',
];

/** @typedef {import('playwright').Page} Page */

/**
 * @typedef {{
 *   url: string,
 *   pageTitle: string,
 *   stepIndicator: string | null,
 *   heading: string | null,
 *   ojTagsFound: string[],
 *   groupings: Array<{ tag: string, className: string, title: string | null, childCount: number }>,
 *   fields: Array<{ index: number, tag: string, type: string, id: string, name: string, label: string, required: boolean, options: string[], placeholder: string, helpText: string }>,
 *   visibleButtons: string[],
 *   isFinalSubmitPage: boolean,
 *   screenshot?: string,
 *   validationBlockers?: string[],
 * }} SectionData
 */

/**
 * @typedef {{
 *   targetUrl: string,
 *   timestamp: string,
 *   sections: SectionData[],
 *   error?: string,
 *   errorScreenshot?: string,
 *   errorPageUrl?: string,
 * }} PostingReport
 */

/** @param {string[]} args */
function getTargetUrls(args) {
  const urlIdx = args.indexOf('--url');
  if (urlIdx !== -1 && args[urlIdx + 1]) {
    return [args[urlIdx + 1]];
  }
  const allIdx = args.indexOf('--all');
  if (allIdx !== -1) {
    return SAMPLE_URLS;
  }
  return [SAMPLE_URLS[0]];
}

/** @param {Page} page @returns {Promise<SectionData>} */
async function inspectSectionDom(page) {
  return page.evaluate(() => {
    /** @type {Record<string, unknown>} */
    const result = {};

    result.url = window.location.href;
    result.pageTitle = document.title;

    const progressEl = document.querySelector('.apply-flow-train, [role="progressbar"], .oj-train');
    result.stepIndicator = progressEl ? (progressEl.textContent || '').trim().replace(/\s+/g, ' ') : null;

    const mainHeading = document.querySelector('main h1, main h2, [role="main"] h1, [role="main"] h2');
    result.heading = mainHeading ? (mainHeading.textContent || '').trim() : null;

    const allCustomEls = Array.from(document.querySelectorAll('*'))
      .map(el => el.tagName.toLowerCase())
      .filter(tag => tag.startsWith('oj-'));
    result.ojTagsFound = Array.from(new Set(allCustomEls));

    result.groupings = Array.from(document.querySelectorAll('oj-form-layout, fieldset, [role="group"], .oj-panel, .apply-flow-section'))
      .map(container => {
        const titleEl = container.querySelector('legend, h2, h3, h4, .oj-form-layout-label, .oj-panel-title');
        return {
          tag: container.tagName.toLowerCase(),
          className: container.className,
          title: titleEl ? (titleEl.textContent || '').trim() : null,
          childCount: container.children.length,
        };
      });

    /** @type {Array<Record<string, unknown>>} */
    const fields = [];
    const fieldNodes = document.querySelectorAll(
      'input:not([type="hidden"]), textarea, select, oj-input-text, oj-select-single, oj-select-many, oj-radioset, oj-checkboxset, oj-input-date, [role="textbox"], [role="combobox"], [role="radiogroup"]'
    );

    fieldNodes.forEach((node, idx) => {
      const tag = node.tagName.toLowerCase();
      if (tag === 'button' || node.getAttribute('type') === 'button' || node.getAttribute('type') === 'submit') return;

      const id = node.id || '';
      const name = node.getAttribute('name') || '';
      const type = node.getAttribute('type') || tag;
      const ariaLabel = node.getAttribute('aria-label') || '';
      const ariaRequired = node.getAttribute('aria-required') === 'true' || node.hasAttribute('required');

      let labelText = ariaLabel;
      if (!labelText && id) {
        const associatedLabel = document.querySelector(`label[for="${id}"], oj-label[for="${id}"]`);
        if (associatedLabel) labelText = (associatedLabel.textContent || '').trim();
      }
      if (!labelText) {
        const parentLabel = node.closest('label, oj-label, .oj-form-layout-item');
        if (parentLabel) {
          const lbl = parentLabel.querySelector('label, .oj-label-text, legend');
          if (lbl) labelText = (lbl.textContent || '').trim();
        }
      }

      /** @type {string[]} */
      const options = [];
      if (tag === 'select') {
        const optElements = node.querySelectorAll('option');
        optElements.forEach(o => {
          const txt = (o.textContent || '').trim();
          if (txt && !txt.startsWith('Select')) options.push(txt);
        });
      } else if (tag === 'oj-select-single' || tag === 'oj-select-many' || node.getAttribute('role') === 'combobox') {
        const opts = node.querySelectorAll('oj-option, [role="option"]');
        opts.forEach(o => options.push((o.textContent || '').trim()));
      } else if (tag === 'oj-radioset' || node.getAttribute('role') === 'radiogroup' || tag === 'oj-checkboxset') {
        const labels = node.querySelectorAll('oj-option, label, [role="radio"], [role="checkbox"]');
        labels.forEach(l => {
          const txt = (l.textContent || '').trim();
          if (txt) options.push(txt);
        });
      }

      const isRequired = ariaRequired || (labelText && labelText.includes('*'));

      fields.push({
        index: idx + 1,
        tag,
        type,
        id,
        name,
        label: labelText.replace(/\s+/g, ' '),
        required: Boolean(isRequired),
        options: Array.from(new Set(options)),
        placeholder: node.getAttribute('placeholder') || '',
        helpText: (node.getAttribute('aria-description') || node.getAttribute('title') || '').trim(),
      });
    });

    result.fields = fields;

    const buttons = Array.from(document.querySelectorAll('button, [role="button"], a.oj-button'))
      .map(b => (b.textContent || '').trim())
      .filter(Boolean);
    result.visibleButtons = Array.from(new Set(buttons));

    result.isFinalSubmitPage = buttons.some(b => /^(submit|submit application)$/i.test(b.trim()));

    return /** @type {SectionData} */ (result);
  });
}

/** @param {Page} page */
async function clickNextSection(page) {
  const nextBtn = page.getByRole('button', { name: /^(next|continue|forward|save and continue|save & continue)$/i }).first();
  if (await nextBtn.isVisible().catch(() => false)) {
    await nextBtn.click({ timeout: 5000 });
    return true;
  }
  const arrow = page.locator('button.apply-flow-pagination__button').last();
  if (await arrow.isVisible().catch(() => false)) {
    await arrow.click({ timeout: 5000 });
    return true;
  }
  const nextLink = page.getByRole('link', { name: /^(next|continue)$/i }).first();
  if (await nextLink.isVisible().catch(() => false)) {
    await nextLink.click({ timeout: 5000 });
    return true;
  }
  return false;
}

const args = process.argv.slice(2);
const urlsToProbe = getTargetUrls(args);

const outDir = join(process.cwd(), '.diagnostics');
await mkdir(outDir, { recursive: true });

console.log(`Starting Oracle DOM Probe across ${urlsToProbe.length} target URL(s)...`);
console.log(`Test Mailbox: ${email}`);

const browser = await chromium.launch({ headless: true });

try {
  for (let uIdx = 0; uIdx < urlsToProbe.length; uIdx++) {
    const targetUrl = urlsToProbe[uIdx] || '';
    const parsed = new globalThis.URL(targetUrl);
    const reqId = targetUrl.match(/\/(?:preview|job)\/(\d+)/)?.[1] || 'req';
    const tenant = parsed.hostname.split('.')[0] || 'tenant';
    const slug = `${tenant}-${reqId}`;

    console.log(`\n============================================================`);
    console.log(`[Target ${uIdx + 1}/${urlsToProbe.length}] ${slug} -> ${targetUrl}`);
    console.log(`============================================================`);

    const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, permissions: [] });
    const page = await context.newPage();

    /** @type {PostingReport} */
    const postingReport = {
      targetUrl,
      timestamp: new Date().toISOString(),
      sections: [],
    };

    try {
      console.log(`- Logging in via loginPhase...`);
      await loginPhase({ page, url: targetUrl, email: email || '', surname });
      console.log(`- Reached initial application page: ${page.url()}`);

      let sectionNum = 1;
      const MAX_SECTIONS = 8;

      while (sectionNum <= MAX_SECTIONS) {
        console.log(`\n--- Inspecting Section ${sectionNum} (URL: ${page.url()}) ---`);
        await page.waitForTimeout(8000);

        const sectionData = await inspectSectionDom(page);
        console.log(`  Heading: "${sectionData.heading || 'N/A'}"`);
        console.log(`  Train/Step: "${sectionData.stepIndicator || 'N/A'}"`);
        console.log(`  OJ Tags Found: [${sectionData.ojTagsFound.join(', ')}]`);
        console.log(`  Total Fields Detected: ${sectionData.fields.length}`);
        console.log(`  Buttons: [${sectionData.visibleButtons.join(', ')}]`);

        const shotPath = join(outDir, `${slug}-sec-${sectionNum}.png`);
        const mask = [page.locator('input, textarea, [contenteditable="true"]'), page.getByText(email || '', { exact: false })];
        await page.screenshot({ path: shotPath, mask, timeout: 5000 }).catch(() => {});
        sectionData.screenshot = shotPath;

        postingReport.sections.push(sectionData);

        if (sectionData.isFinalSubmitPage) {
          console.log(`  >>> Final submit page detected! Halting traversal safely (no submit).`);
          break;
        }

        console.log(`  Attempting to click Next to proceed to section ${sectionNum + 1}...`);
        const priorUrl = page.url();
        const clicked = await clickNextSection(page);
        if (!clicked) {
          console.log(`  No Next button found. Stopping section traversal.`);
          break;
        }

        await page.waitForTimeout(4000);
        if (page.url() === priorUrl) {
          const errorMsg = await page.locator('.oj-message-detail, .oj-form-layout-error, [role="alert"]').allInnerTexts().catch(() => []);
          console.log(`  Traversal halted at section ${sectionNum}: Page did not advance.`);
          if (errorMsg.length) {
            console.log(`  Validation message(s): ${errorMsg.join(' | ')}`);
            sectionData.validationBlockers = errorMsg;
          }
          break;
        }

        sectionNum++;
      }
    } catch (err) {
      console.error(`- Error probing ${targetUrl}:`, err instanceof Error ? err.message : String(err));
      postingReport.error = err instanceof Error ? err.message : String(err);
      const errShot = join(outDir, `${slug}-error.png`);
      await page.screenshot({ path: errShot }).catch(() => {});
      postingReport.errorScreenshot = errShot;
      postingReport.errorPageUrl = page.url();
    } finally {
      const reportFile = join(outDir, `${slug}-report.json`);
      await writeFile(reportFile, JSON.stringify(postingReport, null, 2), 'utf8');
      console.log(`Saved report to ${reportFile}`);
      await context.close();
    }
  }
} finally {
  await browser.close();
  console.log(`\nExploration completed. All reports and screenshots saved in .diagnostics/`);
}

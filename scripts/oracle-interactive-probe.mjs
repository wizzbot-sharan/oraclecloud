// Status: DRAFT
/* global document */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { URL } from 'node:url';
import { chromium } from 'playwright';
import { loginPhase } from '../src/oracle/login-phase.mjs';

try {
  process.loadEnvFile('.env');
} catch {
  // .env absent or loaded via shell
}

const email = process.env.TEST_EMAIL || process.env.ORACLE_TEST_EMAIL;
const surname = process.env.ORACLE_TEST_SURNAME;

const TARGET_URLS = [
  // Carrier (SPA)
  'https://iazuqy.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/11433',
  // American Express (Multi-Page Wizard)
  'https://egug.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/job/26013784/?utm_medium=jobboard&utm_source=LinkedIn',
];

/** @typedef {import('playwright').Page} Page */

/**
 * @typedef {{
 *   triggerQuestion: string,
 *   triggerName: string,
 *   optionSelected: string,
 *   revealedFields: Array<{ name: string, label: string, type: string }>,
 *   screenshotPath?: string,
 * }} ConditionalRule
 */

/**
 * @typedef {{
 *   id: string,
 *   name: string,
 *   label: string,
 *   containerTag: string,
 *   optionsFound: string[],
 *   optionCount: number,
 * }} DropdownDetail
 */

/**
 * @typedef {{
 *   entityName: string,
 *   triggerButtonText: string,
 *   containerType: 'dialog' | 'inline' | 'unknown',
 *   dialogTitle: string | null,
 *   fields: Array<{ name: string, label: string, type: string, required: boolean }>,
 *   buttons: string[],
 *   emptyStateRepresentation: string,
 *   screenshotPath?: string,
 * }} RepeatableDetail
 */

/**
 * @typedef {{
 *   targetUrl: string,
 *   timestamp: string,
 *   flowType: 'single-page' | 'multi-page',
 *   sectionsTraversed: number,
 *   conditionals: ConditionalRule[],
 *   dropdowns: DropdownDetail[],
 *   repeatables: RepeatableDetail[],
 *   error?: string,
 *   errorScreenshot?: string,
 * }} InteractiveReport
 */

/** @param {string[]} args */
function getTargetUrls(args) {
  const urlIdx = args.indexOf('--url');
  if (urlIdx !== -1 && args[urlIdx + 1]) {
    return [args[urlIdx + 1]];
  }
  return TARGET_URLS;
}

/**
 * Helper to get a stable snapshot of all visible form inputs
 * @param {Page} page
 * @returns {Promise<Array<{ id: string, name: string, label: string, type: string }>>}
 */
async function getVisibleFieldSnapshot(page) {
  return page.evaluate(() => {
    const nodes = Array.from(document.querySelectorAll('input:not([type="hidden"]), textarea, select, [role="textbox"], [role="radiogroup"]'));
    return nodes
      .filter(el => {
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      })
      .map(el => {
        const id = el.id || '';
        const name = el.getAttribute('name') || '';
        const type = el.getAttribute('type') || el.tagName.toLowerCase();
        let label = el.getAttribute('aria-label') || '';
        if (!label && id) {
          const l = document.querySelector(`label[for="${id}"]`);
          if (l) label = (l.textContent || '').trim();
        }
        if (!label) {
          const parent = el.closest('.input-row, .oj-form-layout-item, .apply-flow-section-row');
          const l = parent?.querySelector('label, .oj-label-text, legend');
          if (l) label = (l.textContent || '').trim();
        }
        return { id, name, label, type };
      });
  });
}

/**
 * Probe all radio groups for conditional sub-questions
 * @param {Page} page
 * @param {string} slug
 * @param {string} outputDir
 * @param {number} sectionNum
 * @returns {Promise<ConditionalRule[]>}
 */
async function probeRadioConditionals(page, slug, outputDir, sectionNum) {
  /** @type {ConditionalRule[]} */
  const conditionals = [];

  const allGroups = await page.$$('[role="radiogroup"], .input-row--radiogroup, .apply-flow-input-radio-list, oj-radioset');
  /** @type {import('playwright').ElementHandle<Element>[]} */
  const radioGroups = [];
  for (const g of allGroups) {
    if (await g.isVisible()) radioGroups.push(g);
  }
  console.log(`[${slug}] Found ${radioGroups.length} visible radio groups in section ${sectionNum}.`);

  let gIdx = 0;
  for (const group of radioGroups) {
    gIdx++;
    const groupInfo = await group.evaluate(el => {
      const parentRow = el.closest('.input-row, .apply-flow-section-row, [role="group"]');
      const labelEl = parentRow?.querySelector('legend, label, .oj-label-text, .apply-flow-input-radio-list__title');
      const question = labelEl ? (labelEl.textContent || '').trim().replace(/\s+/g, ' ') : '';
      const name = el.getAttribute('name') || el.id || '';
      return { question, name };
    });

    // Skip personal title pickers
    if (/Doctor|Miss|Mr\.|Mrs\./i.test(groupInfo.question)) continue;

    const allOptions = await group.$$('label, .apply-flow-input-radio__button, input[type="radio"]');
    /** @type {import('playwright').ElementHandle<Element>[]} */
    const options = [];
    for (const opt of allOptions) {
      if (await opt.isVisible()) options.push(opt);
    }
    if (options.length === 0) continue;

    console.log(`[${slug}] Probing radiogroup: "${groupInfo.question || groupInfo.name}" (${options.length} options)`);

    // Baseline snapshot before interacting with this group
    const baseSnapshot = await getVisibleFieldSnapshot(page);
    const baseIds = new Set(baseSnapshot.map(f => f.id || f.name || f.label));

    let oIdx = 0;
    for (const opt of options) {
      oIdx++;
      const optText = (await opt.textContent() || '').trim();
      if (!optText) continue;

      try {
        await opt.click({ force: true, timeout: 5000 });
        await page.waitForTimeout(600); // Settle Oracle JET event loop

        const newSnapshot = await getVisibleFieldSnapshot(page);
        const revealed = newSnapshot.filter(f => {
          const key = f.id || f.name || f.label;
          return !baseIds.has(key) && f.type !== 'radio';
        });

        if (revealed.length > 0) {
          console.log(`  🎯 Conditional found! Option "${optText}" revealed ${revealed.length} fields:`, revealed.map(r => r.label || r.name));
          const shotName = `${slug}-sec-${sectionNum}-cond-rg${gIdx}-opt${oIdx}.png`;
          const shotPath = join(outputDir, shotName);
          await page.screenshot({ path: shotPath, fullPage: false });

          conditionals.push({
            triggerQuestion: groupInfo.question,
            triggerName: groupInfo.name,
            optionSelected: optText,
            revealedFields: revealed,
            screenshotPath: shotPath,
          });
        }
      } catch (err) {
        console.warn(`  Warning: failed to click option "${optText}":`, err instanceof Error ? err.message : err);
      }
    }
  }

  return conditionals;
}

/**
 * Probe non-address dropdowns
 * @param {Page} page
 * @param {string} slug
 * @returns {Promise<DropdownDetail[]>}
 */
async function probeNonAddressDropdowns(page, slug) {
  /** @type {DropdownDetail[]} */
  const dropdownDetails = [];

  // Find select / combobox elements outside address fieldset
  const allDropdowns = await page.$$('oj-select-single:not(fieldset.address-form__group *), oj-combobox-one:not(fieldset.address-form__group *), [role="combobox"]:not(fieldset.address-form__group *)');
  /** @type {import('playwright').ElementHandle<Element>[]} */
  const dropdowns = [];
  for (const dd of allDropdowns) {
    if (await dd.isVisible()) dropdowns.push(dd);
  }
  console.log(`[${slug}] Found ${dropdowns.length} visible non-address dropdown elements.`);

  let i = 0;
  for (const dd of dropdowns) {
    i++;
    try {
      const meta = await dd.evaluate(el => {
        const id = el.id || '';
        const name = el.getAttribute('name') || '';
        const tag = el.tagName.toLowerCase();
        let label = el.getAttribute('aria-label') || '';
        if (!label) {
          const row = el.closest('.input-row, .oj-form-layout-item');
          const l = row?.querySelector('label, .oj-label-text');
          if (l) label = (l.textContent || '').trim();
        }
        return { id, name, tag, label };
      });

      // Click to open popup: prefer arrow or inner input
      const trigger = (await dd.$('.oj-select-arrow, input, [role="combobox"]')) || dd;
      await trigger.click({ timeout: 5000 });
      await page.waitForTimeout(600);

      // Check for popup container
      const popupInfo = await page.evaluate(() => {
        const popup = document.querySelector('oj-popup, oj-listbox-results, [role="listbox"], .oj-listbox-drop, .oj-select-results');
        if (!popup) return null;
        const options = Array.from(popup.querySelectorAll('li, [role="option"], oj-option, .oj-listbox-result'))
          .map(o => (o.textContent || '').trim())
          .filter(Boolean);
        return {
          containerTag: popup.tagName.toLowerCase(),
          optionCount: options.length,
          optionsFound: options.slice(0, 15),
        };
      });

      if (popupInfo) {
        console.log(`[${slug}] Dropdown "${meta.label || meta.name}": opened ${popupInfo.containerTag} with ${popupInfo.optionCount} options.`);
        dropdownDetails.push({
          id: meta.id,
          name: meta.name,
          label: meta.label,
          containerTag: popupInfo.containerTag,
          optionsFound: popupInfo.optionsFound,
          optionCount: popupInfo.optionCount,
        });
      }

      // Close popup safely with Escape key
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
    } catch (err) {
      console.warn(`[${slug}] Error probing dropdown index ${i}:`, err instanceof Error ? err.message : err);
      await page.keyboard.press('Escape').catch(() => {});
    }
  }

  return dropdownDetails;
}

/**
 * Probe dynamic repeatables (Add Experience, Education, Skill)
 * @param {Page} page
 * @param {string} slug
 * @param {string} outputDir
 * @param {number} sectionNum
 * @returns {Promise<RepeatableDetail[]>}
 */
async function probeRepeatables(page, slug, outputDir, sectionNum) {
  /** @type {RepeatableDetail[]} */
  const repeatables = [];

  const allButtons = await page.$$('button:has-text("Add Experience"), button:has-text("Add Education"), button:has-text("Add Skill"), button:has-text("Add Language"), button:has-text("Add License")');
  /** @type {import('playwright').ElementHandle<Element>[]} */
  const triggerButtons = [];
  for (const btn of allButtons) {
    if (await btn.isVisible()) triggerButtons.push(btn);
  }
  console.log(`[${slug}] Found ${triggerButtons.length} visible repeatable triggers in section ${sectionNum}.`);

  for (const btn of triggerButtons) {
    try {
      const btnText = (await btn.textContent() || '').trim();
      const entityMatch = btnText.match(/Add\s+(\w+)/i);
      const entityName = entityMatch?.[1] || btnText;

      console.log(`[${slug}] Probing repeatable: "${btnText}"`);

      // 1. Inspect empty state before clicking
      const emptyState = await btn.evaluate(el => {
        const section = el.closest('.apply-flow-section, [role="region"], .oj-panel');
        const timeline = section?.querySelector('.oj-timeline, .apply-flow-timeline');
        const cards = section?.querySelectorAll('.apply-flow-card, .apply-flow-item');
        if (timeline) return 'timeline_empty_track';
        if (cards && cards.length > 0) return `existing_cards_${cards.length}`;
        return 'empty_placeholder_list';
      });

      // 2. Click Add button to open sub-form
      await btn.click({ timeout: 5000 });
      await page.waitForTimeout(1000);

      // 3. Inspect opened sub-form
      const subFormInfo = await page.evaluate(() => {
        const timelineContainer = document.querySelector('.standard-apply-flow-timeline-form, timeline-form-builder');
        const profileItemContainer = document.querySelector('.profile-item-content--form, .profile-item-content');
        const dialog = document.querySelector('oj-dialog:not([style*="display: none"]), [role="dialog"], .oj-dialog');
        const container = timelineContainer || profileItemContainer || dialog || document.querySelector('.apply-flow-composite-form, .apply-flow-subform');

        if (!container) return null;

        const titleEl = container.querySelector('.oj-dialog-title, h2, h3, .apply-flow-subform__title, .timeline-form-dialog__title');
        const title = titleEl ? (titleEl.textContent || '').trim() : null;

        /** @type {Array<{ name: string, label: string, type: string, required: boolean }>} */
        const fields = [];

        // A. Extract datepicker rows
        const datepickers = container.querySelectorAll('.datepicker-row');
        datepickers.forEach(dp => {
          const labelEl = dp.querySelector('.input-row__label');
          const label = labelEl ? (labelEl.textContent || '').trim().replace(/\s+/g, ' ') : (dp.getAttribute('aria-label') || '');
          const firstInput = dp.querySelector('input');
          const name = firstInput?.getAttribute('name') || '';
          const required = dp.querySelector('.input-row__label--required, .input-row__label--required-star') !== null;
          fields.push({ name, label, type: 'datepicker', required });
        });

        // B. Extract pill radio groups (cx-select-pills)
        const pillRadios = container.querySelectorAll('.cx-select-pills-container');
        pillRadios.forEach(pr => {
          const row = pr.closest('.input-row');
          const labelEl = row?.querySelector('.input-row__label');
          const label = labelEl ? (labelEl.textContent || '').trim().replace(/\s+/g, ' ') : (pr.getAttribute('aria-label') || '');
          const parentWithQa = pr.closest('[data-qa]');
          const name = parentWithQa?.getAttribute('data-qa') || '';
          const required = row?.querySelector('.input-row__label--required') !== null;
          fields.push({ name, label, type: 'radio_pills', required });
        });

        // C. Extract standard inputs, textareas, and select comboboxes
        const inputs = container.querySelectorAll('input:not([type="hidden"]):not(.datepicker-row input), textarea, select, oj-input-text, oj-select-single');
        inputs.forEach(inp => {
          const name = inp.getAttribute('name') || inp.id || '';
          if (fields.some(f => f.name === name && f.name !== '')) return;

          const type = inp.getAttribute('type') || inp.tagName.toLowerCase();
          let label = inp.getAttribute('aria-label') || '';
          if (!label && inp.id) {
            const l = container.querySelector(`label[for="${inp.id}"]`);
            if (l) label = (l.textContent || '').trim();
          }
          if (!label) {
            const row = inp.closest('.input-row, .oj-form-layout-item');
            const l = row?.querySelector('label, .oj-label-text, .input-row__label');
            if (l) label = (l.textContent || '').trim();
          }
          const required = inp.hasAttribute('required') || inp.getAttribute('aria-required') === 'true' || label.includes('*');
          fields.push({ name, label, type, required });
        });

        const buttons = Array.from(container.querySelectorAll('button'))
          .map(b => (b.textContent || '').trim())
          .filter(Boolean);

        let containerType = 'inline';
        if (dialog) containerType = 'dialog';

        return {
          containerType: /** @type {'dialog' | 'inline'} */ (containerType),
          dialogTitle: title,
          fields,
          buttons,
        };
      });

      if (subFormInfo) {
        console.log(`[${slug}] "${btnText}" opened ${subFormInfo.containerType} titled "${subFormInfo.dialogTitle}" with ${subFormInfo.fields.length} fields:`, subFormInfo.fields.map(f => f.label || f.name).slice(0, 6));

        const shotName = `${slug}-sec-${sectionNum}-repeatable-${entityName.toLowerCase()}.png`;
        const shotPath = join(outputDir, shotName);
        await page.screenshot({ path: shotPath, fullPage: false });

        repeatables.push({
          entityName,
          triggerButtonText: btnText,
          containerType: subFormInfo.containerType,
          dialogTitle: subFormInfo.dialogTitle,
          fields: subFormInfo.fields,
          buttons: subFormInfo.buttons,
          emptyStateRepresentation: emptyState,
          screenshotPath: shotPath,
        });

        // 4. Safely cancel / close the subform
        try {
          const cancelBtn = page.locator('button.cancel-btn:visible, button:has-text("Cancel"):visible, button:has-text("Discard"):visible').first();
          if (await cancelBtn.count() > 0) {
            await cancelBtn.click({ timeout: 5000 });
          } else {
            await page.keyboard.press('Escape');
          }
        } catch (cancelErr) {
          console.warn(`[${slug}] Warning: failed to click cancel button:`, cancelErr instanceof Error ? cancelErr.message : cancelErr);
          await page.keyboard.press('Escape').catch(() => {});
        }
        await page.waitForTimeout(1000);
      }
    } catch (btnErr) {
      console.warn(`[${slug}] Warning: error probing repeatable button:`, btnErr instanceof Error ? btnErr.message : btnErr);
      await page.keyboard.press('Escape').catch(() => {});
      await page.waitForTimeout(1000);
    }
  }

  return repeatables;
}

/**
 * Execute deep interactive probe on a single posting
 * @param {string} targetUrl
 * @param {string} outputDir
 * @returns {Promise<InteractiveReport>}
 */
async function runInteractiveProbe(targetUrl, outputDir) {
  const urlObj = new URL(targetUrl);
  const slug = `${urlObj.hostname.split('.')[0]}-${urlObj.pathname.split('/').filter(Boolean).pop()}`;
  console.log(`\n======================================================`);
  console.log(`[PROBE:INTERACTIVE] Starting probe for ${slug}`);
  console.log(`URL: ${targetUrl}`);
  console.log(`======================================================`);

  /** @type {InteractiveReport} */
  const report = {
    targetUrl,
    timestamp: new Date().toISOString(),
    flowType: 'single-page',
    sectionsTraversed: 1,
    conditionals: [],
    dropdowns: [],
    repeatables: [],
  };

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  try {
    if (!email) throw new Error('Missing TEST_EMAIL or ORACLE_TEST_EMAIL environment variable');

    console.log(`[${slug}] Step 1: Performing loginPhase...`);
    await loginPhase({ page, url: targetUrl, email: email || '', surname });
    console.log(`[${slug}] Logged in successfully: reached ${page.url()}`);

    // Wait 8s for complete Oracle JET hydration
    await page.waitForTimeout(8000);

    let sectionNum = 1;
    let hasNext = true;

    while (hasNext) {
      console.log(`\n[${slug}] --- Interactive Probing on Section ${sectionNum} (${page.url()}) ---`);

      // 1. Radio conditionals
      const conds = await probeRadioConditionals(page, slug, outputDir, sectionNum);
      report.conditionals.push(...conds);

      // 2. Non-address dropdowns
      const dds = await probeNonAddressDropdowns(page, slug);
      report.dropdowns.push(...dds);

      // 3. Repeatables (Experience, Education, Skills)
      const reps = await probeRepeatables(page, slug, outputDir, sectionNum);
      report.repeatables.push(...reps);

      // 4. Multi-page traversal check
      const navStatus = await page.evaluate(() => {
        /** @param {Element} el */
        const isVisible = (el) => {
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        };

        const visibleButtons = Array.from(document.querySelectorAll('button')).filter(isVisible);
        const submitBtn = visibleButtons.find(b =>
          /^\s*submit(\s+application)?\s*$/i.test((b.textContent || '').trim())
        );
        const nextBtn = visibleButtons.find(b =>
          /^\s*next\s*$/i.test((b.textContent || '').trim())
        );
        return {
          hasSubmit: Boolean(submitBtn),
          hasNext: Boolean(nextBtn),
        };
      });

      if (navStatus.hasSubmit) {
        console.log(`[${slug}] 🛑 Terminal Submit detected on section ${sectionNum}. Halting traversal safely (GATE LOCKED).`);
        hasNext = false;
      } else if (navStatus.hasNext) {
        console.log(`[${slug}] Advancing from section ${sectionNum} via Next button...`);
        report.flowType = 'multi-page';
        const nextBtn = page.locator('button:has-text("Next"):visible').first();
        await nextBtn.click({ timeout: 5000 });
        await page.waitForTimeout(4000); // Wait for transition
        sectionNum++;
        report.sectionsTraversed = sectionNum;
      } else {
        console.log(`[${slug}] No Next or Submit button found. Ending traversal.`);
        hasNext = false;
      }
    }

    const reportPath = join(outputDir, `${slug}-interactive-report.json`);
    await writeFile(reportPath, JSON.stringify(report, null, 2), 'utf8');
    console.log(`[${slug}] Saved interactive report to ${reportPath}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[${slug}] Probe error:`, msg);
    report.error = msg;
    const errShot = join(outputDir, `${slug}-error.png`);
    await page.screenshot({ path: errShot }).catch(() => {});
    report.errorScreenshot = errShot;
    const reportPath = join(outputDir, `${slug}-interactive-report.json`);
    await writeFile(reportPath, JSON.stringify(report, null, 2), 'utf8').catch(() => {});
  } finally {
    await browser.close();
  }

  return report;
}

async function main() {
  const outputDir = join(process.cwd(), '.diagnostics', 'interactive');
  await mkdir(outputDir, { recursive: true });

  const urls = getTargetUrls(process.argv.slice(2));
  console.log(`Targets selected (${urls.length}):`);
  urls.forEach((u, i) => console.log(` ${i + 1}. ${u}`));

  for (const url of urls) {
    if (url) {
      await runInteractiveProbe(url, outputDir);
    }
  }
  console.log('\nAll interactive probes finished.');
}

if (process.argv[1] && process.argv[1].endsWith('oracle-interactive-probe.mjs')) {
  main().catch(err => {
    console.error('Fatal probe runner error:', err);
    process.exit(1);
  });
}

// Status: DRAFT
/* global document, window */

/** @typedef {import('playwright').Page} Page */

/**
 * @typedef {{
 *   id: string,
 *   name: string,
 *   label: string,
 *   type: 'text' | 'textarea' | 'select' | 'datepicker' | 'radio_pills' | 'radio' | 'checkbox' | 'checkbox_group' | 'phone' | 'file' | 'unknown',
 *   required: boolean,
 *   options?: string[],
 *   parts?: {label:string, type:string, locatorHints:{selector:string}}[],
 *   placeholder?: string,
 *   validationMessage?: string,
 *   locatorHints: { selector: string, role?: string, dataQa?: string },
 * }} FormField
 */

/**
 * @typedef {{
 *   parentQuestionKey: string,
 *   parentPrompt: string,
 *   triggerOption: string,
 *   initiallyActive: boolean,
 *   revealedFields: FormField[],
 * }} ConditionalBranch
 */

/**
 * @typedef {{
 *   entityName: string,
 *   triggerButtonText: string,
 *   containerType: 'timeline-form' | 'profile-item-form' | 'oda-dialog' | 'inline',
 *   saveButtonLabel: string,
 *   cancelButtonSelector: string,
 *   subFields: FormField[],
 * }} RepeatableGroup
 */

/**
 * @typedef {{
 *   stepNumber: number,
 *   sectionTitle: string,
 *   fields: FormField[],
 *   conditionalBranches: ConditionalBranch[],
 *   repeatableGroups: RepeatableGroup[],
 *   hasSubmitButton: boolean,
 *   hasNextButton: boolean,
 * }} SectionScan
 */

/**
 * @typedef {{
 *   url: string,
 *   pageTitle: string,
 *   topology: 'single-page' | 'multi-page',
 *   totalSections: number,
 *   totalFields: number,
 *   sections: SectionScan[],
 *   scannedAt: string,
 * }} FormMap
 */

/**
 * Detect application topology based on visible navigation controls
 * @param {Page} page
 * @returns {Promise<'single-page' | 'multi-page'>}
 */
export async function detectTopology(page) {
  return page.evaluate(() => {
    /** @param {Element} el */
    const isVisible = (el) => {
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && window.getComputedStyle(el).visibility !== 'hidden';
    };

    const buttons = Array.from(document.querySelectorAll('button')).filter(isVisible);
    const hasNext = buttons.some(b => /^\s*next\s*$/i.test((b.textContent || '').trim()));
    const hasSubmit = buttons.some(b => /^\s*submit(\s+application)?\s*$/i.test((b.textContent || '').trim()));

    if (hasNext && !hasSubmit) return 'multi-page';
    return 'single-page';
  });
}

/**
 * Extract all visible form fields on the active page/section
 * @param {Page} page
 * @param {string} [scopeSelector]
 * @returns {Promise<FormField[]>}
 */
export async function extractVisibleFields(page, scopeSelector = '') {
  return page.evaluate((scope) => {
    /** @param {Element} el */
    const isVisible = (el) => {
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && window.getComputedStyle(el).visibility !== 'hidden';
    };
    const root = scope ? Array.from(document.querySelectorAll(scope)).find(isVisible) : document;
    if (!root) throw new Error('repeatable_form_missing');

    /** @type {FormField[]} */
    const fields = [];
    const seenKeys = new Set();

    // Oracle's country-code combobox and telephone input share a visual row.
    Array.from(root.querySelectorAll('.phone-row')).filter(isVisible).forEach(row => {
      const code = row.querySelector('input[role="combobox"]');
      const number = row.querySelector('input[type="tel"]');
      if (!code || !number) return;
      const name = code.getAttribute('name') || 'phoneNumber';
      seenKeys.add(name);
      fields.push({
        id: row.id || name,
        name,
        label: 'Phone Number',
        type: 'phone',
        required: row.querySelector('[required], [aria-required="true"]') !== null,
        parts: [
          { label: 'Country code', type: 'select', locatorHints: { selector: '.phone-row input[role="combobox"]' } },
          { label: number.getAttribute('aria-label') || 'Phone Number', type: 'tel', locatorHints: { selector: '.phone-row input[type="tel"]' } },
        ],
        locatorHints: { selector: '.phone-row' },
      });
    });

    // Styled checkbox inputs have zero size; their visible option rows carry the label.
    Array.from(root.querySelectorAll('.input-row--radiogroup[role="group"]')).filter(isVisible).forEach(group => {
      const choices = Array.from(group.querySelectorAll('input[type="checkbox"]'));
      if (choices.length < 2) return;
      const label = (group.querySelector('.input-row__label, legend')?.textContent || '').trim().replace(/\s+/g, ' ') || 'Checkbox choices';
      const options = choices.map(choice => (choice.getAttribute('aria-label') || choice.closest('.input-row__control-item')?.querySelector('label, .input-row__label')?.textContent || '').trim().replace(/\s+/g, ' ')).filter(Boolean);
      fields.push({ id: group.id || label, name: group.getAttribute('data-qa') || label, label, type: 'checkbox_group', required: group.querySelector('[required], [aria-required="true"]') !== null, options, locatorHints: { selector: '.input-row--radiogroup[role="group"]' } });
    });

    // 1. Datepicker rows (composite Month/Day/Year inputs)
    const datepickerRows = Array.from(root.querySelectorAll('.datepicker-row')).filter(isVisible);
    datepickerRows.forEach(dp => {
      const labelEl = dp.querySelector('.input-row__label');
      const label = labelEl ? (labelEl.textContent || '').trim().replace(/\s+/g, ' ') : (dp.getAttribute('aria-label') || '');
      const firstInput = dp.querySelector('input');
      const name = firstInput?.getAttribute('name') || firstInput?.id || label;
      const required = dp.querySelector('.input-row__label--required, .input-row__label--required-star') !== null;

      if (!seenKeys.has(name)) {
        seenKeys.add(name);
        fields.push({
          id: firstInput?.id || name,
          name,
          label,
          type: 'datepicker',
          required,
          locatorHints: { selector: `.datepicker-row:has([name="${name}"])` },
        });
      }
    });

    // 2. Pill Radio Groups (React cx-select-pills or .input-row--radiogroup)
    const pillGroups = Array.from(root.querySelectorAll('.cx-select-pills-container, .input-row--radiogroup ul[role="radiogroup"]')).filter(isVisible);
    pillGroups.forEach(pg => {
      const row = pg.closest('.input-row, [role="group"]');
      const labelEl = row?.querySelector('.input-row__label, legend, .oj-label-text');
      const label = labelEl ? (labelEl.textContent || '').trim().replace(/\s+/g, ' ') : (pg.getAttribute('aria-label') || '');
      const parentWithQa = pg.closest('[data-qa]');
      const name = parentWithQa?.getAttribute('data-qa') || row?.getAttribute('name') || label;

      const rawOptions = Array.from(pg.querySelectorAll('.cx-select-pill-name, button[role="radio"], label'))
        .map(o => (o.textContent || '').trim())
        .filter(Boolean);
      const options = Array.from(new Set(rawOptions));

      const required = row?.querySelector('.input-row__label--required, .input-row__label--required-star') !== null;

      if (!seenKeys.has(name)) {
        seenKeys.add(name);
        fields.push({
          id: name,
          name,
          label,
          type: 'radio_pills',
          required,
          options,
          locatorHints: { selector: `[data-qa="${name}"]`, role: 'radiogroup' },
        });
      }
    });

    // 3. React cx-select dropdowns
    const cxSelects = Array.from(root.querySelectorAll('.cx-select-container')).filter(isVisible);
    cxSelects.forEach(cs => {
      const input = cs.querySelector('input.cx-select-input, input[role="combobox"]');
      if (!input) return;
      const name = input.getAttribute('name') || input.id;
      if (!name || seenKeys.has(name)) return;

      const row = cs.closest('.input-row, .oj-form-layout-item');
      const labelEl = row?.querySelector('.input-row__label, label, .oj-label-text');
      const label = labelEl ? (labelEl.textContent || '').trim().replace(/\s+/g, ' ') : (input.getAttribute('aria-label') || '');
      const required = row?.querySelector('.input-row__label--required, .input-row__label--required-star') !== null;

      seenKeys.add(name);
      fields.push({
        id: input.id || name,
        name,
        label,
        type: 'select',
        required,
        locatorHints: { selector: `input[name="${name}"]`, role: 'combobox' },
      });
    });

    // 4. Standard inputs, textareas, checkboxes, files
    const standardInputs = Array.from(root.querySelectorAll('input:not([type="hidden"]):not(.datepicker-row input), textarea, select, oj-input-text, oj-select-single')).filter(inp => inp.getAttribute('type') === 'checkbox' ? isVisible(inp.closest('.input-row__control-item, .input-row') || inp) : isVisible(inp));
    standardInputs.forEach(inp => {
      const tag = inp.tagName.toLowerCase();
      if (tag === 'button' || inp.getAttribute('type') === 'button' || inp.getAttribute('type') === 'submit') return;
      if (inp.getAttribute('type') === 'checkbox' && (inp.closest('.input-row--radiogroup[role="group"]')?.querySelectorAll('input[type="checkbox"]').length || 0) > 1) return;

      const name = inp.getAttribute('name') || inp.id;
      if (!name || seenKeys.has(name)) return;

      let type = inp.getAttribute('type') || tag;
      if (tag === 'textarea' || type === 'oj-text-area') type = 'textarea';
      if (type === 'file') type = 'file';
      if (type === 'checkbox') type = 'checkbox';
      if (type === 'radio') type = 'radio';

      let label = inp.getAttribute('aria-label') || '';
      if (!label && inp.id) {
        const l = root.querySelector(`label[for="${inp.id}"]`);
        if (l) label = (l.textContent || '').trim();
      }
      if (!label) {
        const ownLabel = inp.closest('label');
        if (ownLabel) label = (ownLabel.textContent || '').trim();
      }
      if (!label) {
        const row = inp.closest('.input-row, .oj-form-layout-item, .apply-flow-section-row');
        const l = row?.querySelector('.input-row__label, label, .oj-label-text');
        if (l) label = (l.textContent || '').trim();
      }

      const required = inp.hasAttribute('required') || inp.getAttribute('aria-required') === 'true' || label.includes('*');

      seenKeys.add(name);
      fields.push({
        id: inp.id || name,
        name,
        label: label.replace(/\s+/g, ' '),
        type: /** @type {FormField['type']} */ (type),
        required,
        locatorHints: { selector: `[name="${name}"]` },
      });
    });

    return fields;
  }, scopeSelector);
}

/**
 * Probe visible radio groups for dynamic conditional questions
 * @param {Page} page
 * @returns {Promise<ConditionalBranch[]>}
 */
export async function extractConditionalTrees(page) {
  /** @type {ConditionalBranch[]} */
  const branches = [];

  const radioGroups = await page.$$('[role="radiogroup"]:visible, .input-row--radiogroup:visible, .apply-flow-input-radio-list:visible, oj-radioset:visible');

  for (const group of radioGroups) {
    if (!(await group.isVisible())) continue;

    const groupInfo = await group.evaluate(el => {
      const parentRow = el.closest('.input-row, .apply-flow-section-row, [role="group"]');
      const labelEl = parentRow?.querySelector('legend, label, .oj-label-text, .input-row__label');
      const prompt = labelEl ? (labelEl.textContent || '').trim().replace(/\s+/g, ' ') : '';
      const name = el.getAttribute('name') || el.id || prompt;
      return { prompt, name };
    });

    // Skip personal title pickers
    if (/Doctor|Miss|Mr\.|Mrs\./i.test(groupInfo.prompt)) continue;

    const options = await group.$$('label:visible, .apply-flow-input-radio__button:visible, input[type="radio"]:visible, button[role="radio"]:visible');
    if (options.length === 0) continue;

    let trigger;
    let neutral;
    let original;
    let originalText = '';
    for (const option of options) {
      const text = (await option.textContent() || '').trim();
      if (!/^(yes|no)$/i.test(text)) continue;
      if (/^yes$/i.test(text)) trigger = option;
      if (/^no$/i.test(text)) neutral = option;
      const selected = await option.evaluate(el => {
        const input = /** @type {HTMLInputElement|null} */ (el.matches('input[type="radio"]') ? el : el.querySelector('input[type="radio"]'));
        return Boolean(input?.checked || el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-pressed') === 'true' || el.classList.contains('selected'));
      });
      if (selected) {
        original = option;
        originalText = text;
      }
    }
    if (!trigger) continue;
    const initiallyActive = /^yes$/i.test(originalText);
    if (initiallyActive && !neutral) throw new Error('conditional_neutral_missing');
    if (!original && !neutral) throw new Error('conditional_restore_unavailable');

    try {
      if (initiallyActive) {
        if (!neutral) throw new Error('conditional_neutral_missing');
        await neutral.click({ force: true, timeout: 4000 });
        await page.waitForTimeout(600);
      }
      const baseKeys = new Set((await extractVisibleFields(page)).map(f => f.name || f.id || f.label));
      await trigger.click({ force: true, timeout: 4000 });
      await page.waitForTimeout(600);
      const revealed = (await extractVisibleFields(page)).filter(f => !baseKeys.has(f.name || f.id || f.label) && f.type !== 'radio');
      if (revealed.length > 0) branches.push({ parentQuestionKey: groupInfo.name, parentPrompt: groupInfo.prompt, triggerOption: 'Yes', initiallyActive, revealedFields: revealed });
    } catch {
      throw new Error('conditional_probe_failed');
    } finally {
      const restore = original || neutral;
      if (restore && !initiallyActive) {
        await restore.click({ force: true, timeout: 4000 }).catch(() => { throw new Error('conditional_restore_failed'); });
        await page.waitForTimeout(600);
      }
    }
  }

  return branches;
}

/**
 * Probe dynamic repeatables (Add Experience, Education, Skill, License)
 * @param {Page} page
 * @returns {Promise<RepeatableGroup[]>}
 */
export async function extractRepeatableSubForms(page) {
  /** @type {RepeatableGroup[]} */
  const repeatables = [];

  const triggerButtons = await page.$$('button:has-text("Add Experience"):visible, button:has-text("Add Education"):visible, button:has-text("Add Skill"):visible, button:has-text("Add Language"):visible, button:has-text("Add License"):visible');

  for (const btn of triggerButtons) {
    if (!(await btn.isVisible())) continue;

    const btnText = (await btn.textContent() || '').trim();
    const entityMatch = btnText.match(/Add\s+(\w+)/i);
    const entityName = entityMatch?.[1] || btnText;

    try {
      await btn.click({ timeout: 5000 });
      await page.waitForTimeout(1000); // Allow modal or timeline form to mount

      /** @type {Array<[string, string]>} */
      const containers = [
        ['.standard-apply-flow-timeline-form', 'timeline-form'],
        ['.profile-item-content', 'profile-item-form'],
        ['[role="dialog"]', 'oda-dialog'],
        ['oj-dialog', 'oda-dialog'],
      ];
      let scope = '';
      let containerType = 'inline';
      for (const [selector, type] of containers) {
        if (await page.locator(selector).filter({ visible: true }).first().count()) {
          scope = selector;
          containerType = type;
          break;
        }
      }
      if (!scope) throw new Error('repeatable_form_missing');
      const subFields = await extractVisibleFields(page, scope);
      if (!subFields.length) throw new Error('repeatable_fields_missing');
      const saveBtn = page.locator('.app-dialog__buttons-bar .save-btn:visible, button.save-btn:visible').first();
      const saveLabel = await saveBtn.isVisible().catch(() => false) ? (await saveBtn.textContent() || '').trim() : 'Save';

      repeatables.push({
        entityName,
        triggerButtonText: btnText,
        containerType: /** @type {RepeatableGroup['containerType']} */ (containerType),
        saveButtonLabel: saveLabel,
        cancelButtonSelector: 'button.cancel-btn:visible, button:has-text("Cancel"):visible, button:has-text("Discard"):visible',
        subFields,
      });

      // Safely dismiss sub-form via Cancel
      try {
        const cancelBtn = page.locator('button.cancel-btn:visible, button:has-text("Cancel"):visible, button:has-text("Discard"):visible').first();
        if (await cancelBtn.count() > 0) {
          await cancelBtn.click({ timeout: 4000 });
        } else {
          await page.keyboard.press('Escape');
        }
      } catch {
        await page.keyboard.press('Escape').catch(() => {});
      }
      await page.waitForTimeout(800);
    } catch {
      await page.keyboard.press('Escape').catch(() => {});
      await page.waitForTimeout(800);
      throw new Error('repeatable_probe_failed');
    }
  }

  return repeatables;
}

/**
 * Scan complete application flow across SPA or Multi-Page Wizard
 * @param {Page} page
 * @returns {Promise<FormMap>}
 */
export async function scanFullApplication(page) {
  const currentUrl = page.url();
  const pageTitle = await page.title();
  const topology = await detectTopology(page);

  /** @type {SectionScan[]} */
  const sections = [];
  let stepNumber = 1;
  let hasMore = true;

  while (hasMore) {
    const sectionTitle = await page.evaluate(() => {
      const header = document.querySelector('main h1, main h2, .apply-flow-section h2, .apply-flow-section h3');
      return header ? (header.textContent || '').trim() : document.title;
    });

    // 1. Extract visible static fields
    const fields = await extractVisibleFields(page);

    // 2. Probe dynamic conditional question trees
    const conditionalBranches = await extractConditionalTrees(page);
    const activeBranchKeys = new Set(conditionalBranches.filter(branch => branch.initiallyActive).flatMap(branch => branch.revealedFields.map(field => field.name || field.id || field.label)));
    const baseFields = fields.filter(field => !activeBranchKeys.has(field.name || field.id || field.label));

    // 3. Probe dynamic repeatable sub-forms
    const repeatableGroups = await extractRepeatableSubForms(page);

    // 4. Navigation check
    const navStatus = await page.evaluate(() => {
      /** @param {Element} el */
      const isVisible = (el) => {
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && window.getComputedStyle(el).visibility !== 'hidden';
      };

      const buttons = Array.from(document.querySelectorAll('button')).filter(isVisible);
      const submitBtn = buttons.find(b => /^\s*submit(\s+application)?\s*$/i.test((b.textContent || '').trim()));
      const nextBtn = buttons.find(b => /^\s*next\s*$/i.test((b.textContent || '').trim()));

      return {
        hasSubmit: Boolean(submitBtn),
        hasNext: Boolean(nextBtn),
      };
    });

    sections.push({
      stepNumber,
      sectionTitle,
      fields: baseFields,
      conditionalBranches,
      repeatableGroups,
      hasSubmitButton: navStatus.hasSubmit,
      hasNextButton: navStatus.hasNext,
    });

    if (navStatus.hasSubmit) {
      // Terminal submit reached - safely halt traversal (GATE LOCKED)
      hasMore = false;
    } else if (navStatus.hasNext && topology === 'multi-page') {
      const nextBtn = page.locator('button:has-text("Next"):visible').first();
      await nextBtn.click({ timeout: 5000 });
      await page.waitForTimeout(4000); // Allow Oracle route transition
      stepNumber++;
    } else {
      hasMore = false;
    }
  }

  const totalFields = sections.reduce((acc, s) => acc + s.fields.length, 0);

  return {
    url: currentUrl,
    pageTitle,
    topology,
    totalSections: sections.length,
    totalFields,
    sections,
    scannedAt: new Date().toISOString(),
  };
}

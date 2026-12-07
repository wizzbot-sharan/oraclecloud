// Status: DRAFT
/* global document, window, Node */

/** @typedef {import('playwright').Page} Page */

/**
 * @typedef {{
 *   id: string,
 *   name: string,
 *   label: string,
 *   type: 'text' | 'textarea' | 'select' | 'datepicker' | 'radio_pills' | 'radio' | 'checkbox' | 'checkbox_group' | 'phone' | 'file' | 'url' | 'unknown',
 *   required: boolean,
 *   multiple?: boolean,
 *   options?: string[],
 *   parts?: {label:string, type:string, part?:string, locatorHints:{selector:string}}[],
 *   placeholder?: string,
 *   validationMessage?: string,
 *   key?: string,
 *   context?: {sectionTitle?:string, heading:string, parentKey?:string},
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
 *   key?: string,
 *   context?: {sectionTitle?:string, heading:string},
 * }} ConditionalBranch
 */

/**
 * @typedef {{
 *   entityName: string,
 *   triggerButtonText: string,
 *   containerType: 'timeline-form' | 'profile-item-form' | 'oda-dialog' | 'inline' | 'inline-links',
 *   saveButtonLabel?: string,
 *   cancelButtonSelector?: string,
 *   parentRequired?: boolean | null,
 *   subFields: FormField[],
 *   key?: string,
 *   context?: {sectionTitle?:string, heading:string},
 * }} RepeatableGroup
 */

/**
 * @typedef {{
 *   stepNumber: number,
 *   key?: string,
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
 *   schemaVersion?: number,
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

    /** @param {Element} anchor */
    const contextFor = anchor => {
      const headings = Array.from(root.querySelectorAll('h1, h2, h3, h4, h5, h6, legend'))
        .filter(el => isVisible(el) && Boolean(el.compareDocumentPosition(anchor) & Node.DOCUMENT_POSITION_FOLLOWING));
      const heading = headings.at(-1);
      return { heading: (heading?.textContent || '').trim().replace(/\s+/g, ' ') };
    };

    /** @type {FormField[]} */
    const fields = [];

    // Oracle's country-code combobox and telephone input share a visual row.
    Array.from(root.querySelectorAll('.phone-row')).filter(isVisible).forEach(row => {
      const code = row.querySelector('input[role="combobox"]');
      const number = row.querySelector('input[type="tel"]');
      if (!code || !number) return;
      const name = code.getAttribute('name') || 'phoneNumber';
      fields.push({
        id: row.id || name,
        name,
        label: 'Phone Number',
        type: 'phone',
        context: contextFor(row),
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
      fields.push({ id: group.id || label, name: group.getAttribute('data-qa') || label, label, type: 'checkbox_group', required: group.querySelector('[required], [aria-required="true"]') !== null, options, context: contextFor(group), locatorHints: { selector: '.input-row--radiogroup[role="group"]' } });
    });

    // 1. Datepicker rows (composite Month/Day/Year or Month/Year inputs/comboboxes)
    const datepickerRows = Array.from(root.querySelectorAll('.datepicker-row')).filter(isVisible);
    datepickerRows.forEach(dp => {
      const labelEl = dp.querySelector('.input-row__label');
      const label = labelEl ? (labelEl.textContent || '').trim().replace(/\s+/g, ' ') : (dp.getAttribute('aria-label') || '');
      const dpInputs = Array.from(dp.querySelectorAll('input, select'));
      const firstInput = dpInputs[0];
      const name = firstInput?.getAttribute('name') || firstInput?.id || label;
      const required = dp.querySelector('.input-row__label--required, .input-row__label--required-star') !== null;
      const parts = dpInputs.map(inp => {
        const identity = [inp.id, inp.getAttribute('name'), inp.getAttribute('aria-label'), inp.getAttribute('placeholder')].filter(Boolean).join(' ').toLowerCase();
        const part = ['month', 'day', 'year'].find(p => new RegExp(`\\b${p}\\b|^${p}[-_]`).test(identity));
        const partType = (inp.getAttribute('role') === 'combobox' || inp.tagName.toLowerCase() === 'select') ? 'select' : 'text';
        const selector = inp.id ? `#${inp.id}` : (inp.getAttribute('name') ? `[name="${inp.getAttribute('name')}"]` : '.datepicker-row input');
        return { label: part ? part.charAt(0).toUpperCase() + part.slice(1) : (inp.getAttribute('aria-label') || 'Part'), type: partType, ...(part ? { part } : {}), locatorHints: { selector } };
      });

      fields.push({
        id: firstInput?.id || name,
        name,
        label,
        type: 'datepicker',
        ...(parts.length ? { parts } : {}),
        context: contextFor(dp),
        required,
        locatorHints: { selector: `.datepicker-row:has([name="${name}"])` },
      });
    });

    // 2. Pill Radio Groups (React cx-select-pills or .input-row--radiogroup)
    const pillGroups = Array.from(root.querySelectorAll('.cx-select-pills-container, .input-row--radiogroup ul[role="radiogroup"], .input-row--radiogroup[role="radiogroup"]')).filter(isVisible);
    pillGroups.forEach(pg => {
      const row = pg.closest('.input-row, [role="group"]');
      const labelEl = row?.querySelector('.input-row__label, legend, .oj-label-text');
      const label = labelEl ? (labelEl.textContent || '').trim().replace(/\s+/g, ' ') : (pg.getAttribute('aria-label') || '');
      const parentWithQa = pg.closest('[data-qa]');
      const name = parentWithQa?.getAttribute('data-qa') || row?.getAttribute('name') || label;

      const standaloneRadioGroup = pg.matches('.input-row--radiogroup[role="radiogroup"]');
      const rawOptions = (standaloneRadioGroup
        ? Array.from(pg.querySelectorAll('input[type="radio"]')).map(input => input.getAttribute('aria-label') || (Array.from(pg.querySelectorAll('label')).find(label => label.getAttribute('for') === input.id) || input.closest('label'))?.textContent || '')
        : Array.from(pg.querySelectorAll('.cx-select-pill-name, button[role="radio"], label')).map(o => o.textContent || ''))
        .map(text => text.trim())
        .filter(Boolean);
      const options = Array.from(new Set(rawOptions));

      const required = row?.querySelector('.input-row__label--required, .input-row__label--required-star') !== null;

      fields.push({
        id: name,
        name,
        label,
        type: 'radio_pills',
        context: contextFor(pg),
        required,
        options,
        locatorHints: { selector: parentWithQa ? `[data-qa="${name}"]` : `.input-row:has(.input-row__label:has-text(${JSON.stringify(label)}))`, role: 'radiogroup' },
      });
    });

    // 3. React cx-select and cx-multi-select combobox dropdowns (excluding datepicker parts)
    const comboInputs = Array.from(root.querySelectorAll('.cx-select-container input.cx-select-input, .cx-select-container input[role="combobox"], input.cx-multi-select-input, input[role="combobox"]'))
      .filter(inp => isVisible(inp) && !inp.closest('.datepicker-row'));
    const seenCombos = new Set();
    comboInputs.forEach(input => {
      if (seenCombos.has(input)) return;
      seenCombos.add(input);
      const name = input.getAttribute('name') || input.id;
      if (!name) return;

      const row = input.closest('.input-row, .oj-form-layout-item, .apply-flow-section-row');
      const labelEl = row?.querySelector('.input-row__label, label, .oj-label-text');
      const label = labelEl ? (labelEl.textContent || '').trim().replace(/\s+/g, ' ') : (input.getAttribute('aria-label') || '');
      const required = row?.querySelector('.input-row__label--required, .input-row__label--required-star') !== null;
      const multiple = input.classList.contains('cx-multi-select-input') || input.getAttribute('aria-multiselectable') === 'true';

      fields.push({
        id: input.id || name,
        name,
        label,
        type: 'select',
        ...(multiple ? { multiple: true } : {}),
        context: contextFor(row || input),
        required,
        locatorHints: { selector: `input[name="${name}"]`, role: 'combobox' },
      });
    });

    // 4. Standard inputs, textareas, checkboxes, files
    const standardInputs = Array.from(root.querySelectorAll('input:not([type="hidden"]):not(.datepicker-row input), textarea, select, oj-input-text, oj-select-single')).filter(inp => inp.getAttribute('type') === 'checkbox' ? isVisible(inp.closest('.input-row__control-item, .input-row') || inp) : isVisible(inp));
    standardInputs.forEach(inp => {
      const tag = inp.tagName.toLowerCase();
      if (tag === 'button' || inp.getAttribute('type') === 'button' || inp.getAttribute('type') === 'submit') return;
      if (inp.getAttribute('role') === 'combobox' || inp.classList.contains('cx-multi-select-input')) return;
      if (inp.closest('.phone-row, .datepicker-row, .cx-select-container, .cx-select-pills-container, [role="radiogroup"]')) return;
      if (inp.getAttribute('type') === 'checkbox' && (inp.closest('.input-row--radiogroup[role="group"]')?.querySelectorAll('input[type="checkbox"]').length || 0) > 1) return;

      const name = inp.getAttribute('name') || inp.id;
      if (!name && inp.getAttribute('type') !== 'checkbox') return;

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

      if (!name && !label) return;
      fields.push({
        id: inp.id || name || label,
        name: name || label,
        label: label.replace(/\s+/g, ' '),
        type: /** @type {FormField['type']} */ (type),
        context: contextFor(inp),
        required,
        locatorHints: { selector: name ? `[name="${name}"]` : '.input-row__control-item:has(input[type="checkbox"])' },
      });
    });

    return fields;
  }, scopeSelector);
}

const ADDRESS_FIELD_NAMES = new Set(['country', 'addressline1', 'addressline2', 'postalcode', 'city', 'region1', 'region2']);
const ADDRESS_LABEL_RE = /^(country|address line 1|address line 2|zip code|postal code|city|county|state(\/province)?)\b/i;

/**
 * Clicks non-address comboboxes, waits up to 5s for options, scrolls to collect all items, and closes.
 * @param {Page} page
 * @param {FormField[]} fields
 * @param {string} [scopeSelector]
 */
export async function populateComboboxOptions(page, fields, scopeSelector = '') {
  const root = scopeSelector ? page.locator(scopeSelector).filter({ visible: true }).first() : page;
  for (const field of fields) {
    if (field.type !== 'select') continue;
    const cleanName = String(field.name || '').toLowerCase();
    const cleanLabel = String(field.label || '').replace(/[*:]/g, '').trim();
    if (ADDRESS_FIELD_NAMES.has(cleanName) || ADDRESS_LABEL_RE.test(cleanLabel) || String(field.id || '').startsWith('country-codes-dropdown')) {
      continue;
    }

    const selector = field.locatorHints?.selector || (field.id ? `#${field.id}` : '');
    if (!selector) continue;
    const locator = root.locator(selector).filter({ visible: true }).first();
    if (await locator.count() === 0) continue;

    const skipGeoOrPhone = await locator.evaluate(el => Boolean(el.closest('.geo-hierarchy-form-element, .phone-row'))).catch(() => false);
    if (skipGeoOrPhone) continue;

    try {
      await locator.click({ timeout: 5000 });
      const ariaControls = await locator.getAttribute('aria-controls');
      const listbox = ariaControls
        ? page.locator(`[id=${JSON.stringify(ariaControls)}]`).first()
        : page.locator('[role="listbox"], .cx-select__list, .cx-multi-select__list').filter({ visible: true }).first();
      const optionLocator = listbox.locator('[role="option"], .cx-select__list-item, .cx-multi-select__list-item, li').filter({ visible: true });

      await optionLocator.first().waitFor({ state: 'visible', timeout: 5000 });

      const isMulti = await listbox.getAttribute('aria-multiselectable').catch(() => null);
      if (isMulti === 'true') field.multiple = true;

      /** @type {Set<string>} */
      const collected = new Set();
      let stablePasses = 0;
      for (let pass = 0; pass < 30; pass++) {
        const texts = await optionLocator.allTextContents();
        const prevSize = collected.size;
        for (const text of texts) {
          const clean = text.trim().replace(/\s+/g, ' ');
          if (clean) collected.add(clean);
        }
        const scrollState = await listbox.evaluate(el => {
          const maxScroll = el.scrollHeight - el.clientHeight;
          if (maxScroll <= 2 || el.scrollTop + el.clientHeight >= el.scrollHeight - 2) {
            return { atEnd: true };
          }
          el.scrollTop = Math.min(el.scrollHeight, el.scrollTop + Math.max(120, Math.floor(el.clientHeight * 0.8)));
          return { atEnd: false };
        }).catch(() => ({ atEnd: true }));

        if (scrollState.atEnd) break;
        stablePasses = collected.size === prevSize ? stablePasses + 1 : 0;
        if (stablePasses >= 3) break;
        await page.waitForTimeout(100);
      }

      if (collected.size > 0) {
        field.options = Array.from(collected);
      }
    } catch {
      // Timeout or non-opening combobox: leave options undefined
    } finally {
      await page.keyboard.press('Escape').catch(() => {});
      await page.waitForTimeout(100);
    }
  }
}

const CONDITIONAL_WAIT_MS = 1000;
const EEO_PROMPT_RE = /\b(gender|sex|race|ethnicity|hispanic|latino|veteran|disability|self[- ]?identify)\b/i;
const SELECT_TRIGGER_RE = /^(yes|other|please specify|employee referral|referral|former|current|i have)/i;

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
      const headings = Array.from(document.querySelectorAll('main h1, main h2, main h3, main h4, main h5, main h6, main legend'))
        .filter(node => Boolean(node.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) && node.getBoundingClientRect().width > 0);
      return { prompt, name, heading: (headings.at(-1)?.textContent || '').trim().replace(/\s+/g, ' ') };
    });

    // Skip personal title pickers and EEO/demographic questions
    if (/Doctor|Miss|Mr\.|Mrs\./i.test(groupInfo.prompt) || EEO_PROMPT_RE.test(groupInfo.prompt) || EEO_PROMPT_RE.test(groupInfo.heading)) continue;

    const options = await group.$$('label:visible, .apply-flow-input-radio__button:visible, input[type="radio"]:visible, button[role="radio"]:visible');
    if (options.length === 0) continue;

    let trigger;
    let neutral;
    let original;
    let originalText = '';
    /** @type {Map<string, { el: import('playwright').ElementHandle, text: string, selected: boolean }>} */
    const uniqueOptions = new Map();

    for (const option of options) {
      const text = (await option.textContent() || '').trim().replace(/\s+/g, ' ');
      const selected = await option.evaluate(el => {
        const input = /** @type {HTMLInputElement|null} */ (el.matches('input[type="radio"]') ? el : el.querySelector('input[type="radio"]'));
        return Boolean(input?.checked || el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-pressed') === 'true' || el.classList.contains('selected'));
      });
      if (text) {
        uniqueOptions.set(text.toLowerCase(), { el: option, text, selected });
      }
      if (/^(yes|no)$/i.test(text)) {
        if (/^yes$/i.test(text)) trigger = option;
        if (/^no$/i.test(text)) neutral = option;
        if (selected) {
          original = option;
          originalText = text;
        }
      } else if (selected && !original) {
        original = option;
        originalText = text;
      }
    }

    if (trigger) {
      const initiallyActive = /^yes$/i.test(originalText);
      if (initiallyActive && !neutral) throw new Error('conditional_neutral_missing');
      if (!original && !neutral) throw new Error('conditional_restore_unavailable');

      try {
        if (initiallyActive) {
          if (!neutral) throw new Error('conditional_neutral_missing');
          await neutral.click({ force: true, timeout: 4000 });
          await page.waitForTimeout(CONDITIONAL_WAIT_MS);
        }
        const baseKeys = new Set((await extractVisibleFields(page)).map(f => f.name || f.id || f.label));
        await trigger.click({ force: true, timeout: 4000 });
        await page.waitForTimeout(CONDITIONAL_WAIT_MS);
        const revealed = (await extractVisibleFields(page)).filter(f => !baseKeys.has(f.name || f.id || f.label) && f.type !== 'radio');
        if (revealed.length > 0) {
          await populateComboboxOptions(page, revealed);
          branches.push({ parentQuestionKey: groupInfo.name, parentPrompt: groupInfo.prompt, triggerOption: 'Yes', initiallyActive, revealedFields: revealed, context: { heading: groupInfo.heading } });
        }
      } catch {
        throw new Error('conditional_probe_failed');
      } finally {
        const restore = original || neutral;
        if (restore && !initiallyActive) {
          await restore.click({ force: true, timeout: 4000 }).catch(() => { throw new Error('conditional_restore_failed'); });
          await page.waitForTimeout(CONDITIONAL_WAIT_MS);
        }
      }
      continue;
    }

    const optionList = Array.from(uniqueOptions.values());
    if (optionList.length < 2 || optionList.length > 5) continue;

    try {
      const baselineOption = optionList.find(o => !o.selected);
      if (original && baselineOption) {
        await baselineOption.el.click({ force: true, timeout: 4000 });
        await page.waitForTimeout(CONDITIONAL_WAIT_MS);
      }
      const baseKeys = new Set((await extractVisibleFields(page)).map(f => f.name || f.id || f.label));

      for (const opt of optionList) {
        if (original && baselineOption && opt === baselineOption) continue;
        await opt.el.click({ force: true, timeout: 4000 });
        await page.waitForTimeout(CONDITIONAL_WAIT_MS);
        const revealed = (await extractVisibleFields(page)).filter(f => !baseKeys.has(f.name || f.id || f.label) && f.type !== 'radio');
        if (revealed.length > 0) {
          await populateComboboxOptions(page, revealed);
          const initiallyActive = Boolean(originalText && opt.text.toLowerCase() === originalText.toLowerCase());
          branches.push({ parentQuestionKey: groupInfo.name, parentPrompt: groupInfo.prompt, triggerOption: opt.text, initiallyActive, revealedFields: revealed, context: { heading: groupInfo.heading } });
        }
      }
    } catch {
      // Non-binary radio probe failure is non-fatal
    } finally {
      if (original) {
        await original.click({ force: true, timeout: 4000 }).catch(() => {});
        await page.waitForTimeout(CONDITIONAL_WAIT_MS);
      }
    }
  }

  return branches;
}

/**
 * Probe small screening select dropdowns for dynamic conditional questions.
 * @param {Page} page
 * @param {FormField[]} fields
 * @returns {Promise<ConditionalBranch[]>}
 */
export async function extractSelectConditionals(page, fields) {
  /** @type {ConditionalBranch[]} */
  const branches = [];

  for (const field of fields) {
    if (field.type !== 'select' || field.multiple) continue;
    const cleanName = String(field.name || '').toLowerCase();
    const cleanLabel = String(field.label || '').replace(/[*:]/g, '').trim();
    if (ADDRESS_FIELD_NAMES.has(cleanName) || ADDRESS_LABEL_RE.test(cleanLabel) || String(field.id || '').startsWith('country-codes-dropdown')) continue;
    if (EEO_PROMPT_RE.test(cleanLabel) || EEO_PROMPT_RE.test(field.context?.heading || '')) continue;
    if (!Array.isArray(field.options) || field.options.length < 2 || field.options.length > 10) continue;

    const highSignal = field.options.filter(opt => SELECT_TRIGGER_RE.test(opt.trim()));
    const candidates = highSignal.length > 0 ? highSignal : (field.options.length <= 4 ? field.options : []);
    if (candidates.length === 0) continue;

    const selector = field.locatorHints?.selector || (field.id ? `#${field.id}` : '');
    if (!selector) continue;
    const locator = page.locator(selector).filter({ visible: true }).first();
    if (await locator.count() === 0) continue;
    const skipGeoOrPhone = await locator.evaluate(el => Boolean(el.closest('.geo-hierarchy-form-element, .phone-row'))).catch(() => false);
    if (skipGeoOrPhone) continue;

    const originalValue = await locator.inputValue().catch(() => '');
    const baseKeys = new Set((await extractVisibleFields(page)).map(f => f.name || f.id || f.label));

    try {
      for (const candidateText of candidates) {
        await locator.click({ timeout: 4000 });
        const ariaControls = await locator.getAttribute('aria-controls');
        const listbox = ariaControls
          ? page.locator(`[id=${JSON.stringify(ariaControls)}]`).first()
          : page.locator('[role="listbox"], .cx-select__list').filter({ visible: true }).first();
        const optionLocator = listbox.locator('[role="option"], .cx-select__list-item, li').filter({ visible: true });
        await optionLocator.first().waitFor({ state: 'visible', timeout: 3000 });

        const count = await optionLocator.count();
        let clicked = false;
        for (let i = 0; i < count; i++) {
          const opt = optionLocator.nth(i);
          const text = ((await opt.textContent()) || '').trim().replace(/\s+/g, ' ');
          if (text === candidateText) {
            await opt.click({ timeout: 3000 });
            clicked = true;
            break;
          }
        }
        if (!clicked) {
          await page.keyboard.press('Escape').catch(() => {});
          continue;
        }

        await page.waitForTimeout(CONDITIONAL_WAIT_MS);
        const revealed = (await extractVisibleFields(page)).filter(f => !baseKeys.has(f.name || f.id || f.label) && f.type !== 'radio');
        if (revealed.length > 0) {
          await populateComboboxOptions(page, revealed);
          branches.push({
            parentQuestionKey: field.name || field.id || field.label,
            parentPrompt: field.label,
            triggerOption: candidateText,
            initiallyActive: Boolean(originalValue && originalValue.trim() === candidateText),
            revealedFields: revealed,
            context: { heading: field.context?.heading || '' },
          });
        }
      }
    } catch {
      await page.keyboard.press('Escape').catch(() => {});
    } finally {
      if (originalValue) {
        await locator.fill(originalValue).catch(() => {});
      } else {
        await locator.evaluate(el => {
          if (el instanceof window.HTMLInputElement && !el.readOnly) {
            el.value = '';
            el.dispatchEvent(new window.Event('input', { bubbles: true }));
            el.dispatchEvent(new window.Event('change', { bubbles: true }));
          }
        }).catch(() => {});
      }
      await page.keyboard.press('Escape').catch(() => {});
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

  const linkButtons = page.locator('button.candidate-links__add-link:visible');
  if (await linkButtons.count()) {
    if (await linkButtons.count() !== 1) throw new Error('repeatable_probe_failed');
    const firstLink = page.locator('input[type="url"][name="siteLink-1"]:visible');
    if (await firstLink.count() !== 1) throw new Error('repeatable_probe_failed');
    const button = linkButtons.first();
    const triggerButtonText = (await button.textContent() || '').trim().replace(/\s+/g, ' ');
    const buttonInfo = await button.evaluate(el => {
      const headings = Array.from(document.querySelectorAll('main h1, main h2, main h3, main h4, main h5, main h6, main legend'))
        .filter(node => node.getBoundingClientRect().width > 0 && Boolean(node.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING));
      const block = el instanceof window.Element ? el.closest('.apply-flow-block, .apply-flow-section-block') : null;
      const title = block?.querySelector('.apply-flow-block__title, h1, h2, h3, h4, h5, h6, legend');
      /** @type {boolean | null} */
      let parentRequired = null;
      if (block && title) {
        parentRequired = title.classList.contains('apply-flow-block__title--required')
          || block.querySelector('.apply-flow-block__title--required, .input-row__label--required, .input-row__label--required-star') !== null;
      }
      return { heading: (headings.at(-1)?.textContent || '').trim().replace(/\s+/g, ' '), parentRequired };
    });
    const context = { heading: buttonInfo.heading };
    repeatables.push({ entityName: 'Links', triggerButtonText, containerType: 'inline-links', parentRequired: buttonInfo.parentRequired, context,
      subFields: [{ id: 'siteLink', name: 'siteLink', label: 'Link URL', type: 'url', required: false,
        context: { heading: context.heading }, locatorHints: { selector: 'input[type="url"][name^="siteLink-"]' } }] });
  }

  const CORE_REPEATABLE_RE = /\bAdd\s+(Experience|Education|Skill|Language|License)\b/i;
  const EXCLUDED_ADD_RE = /^\s*add(\s+(a|an|another))?\s+(file|resume|cv|cover\s+letter|attachment|document|link|website|url)s?\s*$/i;
  const allVisibleButtons = await page.locator('button:visible').all();
  /** @type {import('playwright').ElementHandle[]} */
  const triggerButtons = [];
  for (const locator of allVisibleButtons) {
    const isLinkBtn = await locator.evaluate(el => el.classList.contains('candidate-links__add-link')).catch(() => false);
    if (isLinkBtn) continue;
    const text = (await locator.textContent().catch(() => '') || '').trim().replace(/\s+/g, ' ');
    if (!/^\s*add(\s+(a|an|another))?\s+[a-z]/i.test(text)) continue;
    if (EXCLUDED_ADD_RE.test(text)) continue;
    const handle = await locator.elementHandle();
    if (handle) triggerButtons.push(handle);
  }

  for (const btn of triggerButtons) {
    if (!(await btn.isVisible())) continue;

    const btnText = (await btn.textContent() || '').trim().replace(/\s+/g, ' ');
    const isCoreRepeatable = CORE_REPEATABLE_RE.test(btnText);
    const entityMatch = btnText.match(/Add\s+(?:(?:a|an|another)\s+)?(\w+)/i);
    const entityName = entityMatch?.[1] || btnText;
    const btnMeta = await btn.evaluate(el => {
      /** @param {Element} node */
      const visible = node => {
        const rect = node.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      };
      const headings = Array.from(document.querySelectorAll('main h1, main h2, main h3, main h4, main h5, main h6, main legend'))
        .filter(node => visible(node) && Boolean(node.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING));
      const block = el instanceof window.Element ? el.closest('.apply-flow-block, .apply-flow-section-block') : null;
      const title = block?.querySelector('.apply-flow-block__title, h1, h2, h3, h4, h5, h6, legend');
      /** @type {boolean | null} */
      let parentRequired = null;
      if (block && title) {
        parentRequired = title.classList.contains('apply-flow-block__title--required')
          || block.querySelector('.apply-flow-block__title--required, .input-row__label--required, .input-row__label--required-star') !== null;
      }
      return { heading: (headings.at(-1)?.textContent || '').trim().replace(/\s+/g, ' '), parentRequired };
    });
    const context = { heading: btnMeta.heading };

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
        const visibleCount = await page.locator(selector).filter({ visible: true }).count();
        if (visibleCount > 1) throw new Error('repeatable_form_ambiguous');
        if (visibleCount === 1) {
          scope = selector;
          containerType = type;
          break;
        }
      }
      if (!scope) {
        if (!isCoreRepeatable) {
          await page.keyboard.press('Escape').catch(() => {});
          await page.waitForTimeout(400);
          continue;
        }
        throw new Error('repeatable_form_missing');
      }
      const subFields = await extractVisibleFields(page, scope);
      if (!subFields.length) {
        if (!isCoreRepeatable) {
          await page.keyboard.press('Escape').catch(() => {});
          await page.waitForTimeout(400);
          continue;
        }
        throw new Error('repeatable_fields_missing');
      }
      await populateComboboxOptions(page, subFields, scope);
      const saveBtn = page.locator('.app-dialog__buttons-bar .save-btn:visible, button.save-btn:visible').first();
      const saveLabel = await saveBtn.isVisible().catch(() => false) ? (await saveBtn.textContent() || '').trim() : 'Save';

      repeatables.push({
        entityName,
        context,
        parentRequired: btnMeta.parentRequired,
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
      if (isCoreRepeatable) throw new Error('repeatable_probe_failed');
    }
  }

  return repeatables;
}

/**
 * Scan only the currently visible section, without advancing navigation.
 * @param {Page} page
 * @param {number} [stepNumber]
 * @returns {Promise<SectionScan>}
 */
export async function scanCurrentSection(page, stepNumber = 1) {
  const sectionTitle = await page.evaluate(() => {
    const header = document.querySelector('main h1, main h2, .apply-flow-section h2, .apply-flow-section h3');
    return header ? (header.textContent || '').trim() : document.title;
  });
  const fields = await extractVisibleFields(page);
  await populateComboboxOptions(page, fields);
  const radioBranches = await extractConditionalTrees(page);
  const selectBranches = await extractSelectConditionals(page, fields);
  const conditionalBranches = [...radioBranches, ...selectBranches];
  const activeBranchKeys = new Set(conditionalBranches.filter(branch => branch.initiallyActive).flatMap(branch => branch.revealedFields.map(field => field.name || field.id || field.label)));
  const repeatableGroups = await extractRepeatableSubForms(page);
  const hasInlineLinks = repeatableGroups.some(group => group.containerType === 'inline-links');
  const baseFields = fields.filter(field => !activeBranchKeys.has(field.name || field.id || field.label) && !(hasInlineLinks && /^siteLink-\d+$/.test(field.name || '')));
  const sectionKey = `s${stepNumber}`;
  baseFields.forEach((field, index) => {
    field.key = `${sectionKey}:f${index + 1}`;
    field.context = { sectionTitle, heading: field.context?.heading || '' };
  });
  conditionalBranches.forEach((branch, index) => {
    branch.key = `${sectionKey}:c${index + 1}`;
    branch.context = { sectionTitle, heading: branch.context?.heading || '' };
    branch.revealedFields.forEach((field, fieldIndex) => {
      field.key = `${branch.key}:f${fieldIndex + 1}`;
      field.context = { sectionTitle, heading: field.context?.heading || '', parentKey: branch.key };
    });
  });
  repeatableGroups.forEach((group, index) => {
    group.key = `${sectionKey}:r${index + 1}`;
    group.context = { sectionTitle, heading: group.context?.heading || '' };
    group.subFields.forEach((field, fieldIndex) => {
      field.key = `${group.key}:f${fieldIndex + 1}`;
      field.context = { sectionTitle, heading: field.context?.heading || '', parentKey: group.key };
    });
  });
  const navStatus = await page.evaluate(() => {
    /** @param {Element} el */
    const visible = el => {
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && window.getComputedStyle(el).visibility !== 'hidden';
    };
    const buttons = Array.from(document.querySelectorAll('button')).filter(visible);
    return {
      hasSubmit: buttons.some(b => /^\s*submit(\s+application)?\s*$/i.test((b.textContent || '').trim())),
      hasNext: buttons.some(b => /^\s*next\s*$/i.test((b.textContent || '').trim())),
    };
  });
  return { key: sectionKey, stepNumber, sectionTitle, fields: baseFields, conditionalBranches, repeatableGroups, hasSubmitButton: navStatus.hasSubmit, hasNextButton: navStatus.hasNext };
}

/**
 * Scan complete application flow across SPA or Multi-Page Wizard
 * @param {Page} page
 * @param {{ waitMs?: number }} [options]
 * @returns {Promise<FormMap>}
 */
export async function scanFullApplication(page, options = {}) {
  const waitMs = options.waitMs ?? 5000;
  const currentUrl = page.url();
  const pageTitle = await page.title();
  const topology = await detectTopology(page);

  /** @type {SectionScan[]} */
  const sections = [];
  let stepNumber = 1;
  let hasMore = true;

  while (hasMore) {
    const section = await scanCurrentSection(page, stepNumber);
    sections.push(section);

    if (section.hasSubmitButton) {
      // Terminal submit reached - safely halt traversal (GATE LOCKED)
      hasMore = false;
    } else if (section.hasNextButton && topology === 'multi-page') {
      const nextBtn = page.locator('button:has-text("Next"):visible').first();
      await nextBtn.click({ timeout: 5000 });
      await page.waitForTimeout(waitMs); // Allow Oracle JET route transition & hydration
      stepNumber++;
    } else {
      hasMore = false;
    }
  }

  const totalFields = sections.reduce((acc, s) => acc + s.fields.length, 0);

  return {
    schemaVersion: 2,
    url: currentUrl,
    pageTitle,
    topology,
    totalSections: sections.length,
    totalFields,
    sections,
    scannedAt: new Date().toISOString(),
  };
}

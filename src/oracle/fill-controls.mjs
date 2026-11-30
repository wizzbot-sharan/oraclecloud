// Status: DRAFT

import { readFile } from 'node:fs/promises';
import { humanClick, humanType } from './browser-factory.mjs';

/**
 * Writes text either instantaneously (tests) or at human speed (60-140ms/char, clearing first).
 * @param {import('playwright').Locator} locator
 * @param {string} value
 * @param {boolean} humanPace
 */
async function writeText(locator, value, humanPace) {
  if (humanPace) {
    await locator.fill('');
    await humanType(locator, value);
  } else {
    await locator.fill(value);
  }
}

/**
 * Clicks an element either directly (tests) or with human mouse movement/hover.
 * @param {import('playwright').Page} page
 * @param {import('playwright').Locator} locator
 * @param {boolean} humanPace
 */
async function clickControl(page, locator, humanPace) {
  if (humanPace) {
    await humanClick(page, locator);
  } else {
    await locator.click();
  }
}

const MONTH_NAMES = /** @type {Record<string, string[]>} */ ({
  '01': ['01', '1', 'January', 'Jan'],
  '02': ['02', '2', 'February', 'Feb'],
  '03': ['03', '3', 'March', 'Mar'],
  '04': ['04', '4', 'April', 'Apr'],
  '05': ['05', '5', 'May'],
  '06': ['06', '6', 'June', 'Jun'],
  '07': ['07', '7', 'July', 'Jul'],
  '08': ['08', '8', 'August', 'Aug'],
  '09': ['09', '9', 'September', 'Sep', 'Sept'],
  '10': ['10', '10', 'October', 'Oct'],
  '11': ['11', '11', 'November', 'Nov'],
  '12': ['12', '12', 'December', 'Dec']
});

/**
 * Returns candidate strings for a date part (expanding month numbers to numeric + full/short names).
 * @param {string} part
 * @param {string} rawValue
 * @returns {string[]}
 */
function datePartCandidates(part, rawValue) {
  const clean = rawValue.trim();
  if (part !== 'month') return [clean];
  const padded = clean.padStart(2, '0');
  const list = MONTH_NAMES[padded] || [clean];
  return Array.from(new Set([clean, ...list]));
}

/**
 * Resolves the dropdown popup/options locator for an Oracle combobox.
 * @param {import('playwright').Page} page
 * @param {import('playwright').Locator} locator
 */
async function resolveComboOptions(page, locator) {
  const popupId = await locator.getAttribute('aria-controls');
  const popup = popupId
    ? page.locator(`[id=${JSON.stringify(popupId)}]`)
    : page.locator('[role="listbox"], .cx-select__list, .cx-multi-select__list, .cx-select-dropdown').filter({ visible: true }).first();
  const options = popup.locator('[role="option"], .cx-select-option, .cx-select__list-item, .cx-multi-select__list-item, [role="listbox"] li, .cx-select-dropdown li').filter({ visible: true });
  return { popup, options };
}

/**
 * Selects multiple choices in an Oracle cx-multi-select-input combobox and verifies selection.
 * @param {import('playwright').Page} page
 * @param {import('playwright').Locator} locator
 * @param {string[]} values
 */
async function commitMultiCombo(page, locator, values) {
  await locator.click();
  const { popup, options } = await resolveComboOptions(page, locator);
  try { await options.first().waitFor({ state: 'visible', timeout: 5000 }); } catch { throw new Error('fill_combobox_uncommitted'); }

  const count = await options.count();
  for (const rawTarget of values) {
    const targetClean = rawTarget.trim().toLowerCase();
    /** @type {import('playwright').Locator[]} */
    const matching = [];
    for (let i = 0; i < count; i++) {
      const opt = options.nth(i);
      const text = ((await opt.textContent()) || '').trim().toLowerCase();
      if (text === targetClean) matching.push(opt);
    }
    if (matching.length !== 1) throw new Error('fill_combobox_uncommitted');
    const opt = /** @type {import('playwright').Locator} */ (matching[0]);
    const isAlreadySelected = await opt.evaluate(el => {
      const cb = el.querySelector('input[type="checkbox"]');
      return el.getAttribute('aria-selected') === 'true'
        || Boolean(cb && /** @type {HTMLInputElement} */ (cb).checked)
        || (el.className && String(el.className).includes('selected'));
    }).catch(() => false);
    if (!isAlreadySelected) await opt.click();

    const verified = await opt.evaluate(el => {
      const cb = el.querySelector('input[type="checkbox"]');
      return el.getAttribute('aria-selected') === 'true'
        || Boolean(cb && /** @type {HTMLInputElement} */ (cb).checked)
        || (el.className && String(el.className).includes('selected'));
    }).catch(() => false);
    if (!verified) {
      const containerText = ((await locator.locator('xpath=ancestor::*[contains(@class,"input-row") or contains(@class,"cx-select-container")][1]').textContent().catch(() => '')) || '').toLowerCase();
      if (!containerText.includes(targetClean)) throw new Error('fill_value_unverified');
    }
  }
  await popup.press('Escape').catch(() => {});
  await locator.press('Escape').catch(() => {});
}

/**
 * Fills a dynamic 2-part or 3-part datepicker across <input>, <select>, or role="combobox" parts.
 * @param {import('playwright').Page} page
 * @param {import('playwright').Locator} control
 * @param {any} field
 * @param {Record<string, string>} value
 * @param {boolean} [humanPace]
 */
async function fillDatepicker(page, control, field, value, humanPace = false) {
  const expectedParts = Array.isArray(field.parts) && field.parts.length > 0
    ? field.parts.map((/** @type {any} */ p) => p.part).filter(Boolean)
    : ['month', 'day', 'year'];
  if (!value || typeof value !== 'object' || !expectedParts.every((/** @type {string} */ part) => typeof value[part] === 'string' && value[part].trim())) {
    throw new Error('fill_invalid_value');
  }
  const partEls = control.locator('input, select');
  const count = await partEls.count();
  if (count !== expectedParts.length) throw new Error('fill_date_parts_missing');

  /** @type {Map<string, import('playwright').Locator>} */
  const locations = new Map();
  for (let index = 0; index < count; index++) {
    const el = partEls.nth(index);
    const identity = [await el.getAttribute('id'), await el.getAttribute('name'), await el.getAttribute('aria-label'), await el.getAttribute('placeholder')].filter(Boolean).join(' ').toLowerCase();
    const matched = expectedParts.filter((/** @type {string} */ part) => new RegExp(`\\b${part}\\b|^${part}[-_]`).test(identity));
    if (matched.length !== 1 || locations.has(matched[0])) throw new Error('fill_date_parts_ambiguous');
    locations.set(matched[0], el);
  }

  for (const part of expectedParts) {
    const el = locations.get(part);
    if (!el) throw new Error('fill_date_parts_missing');
    const rawPartValue = value[part] || '';
    const candidates = datePartCandidates(part, rawPartValue);
    const tag = await el.evaluate(node => node.tagName.toLowerCase());
    const role = await el.getAttribute('role');

    if (tag === 'select') {
      let selected = false;
      for (const candidate of candidates) {
        const res = await el.selectOption({ label: candidate }).catch(() => []);
        if (res.length > 0) { selected = true; break; }
        const valRes = await el.selectOption({ value: candidate }).catch(() => []);
        if (valRes.length > 0) { selected = true; break; }
      }
      if (!selected) throw new Error('fill_value_unverified');
    } else if (role === 'combobox') {
      await page.locator('[role="listbox"]:visible, .cx-select__list:visible').first().waitFor({ state: 'hidden', timeout: 2000 }).catch(() => {});
      if (await el.getAttribute('aria-expanded') !== 'true') {
        await el.click();
      }
      const { options } = await resolveComboOptions(page, el);
      try { await options.first().waitFor({ state: 'visible', timeout: 3000 }); } catch {
        if (await el.getAttribute('aria-expanded') !== 'true') await el.click().catch(() => {});
        try { await options.first().waitFor({ state: 'visible', timeout: 5000 }); } catch { throw new Error('fill_combobox_uncommitted'); }
      }
      const optCount = await options.count();
      let clicked = false;
      for (const candidate of candidates) {
        const candLower = candidate.toLowerCase();
        for (let i = 0; i < optCount; i++) {
          const opt = options.nth(i);
          const text = ((await opt.textContent()) || '').trim().toLowerCase();
          if (text === candLower) {
            await opt.evaluate(node => {
              node.scrollIntoView({ block: 'nearest' });
              /** @type {HTMLElement} */ (node).click();
            });
            clicked = true;
            break;
          }
        }
        if (clicked) break;
      }
      if (!clicked || !(await el.inputValue())) throw new Error('fill_combobox_uncommitted');
      const handle = await el.elementHandle();
      if (handle) {
        await page.waitForFunction(node => node.getAttribute('aria-expanded') !== 'true', handle, { timeout: 2000 }).catch(() => {});
      }
      await page.waitForTimeout(humanPace ? 350 : 100);
    } else {
      await writeText(el, rawPartValue, humanPace);
      if (await el.inputValue() !== rawPartValue) throw new Error('fill_value_unverified');
    }
  }
}

/** Commit a visible combobox choice; text alone is not a selection. */
/** @param {import('playwright').Page} page @param {import('playwright').Locator} locator @param {string} value @param {boolean} [firstCountrySuggestion] @param {boolean} [humanPace] */
async function commitCombo(page, locator, value, firstCountrySuggestion = false, humanPace = false) {
  await writeText(locator, value, humanPace);
  const firstToken = (value.split(',')[0] || '').trim();
  if (firstCountrySuggestion) {
    const popupId = await locator.getAttribute('aria-controls');
    const popup = popupId ? page.locator(`[id=${JSON.stringify(popupId)}]`) : locator.locator('xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " phone-row ")][1]');
    const suggestions = popup.locator('[role="option"], .cx-select-option, [role="listbox"] li, .cx-select-dropdown li').filter({ visible: true });
    try { await suggestions.first().waitFor({ state: 'visible', timeout: 5000 }); } catch { throw new Error('fill_combobox_uncommitted'); }
    await clickControl(page, suggestions.first(), humanPace);
  } else {
    const exactOption = page.getByRole('option', { name: value, exact: true }).filter({ visible: true });
    const allOptions = page.locator('[role="option"], .cx-select-option, [role="listbox"] li, .cx-select-dropdown li').filter({ visible: true });
    try { await allOptions.first().waitFor({ state: 'visible', timeout: 5000 }); } catch { throw new Error('fill_combobox_uncommitted'); }
    if (await exactOption.count() === 1) {
      await clickControl(page, exactOption, humanPace);
    } else if (value.includes(',') || /^\d{5}/.test(firstToken)) {
      const parts = value.split(',').map(s => s.trim()).filter(Boolean);
      const stateHint = parts.length >= 2 ? (parts[parts.length - 1] || '') : '';
      const count = await allOptions.count();
      const matches = [];
      for (let i = 0; i < count; i++) {
        const opt = allOptions.nth(i);
        const lower = ((await opt.textContent()) || '').trim().toLowerCase();
        if (lower === value.toLowerCase() || lower.startsWith(`${firstToken.toLowerCase()},`) || lower === firstToken.toLowerCase()) {
          if (!stateHint || lower.endsWith(`, ${stateHint.toLowerCase()}`) || lower.includes(`, ${stateHint.toLowerCase()},`)) {
            matches.push(opt);
          }
        }
      }
      if (matches.length !== 1) throw new Error('fill_combobox_uncommitted');
      if (matches[0]) await clickControl(page, matches[0], humanPace);
    } else {
      throw new Error('fill_combobox_uncommitted');
    }
  }
  const observed = await locator.inputValue();
  const validObserved = firstCountrySuggestion
    ? Boolean(observed)
    : observed === value || (Boolean(firstToken) && observed.trim().toLowerCase() === firstToken.toLowerCase());
  if (!validObserved) throw new Error('fill_combobox_uncommitted');
  const expanded = await locator.getAttribute('aria-expanded');
  if (expanded === 'true') throw new Error('fill_combobox_uncommitted');
}

/** Click a visible label for a styled zero-size input, then verify its native state.
 * @param {import('playwright').Page} page
 * @param {import('playwright').Locator} input
 * @param {boolean} checked
 */
async function setChoice(page, input, checked) {
  const tag = await input.evaluate(el => el.tagName.toLowerCase()).catch(() => 'input');
  if (tag === 'button') {
    const handle = await input.elementHandle();
    const isSelected = await page.waitForFunction(
      el => Boolean(el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-pressed') === 'true' || (el.className && el.className.includes('selected'))),
      handle,
      { timeout: 100 }
    ).then(() => true).catch(() => false);
    if (isSelected !== checked) {
      await input.click();
      try {
        await page.waitForFunction(
          el => Boolean(el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-pressed') === 'true' || (el.className && el.className.includes('selected'))),
          handle,
          { timeout: 3000 }
        );
      } catch {
        throw new Error('fill_value_unverified');
      }
    }
    return;
  }
  const isChecked = await input.isChecked().catch(() => false);
  if (isChecked !== checked) {
    if (await input.isVisible()) {
      await input.setChecked(checked);
    } else {
      const id = await input.getAttribute('id');
      const wrapper = input.locator('xpath=ancestor::label[1]');
      const label = id ? page.locator(`label[for=${JSON.stringify(id)}]`).filter({ visible: true }) : wrapper;
      const sibling = input.locator('xpath=following-sibling::label[1]').filter({ visible: true });
      const target = await label.count() === 1 ? label : sibling;
      if (await target.count() !== 1) throw new Error('fill_option_ambiguous');
      await target.click();
      if (await input.isChecked() !== checked) {
        const row = input.locator('xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " input-row__control-item ")][1]').filter({ visible: true });
        if (await row.count() === 1) await row.click();
      }
    }
  }
  if (await input.isChecked() !== checked) throw new Error('fill_value_unverified');
}

/** @param {import('playwright').Page} page @param {any} field @param {any} value @param {{resolveFile?:(ref:string)=>Promise<any>,scope?:import('playwright').Locator,humanPace?:boolean}} options */
export async function fillControl(page, field, value, options = {}) {
  const humanPace = Boolean(options.humanPace);
  const selector = field.locatorHints?.selector;
  if (!selector) throw new Error('fill_locator_missing');
  const root = options.scope || page;
  let control = field.type === 'file' || (field.type === 'checkbox' && !selector.includes('input-row')) ? root.locator(selector) : root.locator(selector).filter({ visible: true });
  if (['checkbox_group', 'checkbox'].includes(field.type) && field.label && selector.includes('input-row')) control = control.filter({ hasText: field.label });
  if (await control.count() === 0) {
    let normalized = selector;
    if (normalized.includes(':text-is(')) normalized = normalized.replaceAll(':text-is(', ':has-text(');
    if (normalized.includes('.input-row--radiogroup[role="radiogroup"]')) normalized = normalized.replace('.input-row--radiogroup[role="radiogroup"]', '.input-row');
    if (normalized !== selector) {
      const retry = root.locator(normalized).filter({ visible: true });
      if (await retry.count() === 1) control = retry;
    }
  }
  if (await control.count() === 0 && field.label) {
    const rowByLabel = root.locator('.input-row').filter({ has: root.locator('.input-row__label', { hasText: field.label }) }).filter({ visible: true });
    if (await rowByLabel.count() === 1) control = rowByLabel;
  }
  if (await control.count() === 0 && field.type === 'checkbox' && field.label) {
    const cbByLabel = root.locator('.input-row__control-item, .input-row').filter({ hasText: field.label }).locator('input[type="checkbox"]');
    if (await cbByLabel.count() === 1) {
      await setChoice(page, cbByLabel, Boolean(value));
      return;
    }
  }
  if (await control.count() !== 1) throw new Error('fill_locator_ambiguous');
  switch (field.type) {
    case 'input': case 'text': case 'email': case 'tel': case 'url': case 'number': case 'textarea':
      if (typeof value !== 'string') throw new Error('fill_invalid_value');
      await writeText(control, value, humanPace);
      if (await control.inputValue() !== value) throw new Error('fill_value_unverified');
      return;
    case 'checkbox':
      if (typeof value !== 'boolean') throw new Error('fill_invalid_value');
      await setChoice(page, selector.includes('input-row') ? control.locator('input[type="checkbox"]') : control, value);
      return;
    case 'checkbox_group': {
      if (!Array.isArray(value)) throw new Error('fill_invalid_value');
      for (const option of field.options || []) {
        const checkbox = control.getByRole('checkbox', { name: option, exact: true });
        if (await checkbox.count() !== 1) throw new Error('fill_option_ambiguous');
        await setChoice(page, checkbox, value.includes(option));
      }
      return;
    }
    case 'radio': case 'radio_pills': {
      if (typeof value !== 'string' || !field.options?.includes(value)) throw new Error('fill_invalid_choice');
      let option = control.getByRole('radio', { name: value, exact: true });
      if (await option.count() === 0) {
        option = control.getByRole('radio', { name: value.trim() });
      }
      if (await option.count() === 1) {
        await setChoice(page, option, true);
        return;
      }
      let pill = control.getByRole('button', { name: value, exact: true });
      if (await pill.count() === 0) {
        pill = control.getByRole('button', { name: value.trim() });
      }
      if (await pill.count() !== 1) throw new Error('fill_option_ambiguous');
      await clickControl(page, pill, humanPace);
      try {
        const handle = await pill.elementHandle();
        await page.waitForFunction(
          el => Boolean(el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-pressed') === 'true' || (el.className && el.className.includes('selected'))),
          handle,
          { timeout: 3000 }
        );
      } catch {
        throw new Error('fill_value_unverified');
      }
      return;
    }
    case 'select':
      if (field.multiple) {
        if (!Array.isArray(value) || value.length === 0 || !value.every(v => typeof v === 'string' && v.trim())) {
          throw new Error('fill_invalid_value');
        }
        await commitMultiCombo(page, control, value);
        return;
      }
      if (typeof value !== 'string') throw new Error('fill_invalid_value');
      if (field.name === 'addressLine1' || /^address line 1\b/i.test(String(field.label || ''))) {
        await writeText(control, value, humanPace);
        await control.press('Tab').catch(() => {});
        if (await control.inputValue() !== value) throw new Error('fill_value_unverified');
      } else if (await control.evaluate(el => el.tagName.toLowerCase()) === 'select') {
        await control.selectOption({ label: value });
        if (await control.locator('option:checked').textContent() !== value) throw new Error('fill_value_unverified');
      } else await commitCombo(page, control, value, false, humanPace);
      return;
    case 'phone': {
      if (!value || typeof value.country !== 'string' || typeof value.number !== 'string') throw new Error('fill_invalid_value');
      const country = control.locator('input[role="combobox"]');
      const number = control.locator('input[type="tel"]');
      if (await country.count() !== 1 || await number.count() !== 1) throw new Error('fill_phone_parts_missing');
      await commitCombo(page, country, value.country, true, humanPace);
      await writeText(number, value.number, humanPace);
      const expectedDigits = value.number.replace(/\D/g, '');
      const observedDigits = (await number.inputValue()).replace(/\D/g, '');
      if (!expectedDigits || observedDigits !== expectedDigits) throw new Error('fill_value_unverified');
      return;
    }
    case 'datepicker':
      await fillDatepicker(page, control, field, value, humanPace);
      return;
    case 'file': {
      if (!value?.fileRef || !options.resolveFile) throw new Error('fill_file_missing');
      const file = await options.resolveFile(value.fileRef);
      await control.setInputFiles({ name: file.filename, mimeType: file.mimeType, buffer: await readFile(file.path) });
      const selected = await control.evaluate(el => /** @type {HTMLInputElement} */ (el).files?.[0]?.name);
      if (selected !== file.filename) throw new Error('fill_value_unverified');
      return;
    }
    default: throw new Error('fill_unsupported_control');
  }
}

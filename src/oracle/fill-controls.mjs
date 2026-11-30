// Status: DRAFT

import { readFile } from 'node:fs/promises';

/** Commit a visible combobox choice; text alone is not a selection. */
/** @param {import('playwright').Page} page @param {import('playwright').Locator} locator @param {string} value @param {boolean} [firstCountrySuggestion] */
async function commitCombo(page, locator, value, firstCountrySuggestion = false) {
  await locator.fill(value);
  const firstToken = (value.split(',')[0] || '').trim();
  if (firstCountrySuggestion) {
    const popupId = await locator.getAttribute('aria-controls');
    const popup = popupId ? page.locator(`[id=${JSON.stringify(popupId)}]`) : locator.locator('xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " phone-row ")][1]');
    const suggestions = popup.locator('[role="option"], .cx-select-option, [role="listbox"] li, .cx-select-dropdown li').filter({ visible: true });
    try { await suggestions.first().waitFor({ state: 'visible', timeout: 5000 }); } catch { throw new Error('fill_combobox_uncommitted'); }
    await suggestions.first().click();
  } else {
    const exactOption = page.getByRole('option', { name: value, exact: true }).filter({ visible: true });
    const allOptions = page.locator('[role="option"], .cx-select-option, [role="listbox"] li, .cx-select-dropdown li').filter({ visible: true });
    try { await allOptions.first().waitFor({ state: 'visible', timeout: 5000 }); } catch { throw new Error('fill_combobox_uncommitted'); }
    if (await exactOption.count() === 1) {
      await exactOption.click();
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
      await matches[0]?.click();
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

/** @param {import('playwright').Page} page @param {any} field @param {any} value @param {{resolveFile?:(ref:string)=>Promise<any>,scope?:import('playwright').Locator}} options */
export async function fillControl(page, field, value, options = {}) {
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
  if (await control.count() !== 1) throw new Error('fill_locator_ambiguous');
  switch (field.type) {
    case 'input': case 'text': case 'email': case 'tel': case 'url': case 'number': case 'textarea':
      if (typeof value !== 'string') throw new Error('fill_invalid_value');
      await control.fill(value);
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
      await pill.click();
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
      if (typeof value !== 'string') throw new Error('fill_invalid_value');
      if (field.name === 'addressLine1' || /^address line 1\b/i.test(String(field.label || ''))) {
        await control.fill(value);
        await control.press('Tab').catch(() => {});
        if (await control.inputValue() !== value) throw new Error('fill_value_unverified');
      } else if (await control.evaluate(el => el.tagName.toLowerCase()) === 'select') {
        await control.selectOption({ label: value });
        if (await control.locator('option:checked').textContent() !== value) throw new Error('fill_value_unverified');
      } else await commitCombo(page, control, value);
      return;
    case 'phone': {
      if (!value || typeof value.country !== 'string' || typeof value.number !== 'string') throw new Error('fill_invalid_value');
      const country = control.locator('input[role="combobox"]');
      const number = control.locator('input[type="tel"]');
      if (await country.count() !== 1 || await number.count() !== 1) throw new Error('fill_phone_parts_missing');
      await commitCombo(page, country, value.country, true);
      await number.fill(value.number);
      const expectedDigits = value.number.replace(/\D/g, '');
      const observedDigits = (await number.inputValue()).replace(/\D/g, '');
      if (!expectedDigits || observedDigits !== expectedDigits) throw new Error('fill_value_unverified');
      return;
    }
    case 'datepicker': {
      if (!value || !['month','day','year'].every(part => typeof value[part] === 'string')) throw new Error('fill_invalid_value');
      const inputs = control.locator('input');
      if (await inputs.count() !== 3) throw new Error('fill_date_parts_missing');
      const locations = new Map();
      for (let index = 0; index < 3; index++) {
        const input = inputs.nth(index);
        const identity = [await input.getAttribute('id'), await input.getAttribute('name'), await input.getAttribute('aria-label'), await input.getAttribute('placeholder')].filter(Boolean).join(' ').toLowerCase();
        const parts = ['month','day','year'].filter(part => new RegExp(`\\b${part}\\b|^${part}[-_]`).test(identity));
        if (parts.length !== 1 || locations.has(parts[0])) throw new Error('fill_date_parts_ambiguous');
        locations.set(parts[0], input);
      }
      for (const part of ['month','day','year']) {
        const input = locations.get(part);
        if (!input) throw new Error('fill_date_parts_missing');
        await input.fill(value[part]);
        if (await input.inputValue() !== value[part]) throw new Error('fill_value_unverified');
      }
      return;
    }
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

// Status: DRAFT

import { readFile } from 'node:fs/promises';
import { centerInViewport, humanClick, humanType } from './browser-factory.mjs';

/**
 * Writes text either instantaneously (tests) or at human speed (60-140ms/char, clearing first).
 * @param {import('playwright').Locator} locator
 * @param {string} value
 * @param {boolean} humanPace
 */
async function writeText(locator, value, humanPace) {
  await centerInViewport(locator);
  if (humanPace) {
    await locator.fill('');
    await humanType(locator, value);
    if ((await locator.inputValue()) !== value) {
      await locator.fill(value);
      await locator.dispatchEvent('input');
    }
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
  await centerInViewport(locator);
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

const COMBO_OPTION_SELECTOR = '[role="option"], [role="gridcell"], .cx-select-option, .cx-select__list-item, .cx-multi-select__list-item, [role="listbox"] li, .cx-select-dropdown li';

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
  const options = popup.locator(COMBO_OPTION_SELECTOR).filter({ visible: true });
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

const US_STATE_MAP = /** @type {Record<string, string>} */ ({
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado',
  CT: 'Connecticut', DE: 'Delaware', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho',
  IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana',
  ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi',
  MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey',
  NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma',
  OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota',
  TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington',
  WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming', DC: 'District of Columbia'
});
const US_STATE_REVERSE = Object.fromEntries(Object.entries(US_STATE_MAP).map(([code, name]) => [name.toLowerCase(), code]));

/**
 * Expands a US state code or full name into all equivalent lowercase forms.
 * @param {string} raw
 * @returns {string[]}
 */
function expandStateForms(raw) {
  const clean = raw.trim();
  if (!clean) return [];
  const upper = clean.toUpperCase();
  const lower = clean.toLowerCase();
  const forms = new Set([lower]);
  if (US_STATE_MAP[upper]) forms.add(US_STATE_MAP[upper].toLowerCase());
  if (US_STATE_REVERSE[lower]) forms.add(US_STATE_REVERSE[lower].toLowerCase());
  return Array.from(forms);
}

/**
 * Builds ordered search queries for an Oracle combobox (handling state codes and comma-joined values).
 * @param {any} field
 * @param {string} value
 * @returns {string[]}
 */
function buildComboQueries(field, value) {
  const clean = value.trim();
  const name = String(field?.name || '').toLowerCase();
  const label = String(field?.label || '').toLowerCase().replace(/[*:]/g, '').trim();
  const isState = name === 'region2' || label === 'state' || label === 'state/province';
  const queries = [clean];
  if (isState) {
    const upper = clean.toUpperCase();
    const lower = clean.toLowerCase();
    if (US_STATE_MAP[upper]) queries.push(US_STATE_MAP[upper]);
    else if (US_STATE_REVERSE[lower]) queries.push(US_STATE_REVERSE[lower]);
  }
  const firstToken = (clean.split(',')[0] || '').trim();
  if (clean.includes(',') && firstToken) queries.push(firstToken);
  return Array.from(new Set(queries.filter(Boolean)));
}

/**
 * Picks a unique combobox option from candidate `{ opt, lower }` pairs using city/state/county hints
 * or normalized-place equivalence for 5-digit ZIP codes.
 * @param {Array<{opt:import('playwright').Locator,lower:string}>} candidates
 * @param {string} firstToken
 * @param {{cityHint?:string,countyHint?:string,stateHint?:string}} [hints]
 */
function pickComboCandidate(candidates, firstToken, hints = {}) {
  if (candidates.length === 1) return candidates[0]?.opt || null;
  if (candidates.length === 0) return null;

  let narrowed = candidates;
  const cityHint = (hints.cityHint || '').split(',')[0]?.trim().toLowerCase() || '';
  const countyHint = (hints.countyHint || '').split(',')[0]?.trim().toLowerCase() || '';
  const stateForms = expandStateForms(hints.stateHint || '');
  if (stateForms.length > 0) {
    const byState = narrowed.filter(c => stateForms.some(s => c.lower.endsWith(`, ${s}`) || c.lower.includes(`, ${s},`)));
    if (byState.length > 0) narrowed = byState;
  }
  if (cityHint && narrowed.length > 1) {
    const byCity = narrowed.filter(c => c.lower.includes(`, ${cityHint},`) || c.lower.endsWith(`, ${cityHint}`));
    if (byCity.length > 0) narrowed = byCity;
  }
  if (countyHint && narrowed.length > 1) {
    const byCounty = narrowed.filter(c => c.lower.includes(`, ${countyHint},`) || c.lower.endsWith(`, ${countyHint}`));
    if (byCounty.length > 0) narrowed = byCounty;
  }
  if (narrowed.length === 1) return narrowed[0]?.opt || null;

  // For 5-digit ZIPs, spaced vs unspaced duplicates (e.g. "Mc Kinney" vs "McKinney") represent one place.
  if (/^\d{5}$/.test(firstToken)) {
    const places = new Set(narrowed.map(c => c.lower.replace(/\s+/g, '')));
    if (places.size === 1) return narrowed[0]?.opt || null;
  }
  return null;
}

/**
 * Clicks a combobox option and falls back to DOM mousedown/mouseup/click if the popup remains open.
 * @param {import('playwright').Page} page
 * @param {import('playwright').Locator} inputLocator
 * @param {import('playwright').Locator} optionLocator
 * @param {boolean} humanPace
 */
async function clickComboOption(page, inputLocator, optionLocator, humanPace) {
  await clickControl(page, optionLocator, humanPace);
  if (await inputLocator.getAttribute('aria-expanded') === 'true' || await optionLocator.isVisible().catch(() => false)) {
    await optionLocator.evaluate(el => {
      el.dispatchEvent(new globalThis.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      el.dispatchEvent(new globalThis.MouseEvent('mouseup', { bubbles: true, cancelable: true }));
      /** @type {HTMLElement} */ (el).click();
    }).catch(() => {});
  }
}

/** Commit a visible combobox choice; text alone is not a selection. */
/** @param {import('playwright').Page} page @param {import('playwright').Locator} locator @param {string} value @param {boolean} [firstCountrySuggestion] @param {boolean} [humanPace] @param {{cityHint?:string,countyHint?:string,stateHint?:string}} [hints] @param {any} [field] */
async function commitCombo(page, locator, value, firstCountrySuggestion = false, humanPace = false, hints = {}, field = null) {
  /** @param {string} site @param {Record<string, number|boolean>} [observations] */
  const comboError = (site, observations = {}) => Object.assign(new Error('fill_combobox_uncommitted'), { failureSite: site, ...observations });
  const firstToken = (value.split(',')[0] || '').trim();
  const queries = firstCountrySuggestion ? [value] : buildComboQueries(field, value);
  const acceptedLower = new Set(queries.map(q => q.toLowerCase()));
  if (firstCountrySuggestion) {
    await writeText(locator, value, humanPace);
    if (humanPace) await page.waitForTimeout(1000);
    const popupId = await locator.getAttribute('aria-controls');
    const popup = popupId ? page.locator(`[id=${JSON.stringify(popupId)}]`) : locator.locator('xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " phone-row ")][1]');
    const suggestions = popup.locator(COMBO_OPTION_SELECTOR).filter({ visible: true });
    try { await suggestions.first().waitFor({ state: 'visible', timeout: 5000 }); } catch { throw comboError('fill.combo.no_options', { optionCount: 0 }); }
    await clickComboOption(page, locator, suggestions.first(), humanPace);
  } else {
    let committed = false;
    let sawOptions = false;
    let maxCandidates = 0;
    for (const query of queries) {
      await writeText(locator, query, humanPace);
      const popupId = await locator.getAttribute('aria-controls');
      const popup = popupId ? page.locator(`[id=${JSON.stringify(popupId)}]`) : null;
      if (popup) {
        const popupHandle = await popup.first().elementHandle().catch(() => null);
        if (popupHandle) {
          await page.waitForFunction(el => el.getAttribute('aria-busy') !== 'true', popupHandle, { timeout: 5000 }).catch(() => {});
        }
      }
      const scope = popup || page;
      const allOptions = scope.locator(COMBO_OPTION_SELECTOR).filter({ visible: true });
      const appeared = await allOptions.first().waitFor({ state: 'visible', timeout: 2500 }).then(() => true).catch(() => false);
      if (!appeared) continue;
      if (humanPace) await page.waitForTimeout(2000);

      const count = await allOptions.count();
      if (count === 0) continue;
      sawOptions = true;

      const exactMatches = [];
      const candidates = [];
      const parts = value.split(',').map(s => s.trim()).filter(Boolean);
      const stateHint = (hints.stateHint || (parts.length >= 2 ? parts[parts.length - 1] : '') || '').trim();
      for (let i = 0; i < count; i++) {
        const opt = allOptions.nth(i);
        const lower = ((await opt.textContent()) || '').trim().toLowerCase();
        if (acceptedLower.has(lower)) exactMatches.push(opt);
        if (lower === value.toLowerCase() || lower.startsWith(`${firstToken.toLowerCase()},`) || lower === firstToken.toLowerCase()) {
          candidates.push({ opt, lower });
        }
      }
      maxCandidates = Math.max(maxCandidates, exactMatches.length, candidates.length);
      if (exactMatches.length === 1 && exactMatches[0]) {
        await clickComboOption(page, locator, exactMatches[0], humanPace);
        committed = true;
        break;
      }
      if (value.includes(',') || /^\d{5}/.test(firstToken)) {
        const picked = pickComboCandidate(candidates, firstToken, { ...hints, stateHint });
        if (picked) {
          await clickComboOption(page, locator, picked, humanPace);
          committed = true;
          break;
        }
      }
    }
    if (!committed) throw comboError(!sawOptions ? 'fill.combo.no_options' : maxCandidates > 1 ? 'fill.combo.ambiguous' : 'fill.combo.no_match', { candidateCount: maxCandidates });
  }
  const observed = await locator.inputValue();
  const observedLower = observed.trim().toLowerCase();
  const tokenLower = firstToken.toLowerCase();
  const validObserved = firstCountrySuggestion
    ? Boolean(observed)
    : acceptedLower.has(observedLower) || (Boolean(firstToken) && (observedLower === tokenLower || observedLower.startsWith(`${tokenLower},`)));
  if (!validObserved) throw comboError('fill.combo.verify_value');
  const expanded = await locator.getAttribute('aria-expanded');
  if (expanded === 'true') throw comboError('fill.combo.popup_open', { popupExpanded: true });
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

const US_STATE_ABBR = /** @type {Record<string, string>} */ ({
  alabama: 'al', alaska: 'ak', arizona: 'az', arkansas: 'ar', california: 'ca',
  colorado: 'co', connecticut: 'ct', delaware: 'de', 'district of columbia': 'dc',
  florida: 'fl', georgia: 'ga', hawaii: 'hi', idaho: 'id', illinois: 'il',
  indiana: 'in', iowa: 'ia', kansas: 'ks', kentucky: 'ky', louisiana: 'la',
  maine: 'me', maryland: 'md', massachusetts: 'ma', michigan: 'mi', minnesota: 'mn',
  mississippi: 'ms', missouri: 'mo', montana: 'mt', nebraska: 'ne', nevada: 'nv',
  'new hampshire': 'nh', 'new jersey': 'nj', 'new mexico': 'nm', 'new york': 'ny',
  'north carolina': 'nc', 'north dakota': 'nd', ohio: 'oh', oklahoma: 'ok',
  oregon: 'or', pennsylvania: 'pa', 'rhode island': 'ri', 'south carolina': 'sc',
  'south dakota': 'sd', tennessee: 'tn', texas: 'tx', utah: 'ut', vermont: 'vt',
  virginia: 'va', washington: 'wa', 'west virginia': 'wv', wisconsin: 'wi', wyoming: 'wy'
});

/**
 * Resolves a unique control locator for a scanned field, returning `{ control, directCheckbox }`.
 * @param {import('playwright').Page} page
 * @param {any} field
 * @param {{scope?:import('playwright').Locator}} [options]
 */
async function resolveControlLocator(page, field, options = {}) {
  const selector = field.locatorHints?.selector;
  if (!selector) throw new Error('fill_locator_missing');
  const root = options.scope || page;
  let control = field.type === 'file' || (field.type === 'checkbox' && !selector.includes('input-row'))
    ? root.locator(selector)
    : root.locator(selector).filter({ visible: true });
  if (['checkbox_group', 'checkbox'].includes(field.type) && field.label && selector.includes('input-row')) {
    control = control.filter({ hasText: field.label });
  }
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
    if (await cbByLabel.count() === 1) return { control: cbByLabel, selector, directCheckbox: true };
  }
  if (field.type === 'file' && await control.count() > 1) {
    if (field.label) {
      const targetLabel = String(field.label).trim().toLowerCase();
      const total = await control.count();
      const matches = [];
      for (let i = 0; i < total; i++) {
        const item = control.nth(i);
        const text = await item.evaluate(el => (el.closest('.file-form-element, .input-row, form-element') || el.parentElement)?.textContent || '').catch(() => '');
        if (text.trim().toLowerCase().includes(targetLabel)) matches.push(i);
      }
      if (matches.length === 1 && matches[0] !== undefined) control = control.nth(matches[0]);
    }
    if (await control.count() > 1 && field.id) {
      const byId = root.locator(`[id=${JSON.stringify(field.id)}]`);
      if (await byId.count() === 1) control = byId;
    }
  }
  if (await control.count() !== 1) throw new Error('fill_locator_ambiguous');
  return { control, selector, directCheckbox: false };
}

/**
 * Checks whether a single combobox/select observed string is equivalent to the target answer.
 * @param {string} observedRaw
 * @param {string} targetRaw
 */
function isSingleChoiceEquivalent(observedRaw, targetRaw) {
  const obs = observedRaw.trim().toLowerCase();
  const target = targetRaw.trim().toLowerCase();
  if (!obs || !target) return false;
  if (obs === target) return true;
  const firstToken = (target.split(',')[0] || '').trim();
  if (firstToken && obs === firstToken) return true;
  if (target.startsWith(`${obs},`)) return true;
  const abbrForTarget = US_STATE_ABBR[target];
  if (abbrForTarget && obs === abbrForTarget) return true;
  const abbrForObs = US_STATE_ABBR[obs];
  if (abbrForObs && target === abbrForObs) return true;
  return false;
}

/** @param {string} observedRaw @param {string} targetRaw */
function isPhoneCountryEquivalent(observedRaw, targetRaw) {
  const observed = observedRaw.trim().toLowerCase();
  const target = targetRaw.trim().toLowerCase();
  if (!observed || !target) return false;
  if (isSingleChoiceEquivalent(observed, target)) return true;
  const codedCountry = target.match(/^(\+\d+)\s*\(([^)]+)\)$/);
  if (codedCountry && (observed === codedCountry[1] || observed === codedCountry[2])) return true;
  return observed === '+1' && /^(united states|usa|us|canada)\b/.test(target);
}

/**
 * Detects whether a `file` field already has an uploaded attachment card (e.g. "REMOVE RESUME").
 * @param {import('playwright').Page} page
 * @param {any} field
 * @returns {Promise<boolean>}
 */
async function isFilePrefilled(page, field) {
  const label = String(field?.label || '').toLowerCase();
  const keyword = /cover\s*letter/i.test(label) ? 'cover letter' : /resume|cv/i.test(label) ? 'resume' : '';
  if (!keyword) return false;
  const boxes = page.locator('.file-form-element, .input-row, form-element').filter({ visible: true });
  const count = await boxes.count();
  for (let i = 0; i < count; i++) {
    const text = ((await boxes.nth(i).textContent().catch(() => '')) || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (text.includes('remove') && text.includes(keyword)) return true;
  }
  const removeBtn = page.getByRole('button', { name: new RegExp(`remove\\s+${keyword}`, 'i') }).filter({ visible: true });
  return (await removeBtn.count()) > 0;
}

/**
 * Checks whether a control is already prefilled with an equivalent value to `value`.
 * Returns `false` when state cannot be read cleanly.
 * @param {import('playwright').Page} page
 * @param {any} field
 * @param {any} value
 * @param {{scope?:import('playwright').Locator}} [options]
 * @returns {Promise<boolean>}
 */
export async function isControlPrefilledEquivalent(page, field, value, options = {}) {
  if (!field) return false;
  if (field.type === 'file') return isFilePrefilled(page, field).catch(() => false);
  try {
    const { control, selector, directCheckbox } = await resolveControlLocator(page, field, options);
    switch (field.type) {
      case 'input': case 'text': case 'email': case 'tel': case 'url': case 'number': case 'textarea': {
        if (typeof value !== 'string') return false;
        const obs = (await control.inputValue()).trim().toLowerCase();
        return Boolean(obs) && obs === value.trim().toLowerCase();
      }
      case 'checkbox': {
        if (typeof value !== 'boolean') return false;
        const input = directCheckbox ? control : (selector.includes('input-row') ? control.locator('input[type="checkbox"]') : control);
        return (await input.isChecked()) === value;
      }
      case 'checkbox_group': {
        if (!Array.isArray(value)) return false;
        for (const option of field.options || []) {
          const checkbox = control.getByRole('checkbox', { name: option, exact: true });
          if (await checkbox.count() !== 1) return false;
          if ((await checkbox.isChecked()) !== value.includes(option)) return false;
        }
        return (field.options || []).length > 0;
      }
      case 'radio': case 'radio_pills': {
        if (typeof value !== 'string' || !field.options?.includes(value)) return false;
        let option = control.getByRole('radio', { name: value, exact: true });
        if (await option.count() === 0) option = control.getByRole('radio', { name: value.trim() });
        if (await option.count() === 1) {
          const tag = await option.evaluate(el => el.tagName.toLowerCase()).catch(() => 'input');
          if (tag === 'button') {
            return await option.evaluate(el => Boolean(el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-pressed') === 'true' || (el.className && String(el.className).includes('selected'))));
          }
          return await option.isChecked();
        }
        let pill = control.getByRole('button', { name: value, exact: true });
        if (await pill.count() === 0) pill = control.getByRole('button', { name: value.trim() });
        if (await pill.count() !== 1) return false;
        return await pill.evaluate(el => Boolean(el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-pressed') === 'true' || (el.className && String(el.className).includes('selected'))));
      }
      case 'select': {
        if (field.multiple) {
          if (!Array.isArray(value) || value.length === 0) return false;
          const row = control.locator('xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " input-row ")][1]');
          if (await row.count() !== 1) return false;
          const isFilled = await row.evaluate(el => el.className.includes('input-row--filled')).catch(() => false);
          const containerText = ((await row.locator('.cx-multi-select, .input-row--multiselect').first().textContent().catch(() => '')) || (await row.textContent().catch(() => '')) || '').toLowerCase();
          if (!isFilled && !containerText.trim()) return false;
          return value.every(v => typeof v === 'string' && v.trim() && containerText.includes(v.trim().toLowerCase()));
        }
        if (typeof value !== 'string') return false;
        if (await control.evaluate(el => el.tagName.toLowerCase()) === 'select') {
          const obs = ((await control.locator('option:checked').textContent().catch(() => '')) || '').trim();
          return Boolean(obs) && obs.toLowerCase() === value.trim().toLowerCase();
        }
        return isSingleChoiceEquivalent(await control.inputValue(), value);
      }
      case 'phone': {
        if (!value || typeof value.country !== 'string' || typeof value.number !== 'string') return false;
        const country = control.locator('input[role="combobox"]');
        const number = control.locator('input[type="tel"]');
        if (await country.count() !== 1 || await number.count() !== 1) return false;
        const expectedDigits = value.number.replace(/\D/g, '');
        const observedDigits = (await number.inputValue()).replace(/\D/g, '');
        if (!expectedDigits || observedDigits !== expectedDigits) return false;
        return isPhoneCountryEquivalent(await country.inputValue(), value.country);
      }
      case 'datepicker': {
        const expectedParts = Array.isArray(field.parts) && field.parts.length > 0
          ? field.parts.map((/** @type {any} */ p) => p.part).filter(Boolean)
          : ['month', 'day', 'year'];
        if (!value || typeof value !== 'object' || !expectedParts.every((/** @type {string} */ part) => typeof value[part] === 'string' && value[part].trim())) return false;
        const partEls = control.locator('input, select');
        const count = await partEls.count();
        if (count !== expectedParts.length) return false;
        /** @type {Map<string, import('playwright').Locator>} */
        const locations = new Map();
        for (let index = 0; index < count; index++) {
          const el = partEls.nth(index);
          const identity = [await el.getAttribute('id'), await el.getAttribute('name'), await el.getAttribute('aria-label'), await el.getAttribute('placeholder')].filter(Boolean).join(' ').toLowerCase();
          const matched = expectedParts.filter((/** @type {string} */ part) => new RegExp(`\\b${part}\\b|^${part}[-_]`).test(identity));
          if (matched.length !== 1 || locations.has(matched[0])) return false;
          locations.set(matched[0], el);
        }
        for (const part of expectedParts) {
          const el = locations.get(part);
          if (!el) return false;
          const candidates = datePartCandidates(part, value[part] || '').map(c => c.trim().toLowerCase());
          const tag = await el.evaluate(node => node.tagName.toLowerCase());
          const obs = (tag === 'select' ? ((await el.locator('option:checked').textContent().catch(() => '')) || (await el.inputValue().catch(() => ''))) : await el.inputValue()).trim().toLowerCase();
          if (!obs || !candidates.includes(obs)) return false;
        }
        return true;
      }
      default:
        return false;
    }
  } catch {
    return false;
  }
}

/** @param {import('playwright').Page} page @param {any} field @param {any} value @param {{resolveFile?:(ref:string)=>Promise<any>,scope?:import('playwright').Locator,humanPace?:boolean,hints?:{cityHint?:string,stateHint?:string}}} options */
export async function fillControl(page, field, value, options = {}) {
  const humanPace = Boolean(options.humanPace);
  const { control, selector, directCheckbox } = await resolveControlLocator(page, field, options);
  if (directCheckbox) {
    await setChoice(page, control, Boolean(value));
    return;
  }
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
      const radioMatches = await option.count();
      if (radioMatches === 1) {
        await setChoice(page, option, true);
        return;
      }
      let pill = control.getByRole('button', { name: value, exact: true });
      if (await pill.count() === 0) {
        pill = control.getByRole('button', { name: value.trim() });
      }
      const pillMatches = await pill.count();
      if (radioMatches === 0 && pillMatches === 0) {
        const normalize = (/** @type {string} */ text) => text.replace(/\s+/g, ' ').trim().toLowerCase();
        const labels = control.locator('label').filter({ visible: true });
        const matchingLabels = [];
        for (let i = 0; i < await labels.count(); i++) {
          const label = labels.nth(i);
          if (normalize((await label.textContent()) || '') === normalize(value)) matchingLabels.push(label);
        }
        const label = matchingLabels.length === 1 ? matchingLabels[0] : undefined;
        if (label) {
          const forId = await label.getAttribute('for');
          const input = forId ? control.locator(`input[type="radio"][id=${JSON.stringify(forId)}]`) : null;
          if (input && await input.count() === 1) {
            if (!await input.isChecked()) await clickControl(page, label, humanPace);
            if (!await input.isChecked()) throw new Error('fill_value_unverified');
            return;
          }
        }
      }
      if (pillMatches !== 1 || radioMatches > 1) {
        const normalize = (/** @type {string} */ text) => text.replace(/\s+/g, ' ').trim().toLowerCase();
        const labels = await control.locator('label').allTextContents();
        console.warn('[RADIO-DIAG]', JSON.stringify({
          radioCount: await control.getByRole('radio').count(),
          exactRadioMatches: await control.getByRole('radio', { name: value, exact: true }).count(),
          looseRadioMatches: await control.getByRole('radio', { name: value.trim() }).count(),
          buttonCount: await control.getByRole('button').count(),
          exactButtonMatches: await control.getByRole('button', { name: value, exact: true }).count(),
          looseButtonMatches: await control.getByRole('button', { name: value.trim() }).count(),
          domLabelCount: labels.length,
          normalizedDomLabelMatches: labels.filter(label => normalize(label) === normalize(value)).length,
        }));
        throw new Error('fill_option_ambiguous');
      }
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
      } else await commitCombo(page, control, value, false, humanPace, options.hints, field);
      return;
    case 'phone': {
      if (!value || typeof value.country !== 'string' || typeof value.number !== 'string') throw new Error('fill_invalid_value');
      const country = control.locator('input[role="combobox"]');
      const number = control.locator('input[type="tel"]');
      if (await country.count() !== 1 || await number.count() !== 1) throw new Error('fill_phone_parts_missing');
      const observedCountry = (await country.inputValue()).trim();
      if (observedCountry) {
        if (!isPhoneCountryEquivalent(observedCountry, value.country)) throw new Error('fill_value_unverified');
      } else {
        const countryQuery = (value.country.trim().match(/^\+\d+\s*\(([^)]+)\)$/)?.[1] || value.country).trim();
        await commitCombo(page, country, countryQuery, true, humanPace);
      }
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
      const containerHandle = await control.evaluateHandle(el => el.closest('.file-form-element, .input-row, form-element') || el.parentElement).catch(() => null);
      await control.setInputFiles({ name: file.filename, mimeType: file.mimeType, buffer: await readFile(file.path) });
      const selected = await control.evaluate(el => /** @type {HTMLInputElement} */ (el).files?.[0]?.name).catch(() => null);
      if (selected === file.filename) return;
      if (containerHandle) {
        await page.waitForFunction(
          (args) => {
            const text = (args.el?.textContent || '').toLowerCase();
            return !text.includes('uploading') && text.includes(args.name.toLowerCase());
          },
          { el: containerHandle, name: file.filename },
          { timeout: 10000 }
        ).catch(() => { throw Object.assign(new Error('fill_value_unverified'), { failureSite: 'fill.upload.verify' }); });
        return;
      }
      throw Object.assign(new Error('fill_value_unverified'), { failureSite: 'fill.upload.verify' });
    }
    default: throw new Error('fill_unsupported_control');
  }
}

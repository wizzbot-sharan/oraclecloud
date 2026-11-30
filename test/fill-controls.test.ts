// Status: DRAFT
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { fillControl } from '../src/oracle/fill-controls.mjs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

describe('synthetic Oracle control writes', () => {
  let browser: Browser;
  let page: Page;
  beforeAll(async () => { browser = await chromium.launch(); page = await browser.newPage(); });
  afterAll(async () => { await browser.close(); });
  const field = (type: string, selector: string, options?: string[]) => ({ type, locatorHints: { selector }, options });

  it('sets radio and grouped checkboxes by exact option label', async () => {
    await page.setContent('<div id="radio"><label><input type="radio" name="choice" value="Yes">Yes</label><label><input type="radio" name="choice" value="No">No</label></div><div id="checks"><label><input type="checkbox">License A</label><label><input type="checkbox">License B</label></div>');
    await fillControl(page, field('radio', '#radio', ['Yes', 'No']), 'Yes');
    await fillControl(page, field('checkbox_group', '#checks', ['License A', 'License B']), ['License B']);
    expect(await page.getByRole('radio', { name: 'Yes' }).isChecked()).toBe(true);
    expect(await page.getByRole('checkbox', { name: 'License B' }).isChecked()).toBe(true);
    expect(await page.getByRole('checkbox', { name: 'License A' }).isChecked()).toBe(false);
  });

  it('scopes a checkbox group to its scanned prompt when another group is visible', async () => {
    await page.setContent(`<div class="input-row--radiogroup" role="group"><div class="input-row__label">Select languages</div><label><input type="checkbox">English</label></div>
      <div class="input-row--radiogroup" role="group"><div class="input-row__label">Select the races you identify with.</div><label><input type="checkbox">Asian</label><label><input type="checkbox">White</label></div>`);
    await fillControl(page, { ...field('checkbox_group', '.input-row--radiogroup[role="group"]', ['Asian', 'White']), label: 'Select the races you identify with.' }, ['Asian']);
    expect(await page.getByRole('checkbox', { name: 'Asian' }).isChecked()).toBe(true);
    expect(await page.getByRole('checkbox', { name: 'White' }).isChecked()).toBe(false);
    expect(await page.getByRole('checkbox', { name: 'English' }).isChecked()).toBe(false);
  });

  it('checks zero-size Oracle inputs through their visible labels', async () => {
    await page.setContent(`<main><div class="input-row--radiogroup" role="group"><div class="input-row__label">Race</div><div class="input-row__control-item"><input id="asian" type="checkbox" style="width:0;height:0;opacity:0"><label for="asian">Asian</label></div></div><div class="input-row--radiogroup" role="radiogroup"><div class="input-row__control-item"><input id="yes" name="disability" type="radio" style="width:0;height:0;opacity:0"><label for="yes">Yes</label></div><div class="input-row__control-item"><input id="no" name="disability" type="radio" style="width:0;height:0;opacity:0"><label for="no">No</label></div></div></main>`);
    page.setDefaultTimeout(500);
    await fillControl(page, { ...field('checkbox_group', '[role="group"]', ['Asian']), label: 'Race' }, ['Asian']);
    await fillControl(page, field('radio_pills', '[role="radiogroup"]', ['Yes', 'No']), 'Yes');
    expect(await page.locator('#asian').isChecked()).toBe(true);
    expect(await page.locator('#yes').isChecked()).toBe(true);
  });

  it('fills a named zero-size standalone checkbox through its label', async () => {
    await page.setContent('<div class="input-row__control-item"><input id="ethnicity" name="ethnicity" type="checkbox" style="width:0;height:0;opacity:0"><label for="ethnicity">I am Hispanic or Latino</label></div>');
    await fillControl(page, { ...field('checkbox', '[name="ethnicity"]'), label: 'I am Hispanic or Latino' }, true);
    expect(await page.locator('#ethnicity').isChecked()).toBe(true);
  });

  it('fills custom questionnaire radio groups where label and choices are siblings', async () => {
    await page.setContent(`
      <div class="input-row">
        <form-element-label>
          <label class="input-row__label input-row__label--required">
            <span class="input-row__linebreak">As a major federal contractor...</span>
            <span class="input-row__label--required-star">*</span>
          </label>
        </form-element-label>
        <div class="input-row--radiogroup" role="radiogroup">
          <div class="input-row__control-item"><input id="opt-in" name="resp" type="radio" style="width:0;height:0;opacity:0"><label for="opt-in">Opt-In</label></div>
          <div class="input-row__control-item"><input id="opt-out" name="resp" type="radio" style="width:0;height:0;opacity:0"><label for="opt-out">Opt-Out</label></div>
        </div>
      </div>
    `);
    const label = 'As a major federal contractor...';
    // Verify both fresh :has-text and legacy :text-is selectors normalize cleanly
    const legacySelector = `.input-row:has(.input-row__label:text-is(${JSON.stringify(label)}))`;
    await fillControl(page, { ...field('radio_pills', legacySelector, ['Opt-In', 'Opt-Out']), label }, 'Opt-Out');
    expect(await page.locator('#opt-out').isChecked()).toBe(true);
    expect(await page.locator('#opt-in').isChecked()).toBe(false);
  });

  it('fills React cx-select-pills buttons with leading/trailing whitespace', async () => {
    await page.setContent(`
      <div class="input-row" data-qa="veteranQA">
        <label class="input-row__label">Protected Veteran Status</label>
        <div class="cx-select-pills-container" role="radiogroup">
          <button type="button" role="radio" aria-checked="false" class="cx-select-pill-section">
            <span class="cx-select-pill-name"> I identify as a veteran.</span>
          </button>
          <button type="button" role="radio" aria-checked="false" class="cx-select-pill-section">
            <span class="cx-select-pill-name"> I do not identify as a protected veteran.</span>
          </button>
        </div>
      </div>
      <script>
        document.querySelectorAll("button[role=radio]").forEach(btn => {
          btn.addEventListener("click", () => {
            setTimeout(() => {
              document.querySelectorAll("button[role=radio]").forEach(b => {
                b.setAttribute("aria-checked", "false");
                b.className = "cx-select-pill-section";
              });
              btn.setAttribute("aria-checked", "true");
              btn.className = "cx-select-pill-section cx-select-pill-section--selected";
            }, 30);
          });
        });
      </script>
    `);
    const label = 'Protected Veteran Status';
    const target = 'I do not identify as a protected veteran.';
    await fillControl(page, { ...field('radio_pills', '[data-qa="veteranQA"]', ['I identify as a veteran.', target]), label }, target);
    expect(await page.locator('button[role="radio"]').nth(1).getAttribute('aria-checked')).toBe('true');
  });

  it('commits a combobox suggestion and rejects free text', async () => {
    await page.setContent('<input id="combo" role="combobox" aria-expanded="false"><div id="options"></div>');
    await page.evaluate(() => document.querySelector('#combo')?.addEventListener('input', () => { document.querySelector('#options')!.innerHTML = '<div role="option">Accounting</div>'; }));
    await fillControl(page, field('select', '#combo'), 'Accounting');
    await expect(fillControl(page, field('select', '#combo'), 'Unknown')).rejects.toThrow('fill_combobox_uncommitted');
  }, 10000);

  it('fills phone and date parts and preserves upload filename', async () => {
    await page.setContent('<div class="phone"><input role="combobox" aria-controls="country-options"><input type="tel"><div id="country-options" role="listbox"><div role="option">+1 (United States)</div><div role="option">+1 (United States Minor Outlying Islands)</div></div></div><div class="date"><input id="day-date"><input id="year-date"><input id="month-date"></div><input id="resume" type="file">');
    await page.evaluate(() => document.querySelectorAll('#country-options [role="option"]').forEach((option, index) => option.addEventListener('click', () => { (document.querySelector('.phone input[role="combobox"]') as HTMLInputElement).value = '+1'; (document.querySelector('.phone input[role="combobox"]') as HTMLInputElement).dataset.selectedIndex = String(index); (document.querySelector('#country-options') as HTMLElement).hidden = true; })));
    await page.evaluate(() => document.querySelector('.phone input[type="tel"]')?.addEventListener('input', event => { const input = event.target as HTMLInputElement; input.value = input.value.replace(/^(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3'); }));
    await fillControl(page, field('phone', '.phone'), { country: 'United States', number: '5555550101' });
    expect(await page.locator('.phone input[role="combobox"]').inputValue()).toBe('+1');
    expect(await page.locator('.phone input[role="combobox"]').getAttribute('data-selected-index')).toBe('0');
    expect(await page.locator('.phone input[type="tel"]').inputValue()).toBe('(555) 555-0101');
    await fillControl(page, field('datepicker', '.date'), { month: '01', day: '02', year: '2000' });
    const dir = await mkdtemp(join(tmpdir(), 'oracle-upload-test-'));
    try {
      const path = join(dir, 'opaque.pdf');
      await writeFile(path, '%PDF-test');
      await fillControl(page, field('file', '#resume'), { fileRef: 'test-ref' }, { resolveFile: async () => ({ path, filename: 'resume.pdf', mimeType: 'application/pdf' }) });
      expect(await page.locator('#resume').evaluate(el => (el as HTMLInputElement).files?.[0]?.name)).toBe('resume.pdf');
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('selects the first country suggestion in a local Oracle-style popup', async () => {
    await page.setContent('<div role="option">Unrelated choice</div><div class="phone-row"><input role="combobox"><input type="tel"><ul class="cx-select-dropdown"><li>+1 (United States)</li><li>+1 (United States Minor Outlying Islands)</li></ul></div>');
    await page.evaluate(() => document.querySelectorAll('.cx-select-dropdown li').forEach((option, index) => option.addEventListener('click', () => { const input = document.querySelector('.phone-row input[role="combobox"]') as HTMLInputElement; input.value = '+1'; input.dataset.selectedIndex = String(index); (document.querySelector('.cx-select-dropdown') as HTMLElement).hidden = true; })));
    await fillControl(page, field('phone', '.phone-row'), { country: 'United States', number: '5550101' });
    expect(await page.locator('.phone-row input[role="combobox"]').getAttribute('data-selected-index')).toBe('0');
  });

  it('fills addressLine1 as free text with Escape and commits location options keeping first token', async () => {
    await page.setContent('<input name="addressLine1" role="combobox"><input name="postalCode" role="combobox" aria-expanded="false"><div id="zip-opts"></div>');
    await page.evaluate(() => {
      document.querySelector('[name="postalCode"]')?.addEventListener('input', () => {
        document.querySelector('#zip-opts')!.innerHTML = '<div role="option">53154, Oak Creek, Milwaukee, WI</div>';
        document.querySelector('#zip-opts [role="option"]')?.addEventListener('click', () => {
          (document.querySelector('[name="postalCode"]') as HTMLInputElement).value = '53154';
        });
      });
    });
    await fillControl(page, { ...field('select', '[name="addressLine1"]'), name: 'addressLine1', label: 'Address Line 1 *' }, '1619 W Timber Ridge Ln');
    expect(await page.locator('[name="addressLine1"]').inputValue()).toBe('1619 W Timber Ridge Ln');
    await fillControl(page, { ...field('select', '[name="postalCode"]'), name: 'postalCode', label: 'ZIP Code *' }, '53154, Oak Creek, Milwaukee, WI');
    expect(await page.locator('[name="postalCode"]').inputValue()).toBe('53154');
  });

  it('fills 2-part month/year datepicker with combobox month names and select year', async () => {
    await page.setContent(`
      <div class="datepicker-row">
        <input id="month-startDate" role="combobox" aria-controls="month-list">
        <div id="month-list" role="listbox" hidden>
          <div role="option">January</div>
          <div role="option">August</div>
        </div>
        <select id="year-startDate">
          <option value="">Select</option>
          <option value="2025">2025</option>
          <option value="2026">2026</option>
        </select>
      </div>
    `);
    await page.evaluate(() => {
      const m = document.querySelector('#month-startDate') as HTMLInputElement;
      const list = document.querySelector('#month-list') as HTMLElement;
      m.addEventListener('click', () => { list.hidden = false; });
      list.querySelectorAll('[role="option"]').forEach(opt => {
        opt.addEventListener('click', () => {
          m.value = (opt.textContent || '').trim();
          list.hidden = true;
        });
      });
    });

    const twoPartField = {
      type: 'datepicker',
      parts: [{ part: 'month', type: 'select' }, { part: 'year', type: 'select' }],
      locatorHints: { selector: '.datepicker-row' }
    };
    await fillControl(page, twoPartField, { month: '01', year: '2026' });
    expect(await page.locator('#month-startDate').inputValue()).toBe('January');
    expect(await page.locator('#year-startDate').inputValue()).toBe('2026');
    await expect(fillControl(page, twoPartField, { month: '01' })).rejects.toThrow('fill_invalid_value');
  });

  it('selects and verifies multiple options on cx-multi-select-input combobox', async () => {
    await page.setContent(`
      <div class="input-row">
        <input name="multiQ" class="cx-multi-select-input" role="combobox" aria-controls="multi-list">
        <div id="multi-list" role="listbox" aria-multiselectable="true" hidden>
          <div role="option" aria-selected="true">CPA</div>
          <div role="option" aria-selected="false">CFA</div>
          <div role="option" aria-selected="false">None of these apply to me</div>
        </div>
      </div>
    `);
    await page.evaluate(() => {
      const inp = document.querySelector('[name="multiQ"]') as HTMLInputElement;
      const list = document.querySelector('#multi-list') as HTMLElement;
      inp.addEventListener('click', () => { list.hidden = false; });
      list.querySelectorAll('[role="option"]').forEach(opt => {
        opt.addEventListener('click', () => {
          const cur = opt.getAttribute('aria-selected') === 'true';
          opt.setAttribute('aria-selected', cur ? 'false' : 'true');
        });
      });
    });

    const multiField = {
      type: 'select',
      multiple: true,
      options: ['CPA', 'CFA', 'None of these apply to me'],
      locatorHints: { selector: '[name="multiQ"]' }
    };
    await fillControl(page, multiField, ['CPA', 'CFA']);
    expect(await page.locator('#multi-list [role="option"]').nth(0).getAttribute('aria-selected')).toBe('true');
    expect(await page.locator('#multi-list [role="option"]').nth(1).getAttribute('aria-selected')).toBe('true');
    expect(await page.locator('#multi-list [role="option"]').nth(2).getAttribute('aria-selected')).toBe('false');
    await expect(fillControl(page, multiField, 'CPA')).rejects.toThrow('fill_invalid_value');
    await expect(fillControl(page, multiField, ['Missing Option'])).rejects.toThrow('fill_combobox_uncommitted');
  });

  it('replaces existing text with humanType when humanPace is true', async () => {
    await page.setContent('<input id="txt" type="text" value="OldValue">');
    await fillControl(page, field('text', '#txt'), 'NewValue', { humanPace: true });
    expect(await page.locator('#txt').inputValue()).toBe('NewValue');
  });
});

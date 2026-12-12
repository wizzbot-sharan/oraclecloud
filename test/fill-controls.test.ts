// Status: DRAFT
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { fillControl, isControlPrefilledEquivalent } from '../src/oracle/fill-controls.mjs';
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

  it('fills a hidden native radio through its unique visible label', async () => {
    await page.setContent(`
      <div class="input-row input-row--radiogroup" role="radiogroup">
        <label class="input-row__label">Synthetic question</label>
        <div class="input-row__control-container">
          <input id="choice-a" type="radio" name="choice" style="display:none" aria-labelledby="choice-a-label">
          <label for="choice-a"><span id="choice-a-label" aria-hidden="true">Option A</span></label>
          <input id="choice-b" type="radio" name="choice" style="display:none" aria-labelledby="choice-b-label">
          <label for="choice-b"><span id="choice-b-label" aria-hidden="true">Option B</span></label>
        </div>
      </div>
    `);
    await fillControl(page, field('radio_pills', '.input-row--radiogroup', ['Option A', 'Option B']), 'Option B');
    expect(await page.locator('#choice-b').isChecked()).toBe(true);
    expect(await page.locator('#choice-a').isChecked()).toBe(false);
  });

  it('rejects duplicate visible labels for hidden native radios', async () => {
    await page.setContent(`
      <div class="input-row input-row--radiogroup" role="radiogroup">
        <input id="choice-a" type="radio" name="choice" style="display:none"><label for="choice-a">Option A</label>
        <input id="choice-b" type="radio" name="choice" style="display:none"><label for="choice-b">Option A</label>
      </div>
    `);
    await expect(fillControl(page, field('radio_pills', '.input-row--radiogroup', ['Option A']), 'Option A')).rejects.toThrow('fill_option_ambiguous');
    expect(await page.locator('input[type="radio"]:checked').count()).toBe(0);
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
    await expect(fillControl(page, field('select', '#combo'), 'Unknown')).rejects.toMatchObject({ message: 'fill_combobox_uncommitted', failureSite: 'fill.combo.no_match' });
  }, 10000);

  it('distinguishes no options, ambiguous choices, and an open popup', async () => {
    await page.setContent('<input id="combo" role="combobox" aria-controls="options" aria-expanded="false"><div id="options"></div>');
    await expect(fillControl(page, field('select', '#combo'), 'Missing')).rejects.toMatchObject({ failureSite: 'fill.combo.no_options' });
    await page.locator('#options').evaluate(el => { el.innerHTML = '<div role="option">Accounting</div><div role="option">Accounting</div>'; });
    await expect(fillControl(page, field('select', '#combo'), 'Accounting')).rejects.toMatchObject({ failureSite: 'fill.combo.ambiguous', candidateCount: 2 });
    await page.locator('#options').evaluate(el => { el.innerHTML = '<div role="option">Accounting</div>'; });
    await page.locator('#combo').evaluate(el => el.setAttribute('aria-expanded', 'true'));
    await expect(fillControl(page, field('select', '#combo'), 'Accounting')).rejects.toMatchObject({ failureSite: 'fill.combo.popup_open' });
    await page.setContent('<input id="combo" role="combobox" aria-controls="options" aria-expanded="false"><div id="options"><div role="option">Accounting</div></div>');
    await page.locator('[role="option"]').evaluate(el => el.addEventListener('click', () => { const input = document.querySelector('#combo') as HTMLInputElement; input.value = 'Wrong'; input.setAttribute('aria-expanded', 'false'); (document.querySelector('#options') as HTMLElement).hidden = true; }));
    await expect(fillControl(page, field('select', '#combo'), 'Accounting')).rejects.toMatchObject({ failureSite: 'fill.combo.verify_value' });
  }, 15000);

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

  it('disambiguates shared attachment-upload file inputs by label and id', async () => {
    await page.setContent(`
      <div class="file-form-element"><span>Drop Resume Here or Upload Resume</span><input id="attachment-upload-4" name="attachment-upload" type="file"></div>
      <div class="file-form-element"><span>Drop Cover Letter Here or Upload Cover Letter</span><input id="attachment-upload-5" name="attachment-upload" type="file"></div>
    `);
    const dir = await mkdtemp(join(tmpdir(), 'oracle-upload-multi-'));
    try {
      const path = join(dir, 'opaque.pdf');
      await writeFile(path, '%PDF-test');
      await fillControl(page, { type: 'file', id: 'attachment-upload-4', label: 'Upload Resume', locatorHints: { selector: '[name="attachment-upload"]' } }, { fileRef: 'test-ref' }, { resolveFile: async () => ({ path, filename: 'resume.pdf', mimeType: 'application/pdf' }) });
      expect(await page.locator('#attachment-upload-4').evaluate(el => (el as HTMLInputElement).files?.[0]?.name)).toBe('resume.pdf');
      expect(await page.locator('#attachment-upload-5').evaluate(el => (el as HTMLInputElement).files?.length)).toBe(0);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('waits for Oracle async Uploading... state to finish and verifies filename in container', async () => {
    await page.setContent(`
      <div class="file-form-element" id="resume-box">
        <span>Drop Resume Here or Upload Resume</span>
        <input id="attachment-upload-4" name="attachment-upload" type="file">
      </div>
    `);
    await page.evaluate(() => {
      const box = document.querySelector('#resume-box')!;
      const input = document.querySelector('#attachment-upload-4') as HTMLInputElement;
      input.addEventListener('change', () => {
        const name = input.files?.[0]?.name || 'resume.pdf';
        input.value = '';
        box.innerHTML = '<span>Uploading...</span>';
        setTimeout(() => {
          box.innerHTML = `<span>${name}</span>`;
        }, 150);
      });
    });
    const dir = await mkdtemp(join(tmpdir(), 'oracle-upload-async-'));
    try {
      const path = join(dir, 'opaque.pdf');
      await writeFile(path, '%PDF-test');
      await fillControl(page, { type: 'file', id: 'attachment-upload-4', label: 'Upload Resume', locatorHints: { selector: '[name="attachment-upload"]' } }, { fileRef: 'test-ref' }, { resolveFile: async () => ({ path, filename: 'resume.pdf', mimeType: 'application/pdf' }) });
      expect(await page.locator('#resume-box').textContent()).toContain('resume.pdf');
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('identifies a file upload that never verifies', async () => {
    await page.setContent('<div class="file-form-element"><input id="resume" type="file"><span>Uploading...</span></div>');
    await page.locator('#resume').evaluate(el => el.addEventListener('change', () => { (el as HTMLInputElement).value = ''; }));
    const dir = await mkdtemp(join(tmpdir(), 'oracle-upload-failure-'));
    try {
      const path = join(dir, 'opaque.pdf');
      await writeFile(path, '%PDF-test');
      await expect(fillControl(page, field('file', '#resume'), { fileRef: 'synthetic' }, { resolveFile: async () => ({ path, filename: 'resume.pdf', mimeType: 'application/pdf' }) })).rejects.toMatchObject({ message: 'fill_value_unverified', failureSite: 'fill.upload.verify' });
    } finally { await rm(dir, { recursive: true, force: true }); }
  }, 15000);

  it('selects the first country suggestion in a local Oracle-style popup', async () => {
    await page.setContent('<div role="option">Unrelated choice</div><div class="phone-row"><input role="combobox"><input type="tel"><ul class="cx-select-dropdown"><li>+1 (United States)</li><li>+1 (United States Minor Outlying Islands)</li></ul></div>');
    await page.evaluate(() => document.querySelectorAll('.cx-select-dropdown li').forEach((option, index) => option.addEventListener('click', () => { const input = document.querySelector('.phone-row input[role="combobox"]') as HTMLInputElement; input.value = '+1'; input.dataset.selectedIndex = String(index); (document.querySelector('.cx-select-dropdown') as HTMLElement).hidden = true; })));
    await fillControl(page, field('phone', '.phone-row'), { country: 'United States', number: '5550101' });
    expect(await page.locator('.phone-row input[role="combobox"]').getAttribute('data-selected-index')).toBe('0');
  });

  it('extracts country name from "+1 (United States)" when filtering phone country suggestions', async () => {
    await page.setContent('<div class="phone-row"><input role="combobox"><input type="tel"><ul class="cx-select-dropdown" hidden><li>+1 (United States)</li></ul></div>');
    await page.evaluate(() => {
      const input = document.querySelector('.phone-row input[role="combobox"]') as HTMLInputElement;
      const list = document.querySelector('.cx-select-dropdown') as HTMLElement;
      input.addEventListener('input', () => {
        list.hidden = input.value.trim().toLowerCase() !== 'united states';
      });
      list.querySelector('li')?.addEventListener('click', () => { input.value = '+1'; list.hidden = true; });
    });
    await fillControl(page, field('phone', '.phone-row'), { country: '+1 (United States)', number: '5735370780' });
    expect(await page.locator('.phone-row input[role="combobox"]').inputValue()).toBe('+1');
    expect(await page.locator('.phone-row input[type="tel"]').inputValue()).toBe('5735370780');
  });

  it('keeps a matching preselected phone country code when filling the number', async () => {
    await page.setContent('<div class="phone-row"><input role="combobox" value="+1" aria-expanded="false"><input type="tel"></div>');
    await page.evaluate(() => { (document.querySelector('.phone-row input[role="combobox"]') as HTMLInputElement).addEventListener('input', event => { (event.target as HTMLInputElement).dataset.changed = 'true'; }); });
    await fillControl(page, field('phone', '.phone-row'), { country: '+1 (United States)', number: '5550101' });
    expect(await page.locator('.phone-row input[role="combobox"]').inputValue()).toBe('+1');
    expect(await page.locator('.phone-row input[role="combobox"]').getAttribute('data-changed')).toBeNull();
    expect(await page.locator('.phone-row input[type="tel"]').inputValue()).toBe('5550101');
  }, 10000);

  it('stops without changing a different preselected phone country code', async () => {
    await page.setContent('<div class="phone-row"><input role="combobox" value="+44" aria-expanded="false"><input type="tel"></div>');
    await expect(fillControl(page, field('phone', '.phone-row'), { country: '+1 (United States)', number: '5550101' })).rejects.toThrow('fill_value_unverified');
    expect(await page.locator('.phone-row input[role="combobox"]').inputValue()).toBe('+44');
    expect(await page.locator('.phone-row input[type="tel"]').inputValue()).toBe('');
  }, 10000);

  it('centers controls in viewport so a fixed sticky header cannot block combobox options', async () => {
    await page.setContent(`
      <div style="position:fixed;top:0;left:0;right:0;height:80px;background:#fff;z-index:9999;">Sticky Header</div>
      <div style="height:500px;">Spacer</div>
      <div class="phone-row"><input role="combobox"><input type="tel"><ul class="cx-select-dropdown" hidden><li>+1 (United States)</li><li>+1 (Minor Outlying Islands)</li></ul></div>
      <div style="height:1500px;">Bottom Spacer</div>
    `);
    await page.evaluate(() => {
      window.scrollTo(0, 500);
      const input = document.querySelector('.phone-row input[role="combobox"]') as HTMLInputElement;
      const list = document.querySelector('.cx-select-dropdown') as HTMLElement;
      input.addEventListener('input', () => { list.hidden = false; });
      list.querySelectorAll('li').forEach((li, idx) => {
        li.addEventListener('click', () => { input.value = '+1'; input.dataset.idx = String(idx); list.hidden = true; });
      });
    });
    await fillControl(page, field('phone', '.phone-row'), { country: 'United States', number: '5735370780' }, { humanPace: true });
    expect(await page.locator('.phone-row input[role="combobox"]').getAttribute('data-idx')).toBe('0');
  }, 15000);

  it('falls back to direct DOM click on phone country option if overlay intercepts mouse click', async () => {
    await page.setContent(`
      <div style="position:fixed;inset:0;z-index:9999;background:transparent;"></div>
      <div class="phone-row">
        <input role="combobox" aria-expanded="false">
        <input type="tel">
        <ul class="cx-select-dropdown" hidden><li>+1 (United States)</li></ul>
      </div>
    `);
    await page.evaluate(() => {
      const input = document.querySelector('.phone-row input[role="combobox"]') as HTMLInputElement;
      const list = document.querySelector('.cx-select-dropdown') as HTMLElement;
      input.addEventListener('input', () => { list.hidden = false; input.setAttribute('aria-expanded', 'true'); });
      list.querySelector('li')?.addEventListener('click', () => {
        input.value = '+1';
        input.setAttribute('aria-expanded', 'false');
        list.hidden = true;
      });
    });
    await fillControl(page, field('phone', '.phone-row'), { country: 'United States', number: '5735370780' }, { humanPace: true });
    expect(await page.locator('.phone-row input[role="combobox"]').inputValue()).toBe('+1');
    expect(await page.locator('.phone-row input[role="combobox"]').getAttribute('aria-expanded')).toBe('false');
  }, 10000);

  it('centers controls inside an inner overflow-y scroll container when window cannot scroll', async () => {
    await page.setContent(`
      <style>html, body { margin: 0; height: 100%; overflow: hidden; }</style>
      <div style="position:fixed;top:0;left:0;right:0;height:70px;background:#fff;z-index:9999;">Sticky Header</div>
      <div id="inner-scroller" style="height:100vh;overflow-y:auto;">
        <div style="height:1400px;">Top Spacer</div>
        <div class="phone-row">
          <input role="combobox" aria-expanded="false">
          <input type="tel">
          <div role="grid" class="cx-select__list" hidden>
            <div role="row"><div role="gridcell" class="cx-select__list-item">+1 (United States)</div></div>
          </div>
        </div>
        <div style="height:1400px;">Bottom Spacer</div>
      </div>
    `);
    await page.evaluate(() => {
      const scroller = document.getElementById('inner-scroller')!;
      scroller.scrollTop = 1380;
      const input = document.querySelector('.phone-row input[role="combobox"]') as HTMLInputElement;
      const list = document.querySelector('.cx-select__list') as HTMLElement;
      input.addEventListener('input', () => { list.hidden = false; input.setAttribute('aria-expanded', 'true'); });
      list.querySelector('.cx-select__list-item')?.addEventListener('click', () => {
        input.value = '+1';
        input.setAttribute('aria-expanded', 'false');
        list.hidden = true;
      });
    });
    await fillControl(page, field('phone', '.phone-row'), { country: 'United States', number: '5735370780' }, { humanPace: true });
    const rect = await page.locator('.phone-row input[role="combobox"]').evaluate(el => el.getBoundingClientRect());
    const vh = await page.evaluate(() => window.innerHeight);
    expect(rect.top).toBeGreaterThan(100);
    expect(rect.bottom).toBeLessThan(vh - 100);
    expect(await page.locator('.phone-row input[role="combobox"]').inputValue()).toBe('+1');
  }, 15000);

  it('commits Oracle role="grid" / .cx-select__list-item phone country suggestions', async () => {
    await page.setContent(`
      <div class="phone-row">
        <input id="cc" role="combobox" aria-controls="cc-listbox" aria-expanded="false">
        <input type="tel">
        <div id="cc-listbox" role="grid" class="cx-select__list" hidden>
          <div role="row"><div role="gridcell" class="cx-select__list-item">+1 (United States)</div></div>
          <div role="row"><div role="gridcell" class="cx-select__list-item">+1 (United States Minor Outlying Islands)</div></div>
        </div>
      </div>
    `);
    await page.evaluate(() => {
      const input = document.querySelector('#cc') as HTMLInputElement;
      const list = document.querySelector('#cc-listbox') as HTMLElement;
      input.addEventListener('input', () => { list.hidden = false; input.setAttribute('aria-expanded', 'true'); });
      list.querySelectorAll('.cx-select__list-item').forEach((item, idx) => {
        item.addEventListener('click', () => {
          input.value = '+1';
          input.dataset.idx = String(idx);
          input.setAttribute('aria-expanded', 'false');
          list.hidden = true;
        });
      });
    });
    await fillControl(page, field('phone', '.phone-row'), { country: '+1 (United States)', number: '5735370780' }, { humanPace: true });
    expect(await page.locator('#cc').inputValue()).toBe('+1');
    expect(await page.locator('#cc').getAttribute('data-idx')).toBe('0');
  }, 15000);

  it('commits phone country option via mousedown/click fallback even when aria-expanded is absent', async () => {
    await page.setContent(`
      <div style="position:fixed;inset:0;z-index:9999;background:transparent;"></div>
      <div class="phone-row">
        <input role="combobox" aria-controls="cc-listbox-2">
        <input type="tel">
        <div id="cc-listbox-2" role="grid" class="cx-select__list" hidden>
          <div role="row"><div role="gridcell" class="cx-select__list-item">+1 (United States)</div></div>
        </div>
      </div>
    `);
    await page.evaluate(() => {
      const input = document.querySelector('.phone-row input[role="combobox"]') as HTMLInputElement;
      const list = document.querySelector('#cc-listbox-2') as HTMLElement;
      input.addEventListener('input', () => { list.hidden = false; });
      list.querySelector('.cx-select__list-item')?.addEventListener('mousedown', () => {
        input.value = '+1';
        list.hidden = true;
      });
    });
    await fillControl(page, field('phone', '.phone-row'), { country: 'United States', number: '5735370780' }, { humanPace: true });
    expect(await page.locator('.phone-row input[role="combobox"]').inputValue()).toBe('+1');
  }, 15000);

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

  it('commits Oracle role="grid" ZIP option via cityHint and DOM fallback when full option text is kept', async () => {
    await page.setContent(`
      <input name="postalCode" role="combobox" aria-controls="zip-grid" aria-expanded="false">
      <div id="zip-grid" role="grid" class="cx-select__list" hidden>
        <div role="row"><div role="gridcell" class="cx-select__list-item">66223, Leawood, Johnson, Kansas</div></div>
        <div role="row"><div role="gridcell" class="cx-select__list-item">66223, Mission, Johnson, Kansas</div></div>
        <div role="row"><div role="gridcell" class="cx-select__list-item">66223, Overland Park, Johnson, Kansas</div></div>
      </div>
    `);
    await page.evaluate(() => {
      const input = document.querySelector('[name="postalCode"]') as HTMLInputElement;
      const list = document.querySelector('#zip-grid') as HTMLElement;
      input.addEventListener('input', () => { list.hidden = false; input.setAttribute('aria-expanded', 'true'); });
      list.querySelectorAll('.cx-select__list-item').forEach(item => {
        item.addEventListener('mousedown', () => {
          input.value = (item.textContent || '').trim();
          input.setAttribute('aria-expanded', 'false');
          list.hidden = true;
        });
      });
    });
    await fillControl(
      page,
      { ...field('select', '[name="postalCode"]'), name: 'postalCode', label: 'Postal Code *' },
      '66223',
      { humanPace: true, hints: { cityHint: 'Overland Park, KS', stateHint: 'KS' } }
    );
    expect(await page.locator('[name="postalCode"]').inputValue()).toBe('66223, Overland Park, Johnson, Kansas');
  }, 15000);

  it('tries US state alternate name (KS -> Kansas) and city firstToken fallback (Overland Park, KS -> Overland Park)', async () => {
    await page.setContent(`
      <input name="region2" role="combobox" aria-controls="st-grid" aria-expanded="false">
      <div id="st-grid" role="grid" class="cx-select__list" hidden></div>
      <input name="city" role="combobox" aria-controls="ci-grid" aria-expanded="false">
      <div id="ci-grid" role="grid" class="cx-select__list" hidden></div>
    `);
    await page.evaluate(() => {
      const st = document.querySelector('[name="region2"]') as HTMLInputElement;
      const stBox = document.querySelector('#st-grid') as HTMLElement;
      st.addEventListener('input', () => {
        stBox.hidden = false;
        stBox.innerHTML = st.value === 'Kansas' ? '<div role="gridcell" class="cx-select__list-item">Kansas</div>' : '';
        stBox.querySelector('.cx-select__list-item')?.addEventListener('click', () => {
          st.value = 'Kansas';
          st.setAttribute('aria-expanded', 'false');
          stBox.hidden = true;
        });
      });
      const ci = document.querySelector('[name="city"]') as HTMLInputElement;
      const ciBox = document.querySelector('#ci-grid') as HTMLElement;
      ci.addEventListener('input', () => {
        ciBox.hidden = false;
        ciBox.innerHTML = ci.value === 'Overland Park' ? '<div role="gridcell" class="cx-select__list-item">Overland Park, Johnson, Kansas</div>' : '';
        ciBox.querySelector('.cx-select__list-item')?.addEventListener('click', () => {
          ci.value = 'Overland Park';
          ci.setAttribute('aria-expanded', 'false');
          ciBox.hidden = true;
        });
      });
    });
    await fillControl(page, { ...field('select', '[name="region2"]'), name: 'region2', label: 'State *' }, 'KS', { humanPace: true });
    expect(await page.locator('[name="region2"]').inputValue()).toBe('Kansas');
    await fillControl(page, { ...field('select', '[name="city"]'), name: 'city', label: 'City *' }, 'Overland Park, KS', { humanPace: true, hints: { stateHint: 'KS' } });
    expect(await page.locator('[name="city"]').inputValue()).toBe('Overland Park');
  }, 30000);

  it('disambiguates duplicate/spaced ZIP options via city/state hints and normalized place fallback', async () => {
    const setupZipDom = async (opts: string[]) => {
      await page.setContent(`
        <input name="postalCode" role="combobox">
        <div id="zip-opts" role="listbox"></div>
      `);
      await page.evaluate((list) => {
        const input = document.querySelector('[name="postalCode"]') as HTMLInputElement;
        input.addEventListener('input', () => {
          const box = document.querySelector('#zip-opts')!;
          box.innerHTML = list.map(t => `<div role="option">${t}</div>`).join('');
          box.querySelectorAll('[role="option"]').forEach(el => {
            el.addEventListener('click', () => {
              const text = (el.textContent || '').trim();
              (window as unknown as { pickedZipOption?: string }).pickedZipOption = text;
              input.value = (text.split(',')[0] || '').trim();
            });
          });
        });
      }, opts);
    };

    const zipField = { ...field('select', '[name="postalCode"]'), name: 'postalCode', label: 'ZIP Code *' };

    // 1. With cityHint: prefers exact "McKinney" over "Mc Kinney"
    await setupZipDom(['75070, Mc Kinney, Collin, TX', '75070, McKinney, Collin, TX']);
    await fillControl(page, zipField, '75070', { hints: { cityHint: 'McKinney', stateHint: 'TX' } });
    expect(await page.evaluate(() => (window as unknown as { pickedZipOption?: string }).pickedZipOption)).toBe('75070, McKinney, Collin, TX');

    // 2. Without hints: same normalized place ("Mc Kinney" vs "McKinney") picks first match
    await setupZipDom(['75070, Mc Kinney, Collin, TX', '75070, McKinney, Collin, TX']);
    await fillControl(page, zipField, '75070');
    expect(await page.evaluate(() => (window as unknown as { pickedZipOption?: string }).pickedZipOption)).toBe('75070, Mc Kinney, Collin, TX');

    // 3. Genuinely different cities/states with no hints: still rejects
    await setupZipDom(['00000, Alpha, TX', '00000, Beta, OK']);
    await expect(fillControl(page, zipField, '00000')).rejects.toThrow('fill_combobox_uncommitted');
  });

  it('scopes commitCombo to aria-controls and waits for aria-busy=false even when another listbox is open', async () => {
    await page.setContent(`
      <div id="addr-listbox" role="listbox"><div role="option">5960, Stacy Road</div></div>
      <input name="postalCode" role="combobox" aria-controls="zip-listbox">
      <div id="zip-listbox" role="listbox" aria-busy="true" hidden></div>
    `);
    await page.evaluate(() => {
      const input = document.querySelector('[name="postalCode"]') as HTMLInputElement;
      const box = document.querySelector('#zip-listbox') as HTMLElement;
      let timer: ReturnType<typeof setTimeout> | undefined;
      input.addEventListener('input', () => {
        if (!input.value) return;
        box.hidden = false;
        box.setAttribute('aria-busy', 'true');
        clearTimeout(timer);
        timer = setTimeout(() => {
          box.setAttribute('aria-busy', 'false');
          box.innerHTML = '<div role="option">75070, McKinney, Collin, TX</div>';
          box.querySelector('[role="option"]')?.addEventListener('click', () => {
            input.value = '75070';
            box.hidden = true;
          });
        }, 100);
      });
    });
    const zipField = { ...field('select', '[name="postalCode"]'), name: 'postalCode', label: 'ZIP Code *' };
    await fillControl(page, zipField, '75070', { humanPace: true });
    expect(await page.locator('[name="postalCode"]').inputValue()).toBe('75070');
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

  it('recovers exact text if an Oracle input handler resets caret mid-typing', async () => {
    await page.setContent('<input id="first" type="text">');
    await page.evaluate(() => {
      const el = document.querySelector('#first') as HTMLInputElement;
      el.addEventListener('input', () => {
        if (el.value.length === 4) el.setSelectionRange(0, 0);
      });
    });
    await fillControl(page, field('text', '#first'), 'Deva Sen', { humanPace: true });
    expect(await page.locator('#first').inputValue()).toBe('Deva Sen');
  });

  describe('isControlPrefilledEquivalent', () => {
    it('matches text inputs case-insensitively with trim', async () => {
      await page.setContent('<input id="first" type="text" value="  Jane Doe ">');
      expect(await isControlPrefilledEquivalent(page, field('text', '#first'), 'jane doe')).toBe(true);
      expect(await isControlPrefilledEquivalent(page, field('text', '#first'), 'John Doe')).toBe(false);
    });

    it('matches single combobox short tokens and US state codes', async () => {
      await page.setContent(`
        <input id="city" type="text" role="combobox" value="Oak Creek">
        <input id="state" type="text" role="combobox" value="WI">
      `);
      expect(await isControlPrefilledEquivalent(page, field('select', '#city'), 'Oak Creek, Milwaukee, WI')).toBe(true);
      expect(await isControlPrefilledEquivalent(page, field('select', '#city'), 'Dallas, Dallas, TX')).toBe(false);
      expect(await isControlPrefilledEquivalent(page, field('select', '#state'), 'Wisconsin')).toBe(true);
      expect(await isControlPrefilledEquivalent(page, field('select', '#state'), 'Texas')).toBe(false);
    });

    it('matches multi-select combobox via container text even when input.value is empty', async () => {
      await page.setContent(`
        <div class="input-row input-row--has-picker input-row--filled">
          <label class="input-row__label">Do any of the following apply to you?</label>
          <div class="input-row--multiselect cx-multi-select">
            <span>None of these apply to me</span>
            <input name="multiQ" type="text" role="combobox" class="cx-multi-select-input" value="">
          </div>
        </div>
      `);
      const multiField = { type: 'select', multiple: true, label: 'Do any of the following apply to you?', locatorHints: { selector: '[name="multiQ"]' } };
      expect(await isControlPrefilledEquivalent(page, multiField, ['None of these apply to me'])).toBe(true);
      expect(await isControlPrefilledEquivalent(page, multiField, ['CFA'])).toBe(false);
    });

    it('matches phone with +1 dialing code and formatted digits', async () => {
      await page.setContent(`
        <div class="phone-row">
          <input role="combobox" value="+1">
          <input type="tel" value="(414) 334-7435">
        </div>
      `);
      expect(await isControlPrefilledEquivalent(page, field('phone', '.phone-row'), { country: 'United States', number: '4143347435' })).toBe(true);
      expect(await isControlPrefilledEquivalent(page, field('phone', '.phone-row'), { country: 'United States', number: '4143340000' })).toBe(false);
    });

    it('matches radio pills via aria-checked or selected class', async () => {
      await page.setContent(`
        <ul role="radiogroup" class="cx-select-pills-container">
          <button type="button" role="radio" class="cx-select-pill-section" aria-checked="false">Yes</button>
          <button type="button" role="radio" class="cx-select-pill-section cx-select-pill-section--selected" aria-checked="true">No</button>
        </ul>
      `);
      expect(await isControlPrefilledEquivalent(page, field('radio_pills', '.cx-select-pills-container', ['Yes', 'No']), 'No')).toBe(true);
      expect(await isControlPrefilledEquivalent(page, field('radio_pills', '.cx-select-pills-container', ['Yes', 'No']), 'Yes')).toBe(false);
    });

    it('matches hidden styled checkboxes and checkbox groups', async () => {
      await page.setContent(`
        <div class="input-row"><input id="agree" type="checkbox" class="input-row__hidden-control" style="width:0;height:0;opacity:0" checked><label for="agree">Agree</label></div>
        <div id="races" role="group"><label><input type="checkbox" checked>Asian</label><label><input type="checkbox">White</label></div>
      `);
      expect(await isControlPrefilledEquivalent(page, field('checkbox', '#agree'), true)).toBe(true);
      expect(await isControlPrefilledEquivalent(page, field('checkbox', '#agree'), false)).toBe(false);
      expect(await isControlPrefilledEquivalent(page, field('checkbox_group', '#races', ['Asian', 'White']), ['Asian'])).toBe(true);
      expect(await isControlPrefilledEquivalent(page, field('checkbox_group', '#races', ['Asian', 'White']), ['White'])).toBe(false);
    });

    it('matches prefilled datepicker parts and never skips file inputs', async () => {
      await page.setContent(`
        <div id="dt"><input name="month" value="March"><input name="day" value="15"><input name="year" value="2022"></div>
        <input id="resume" type="file">
      `);
      const dtField = { type: 'datepicker', locatorHints: { selector: '#dt' }, parts: [{ part: 'month' }, { part: 'day' }, { part: 'year' }] };
      expect(await isControlPrefilledEquivalent(page, dtField, { month: '03', day: '15', year: '2022' })).toBe(true);
      expect(await isControlPrefilledEquivalent(page, dtField, { month: '04', day: '15', year: '2022' })).toBe(false);
      expect(await isControlPrefilledEquivalent(page, field('file', '#resume'), { fileRef: 'resume.pdf' })).toBe(false);

      await page.setContent(`
        <div class="file-form-element">
          <span>AWL-30979-resume.pdf</span>
          <button type="button">REMOVE RESUME</button>
        </div>
      `);
      expect(await isControlPrefilledEquivalent(page, { type: 'file', label: 'Upload Resume', locatorHints: { selector: '[name="attachment-upload"]' } }, { fileRef: 'resume.pdf' })).toBe(true);
      expect(await isControlPrefilledEquivalent(page, { type: 'file', label: 'Upload Cover Letter', locatorHints: { selector: '[name="attachment-upload"]' } }, { fileRef: 'cover.pdf' })).toBe(false);
    });
  });
});

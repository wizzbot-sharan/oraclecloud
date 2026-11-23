// Status: DRAFT
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { detectTopology, extractVisibleFields, extractRepeatableSubForms, extractConditionalTrees, scanFullApplication } from '../src/oracle/scan-phase.mjs';

describe('Oracle Form Scanner (scan-phase)', () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
    page = await browser.newPage();
  });

  afterAll(async () => {
    await browser.close();
  });

  it('detects single-page application topology when submit is visible', async () => {
    await page.setContent(`
      <main>
        <div class="apply-flow-section">
          <input name="firstName" value="">
        </div>
        <div class="apply-flow-controls">
          <button type="button">Cancel</button>
          <button type="button">Submit Application</button>
        </div>
      </main>
    `);

    const topology = await detectTopology(page);
    expect(topology).toBe('single-page');
  });

  it('detects multi-page application topology when next button is visible', async () => {
    await page.setContent(`
      <main>
        <div class="apply-flow-section">
          <input name="firstName" value="">
        </div>
        <div class="apply-flow-controls">
          <button type="button">Next</button>
          <button type="button" style="display: none;">Submit</button>
        </div>
      </main>
    `);

    const topology = await detectTopology(page);
    expect(topology).toBe('multi-page');
  });

  it('extracts text, textarea, datepicker, and pill radio fields correctly', async () => {
    await page.setContent(`
      <main>
        <div class="input-row input-row--text">
          <label class="input-row__label input-row__label--required" for="employerName-1">
            <span>Employer Name</span>
            <span class="input-row__label--required-star">*</span>
          </label>
          <input class="input-row__control" id="employerName-1" name="employerName" required>
        </div>

        <div class="input-row input-row--textarea">
          <label class="input-row__label" for="responsibilities-1">Responsibilities</label>
          <textarea class="input-row__control" id="responsibilities-1" name="responsibilities"></textarea>
        </div>

        <div class="datepicker-row input-row" aria-label="Start Date">
          <label class="input-row__label">Start Date</label>
          <div class="datepicker-grid">
            <input name="startDate" id="month-startDate" type="text" role="combobox">
          </div>
        </div>

        <div class="input-row" data-qa="fullTimeCode">
          <label class="input-row__label">Part Time</label>
          <div class="cx-select-pills-container">
            <ul role="radiogroup" aria-label="Part Time">
              <li><button type="button" role="radio" class="cx-select-pill-section"><span class="cx-select-pill-name">No</span></button></li>
              <li><button type="button" role="radio" class="cx-select-pill-section"><span class="cx-select-pill-name">Yes</span></button></li>
            </ul>
          </div>
        </div>
      </main>
    `);

    const fields = await extractVisibleFields(page);
    expect(fields.length).toBeGreaterThanOrEqual(4);

    const employerName = fields.find(f => f.name === 'employerName');
    expect(employerName).toBeDefined();
    expect(employerName?.required).toBe(true);

    const responsibilities = fields.find(f => f.name === 'responsibilities');
    expect(responsibilities).toBeDefined();
    expect(responsibilities?.type).toBe('textarea');

    const startDate = fields.find(f => f.name === 'startDate');
    expect(startDate).toBeDefined();
    expect(startDate?.type).toBe('datepicker');

    const fullTimeCode = fields.find(f => f.name === 'fullTimeCode');
    expect(fullTimeCode).toBeDefined();
    expect(fullTimeCode?.type).toBe('radio_pills');
    expect(fullTimeCode?.options).toEqual(['No', 'Yes']);
  });

  it('keeps both phone parts and visible checkbox choices with their question group', async () => {
    await page.setContent(`
      <div class="input-row-composite__inputs phone-row">
        <div class="input-row"><label>Country code</label><div class="cx-select-container"><input id="country-codes-dropdownphoneNumber" name="phoneNumber" role="combobox"></div></div>
        <div class="input-row"><label>Phone Number</label><input type="tel" aria-label="Phone Number" class="phone-row__input"></div>
      </div>
      <div class="input-row input-row--radiogroup" role="group">
        <div class="input-row__label">Select the races you identify with.</div>
        <div class="input-row__control-item"><label>Asian<input id="race-asian" type="checkbox" style="position:absolute;width:0;height:0"></label></div>
        <div class="input-row__control-item"><label>White<input id="race-white" type="checkbox" style="position:absolute;width:0;height:0"></label></div>
      </div>
      <div class="input-row input-row--checkbox"><label>Use SMS for communication<input id="sms" type="checkbox" aria-label="Use SMS for communication" style="position:absolute;width:0;height:0"></label></div>
    `);
    const fields = await extractVisibleFields(page);
    expect(fields.find(field => field.type === 'phone')?.parts?.map(part => part.label)).toEqual(['Country code', 'Phone Number']);
    expect(fields.find(field => field.type === 'checkbox_group')?.options).toEqual(['Asian', 'White']);
    expect(fields.find(field => field.type === 'checkbox' && field.id === 'sms')?.label).toBe('Use SMS for communication');
  });

  it('records only fields inside an opened repeatable form', async () => {
    await page.setContent(`
      <input name="firstName" aria-label="First Name">
      <button type="button" onclick="document.getElementById('dialog').hidden=false">Add Experience</button>
      <div id="dialog" role="dialog" hidden>
        <div class="profile-item-content"><label for="employer">Employer Name</label><input id="employer" name="employerName"></div>
        <button type="button" class="cancel-btn" onclick="document.getElementById('dialog').hidden=true">Cancel</button>
      </div>
    `);
    const groups = await extractRepeatableSubForms(page);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.subFields.map(field => field.name)).toEqual(['employerName']);
  });

  async function showConditionalForm(selected: 'yes' | 'no' | '') {
    await page.setContent(`
      <main><div class="input-row">
        <div class="input-row__label">Were you referred?</div>
        <ul role="radiogroup" id="referral">
          <li><label><input id="yes" type="radio" name="referral" value="yes" ${selected === 'yes' ? 'checked' : ''}>Yes</label></li>
          <li><label><input id="no" type="radio" name="referral" value="no" ${selected === 'no' ? 'checked' : ''}>No</label></li>
        </ul>
      </div>
      <div id="child" ${selected === 'yes' ? '' : 'hidden'}><label for="details">If so, by whom?</label><input id="details" name="referrerDetails"></div>
      <button type="button">Submit</button></main>
      <script>
        document.querySelectorAll('input[name="referral"]').forEach(input => input.addEventListener('change', () => {
          document.getElementById('child').hidden = !document.getElementById('yes').checked;
        }));
      </script>
    `);
  }

  it('discovers a branch already open at scan start without duplicating its field', async () => {
    await showConditionalForm('yes');
    const map = await scanFullApplication(page);
    expect(map.sections[0]?.conditionalBranches[0]?.revealedFields.map(field => field.name)).toEqual(['referrerDetails']);
    expect(map.sections[0]?.conditionalBranches[0]?.initiallyActive).toBe(true);
    expect(map.sections[0]?.fields.some(field => field.name === 'referrerDetails')).toBe(false);
    expect(await page.locator('#yes').isChecked()).toBe(true);
  });

  it('restores a previously selected No after probing Yes', async () => {
    await showConditionalForm('no');
    const branches = await extractConditionalTrees(page);
    expect(branches[0]?.revealedFields.map(field => field.name)).toEqual(['referrerDetails']);
    expect(branches[0]?.initiallyActive).toBe(false);
    expect(await page.locator('#no').isChecked()).toBe(true);
    expect(await page.locator('#child').isVisible()).toBe(false);
  });

  it('closes a probed branch when the question started unanswered', async () => {
    await showConditionalForm('');
    const branches = await extractConditionalTrees(page);
    expect(branches[0]?.revealedFields.map(field => field.name)).toEqual(['referrerDetails']);
    expect(await page.locator('#child').isVisible()).toBe(false);
    expect(await page.locator('#no').isChecked()).toBe(true);
  });
});

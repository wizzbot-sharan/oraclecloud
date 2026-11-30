// Status: DRAFT
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { detectTopology, extractVisibleFields, extractRepeatableSubForms, extractConditionalTrees, scanCurrentSection, scanFullApplication } from '../src/oracle/scan-phase.mjs';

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

  it('captures a div radio group once and a nameless consent checkbox', async () => {
    await page.setContent(`<main><h2>Disability Information</h2><div class="input-row input-row--radiogroup" role="radiogroup"><label class="input-row__label">Disability status</label><div><input type="radio" name="disability" id="d1" style="width:0;height:0;opacity:0"><label for="d1">Yes</label></div><div><input type="radio" name="disability" id="d2" style="width:0;height:0;opacity:0"><label for="d2">No</label></div><div><input type="radio" name="disability" id="d3" style="width:0;height:0;opacity:0"><label for="d3">Do not want to answer</label></div></div><h2>Consent</h2><div class="input-row"><div class="input-row__control-item"><input type="checkbox" style="width:0;height:0;opacity:0"><label>I agree to receive marketing communications</label></div></div></main>`);
    const fields = await extractVisibleFields(page);
    expect(fields.filter(field => field.label === 'Disability status')).toMatchObject([{ type: 'radio_pills', options: ['Yes', 'No', 'Do not want to answer'] }]);
    expect(fields.filter(field => field.type === 'radio')).toHaveLength(0);
    expect(fields.filter(field => field.label === 'I agree to receive marketing communications')).toMatchObject([{ type: 'checkbox' }]);
  });

  it('captures an inline links group with its initial URL field', async () => {
    await page.setContent(`<main><h2>Supporting Links</h2><input type="url" name="siteLink-1" id="siteLink-1" aria-label="Skills Link 1"><button type="button" class="candidate-links__add-link">Add Another Link</button><button>Submit</button></main>`);
    const section = await scanCurrentSection(page);
    expect(section.repeatableGroups).toMatchObject([{ containerType: 'inline-links', triggerButtonText: 'Add Another Link', subFields: [{ type: 'url' }] }]);
    expect(section.fields.filter(field => field.type === 'url')).toHaveLength(0);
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

  it('rejects a repeater when two form containers are visible', async () => {
    await page.setContent(`<main><div class="profile-item-content"><input name="unrelated" aria-label="Unrelated"></div><button onclick="document.getElementById('dialog').hidden=false">Add Experience</button><div id="dialog" role="dialog" hidden><div class="profile-item-content"><input name="employerName" aria-label="Employer Name"></div><button class="cancel-btn" onclick="this.parentElement.hidden=true">Cancel</button></div></main>`);
    await expect(extractRepeatableSubForms(page)).rejects.toThrow('repeatable_probe_failed');
  });

  it('keeps heading context for same-label fields and repeatable triggers', async () => {
    await page.setContent(`
      <main>
        <h2>Current license</h2>
        <div class="input-row"><label for="license-a">License number</label><input id="license-a" name="licenseA"></div>
        <button type="button" onclick="document.getElementById('form-a').hidden=false">Add License/Certificate</button>
        <div id="form-a" role="dialog" hidden><div class="profile-item-content"><input name="contentItemId" aria-label="License or Certificate"></div><button class="cancel-btn" onclick="this.parentElement.hidden=true">Cancel</button></div>
        <h2>Previous license</h2>
        <div class="input-row"><label for="license-b">License number</label><input id="license-b" name="licenseB"></div>
        <button type="button" onclick="document.getElementById('form-b').hidden=false">Add License/Certificate</button>
        <div id="form-b" role="dialog" hidden><div class="profile-item-content"><input name="contentItemId" aria-label="License or Certificate"></div><button class="cancel-btn" onclick="this.parentElement.hidden=true">Cancel</button></div>
        <button>Submit Application</button>
      </main>
    `);
    const fields = await extractVisibleFields(page);
    expect(fields.find(f => f.name === 'licenseA')?.context?.heading).toBe('Current license');
    expect(fields.find(f => f.name === 'licenseB')?.context?.heading).toBe('Previous license');
    const groups = await extractRepeatableSubForms(page);
    expect(groups.map(g => g.context?.heading)).toEqual(['Current license', 'Previous license']);
  });

  it('assigns version-local keys and section context to scanned fields', async () => {
    await page.setContent(`<main><h2>Application details</h2><div class="input-row"><label for="first">First Name</label><input id="first" name="firstName"></div><button>Submit Application</button></main>`);
    const map = await scanFullApplication(page);
    expect(map.schemaVersion).toBe(2);
    expect(map.sections[0]?.key).toBe('s1');
    expect(map.sections[0]?.fields[0]?.key).toBe('s1:f1');
    expect(map.sections[0]?.fields[0]?.context).toEqual({ sectionTitle: 'Application details', heading: 'Application details' });
  });

  it('keeps same-name inputs under distinct headings', async () => {
    await page.setContent(`<main><h2>First license</h2><div class="input-row"><label for="a">Number</label><input id="a" name="licenseNumber"></div><h2>Second license</h2><div class="input-row"><label for="b">Number</label><input id="b" name="licenseNumber"></div></main>`);
    const fields = await extractVisibleFields(page);
    expect(fields.filter(f => f.name === 'licenseNumber').map(f => f.context?.heading)).toEqual(['First license', 'Second license']);
  });

  async function showConditionalForm(selected: 'yes' | 'no' | '') {
    await page.setContent(`
      <main><h2>Application</h2><div class="input-row">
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
    expect(map.sections[0]?.conditionalBranches[0]?.context?.sectionTitle).toBeTruthy();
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

  it('detects cx-multi-select-input, scrapes non-address combobox options with scrolling, and excludes address fields', async () => {
    await page.setContent(`
      <main>
        <h2>Address</h2>
        <div class="input-row geo-hierarchy-form-element">
          <label class="input-row__label">Country *</label>
          <div class="cx-select-container"><input name="country" id="country-1" role="combobox" class="cx-select-input"></div>
        </div>
        <h2>Application Questions</h2>
        <div class="input-row">
          <label class="input-row__label">Currency *</label>
          <div class="cx-select-container">
            <input name="currency" id="currency-1" role="combobox" aria-controls="currency-1-listbox" class="cx-select-input" onclick="document.getElementById('currency-1-listbox').hidden=false">
          </div>
          <div id="currency-1-listbox" role="listbox" class="cx-select__list" style="max-height:40px;overflow:auto" hidden>
            <div role="option" class="cx-select__list-item">US Dollar</div>
            <div role="option" class="cx-select__list-item">Euro</div>
            <div role="option" class="cx-select__list-item">Pound Sterling</div>
          </div>
        </div>
        <div class="input-row input-row--has-picker">
          <label class="input-row__label">Do any apply?</label>
          <input name="disclosures" id="disc-1" role="combobox" aria-controls="disc-1-listbox" class="cx-multi-select-input" onclick="document.getElementById('disc-1-listbox').hidden=false">
          <ul id="disc-1-listbox" role="listbox" aria-multiselectable="true" class="cx-multi-select__list" hidden>
            <li role="option" class="cx-multi-select__list-item">Government Official</li>
            <li role="option" class="cx-multi-select__list-item">None of these apply to me</li>
          </ul>
        </div>
        <button type="button">Submit</button>
      </main>
    `);
    const section = await scanCurrentSection(page);
    const country = section.fields.find(f => f.name === 'country');
    expect(country?.type).toBe('select');
    expect(country?.options).toBeUndefined();

    const currency = section.fields.find(f => f.name === 'currency');
    expect(currency?.type).toBe('select');
    expect(currency?.options).toEqual(['US Dollar', 'Euro', 'Pound Sterling']);

    const disc = section.fields.find(f => f.name === 'disclosures');
    expect(disc?.type).toBe('select');
    expect(disc?.multiple).toBe(true);
    expect(disc?.options).toEqual(['Government Official', 'None of these apply to me']);
  });

  it('extracts 2-part combobox datepicker parts without duplicating standalone select fields', async () => {
    await page.setContent(`
      <main>
        <div class="datepicker-row input-row" aria-label="Start Date">
          <label class="input-row__label">Start Date</label>
          <div class="input-row-composite__inputs">
            <div class="cx-select-container"><input id="month-startDate-48" name="startDate" role="combobox" class="cx-select-input"></div>
            <div class="cx-select-container"><input id="year-startDate-48" name="startDate" role="combobox" class="cx-select-input"></div>
          </div>
        </div>
        <button type="button">Submit</button>
      </main>
    `);
    const fields = await extractVisibleFields(page);
    expect(fields).toHaveLength(1);
    expect(fields[0]?.type).toBe('datepicker');
    expect(fields[0]?.parts?.map(p => ({ part: p.part, type: p.type }))).toEqual([
      { part: 'month', type: 'select' },
      { part: 'year', type: 'select' },
    ]);
  });
});

// Status: DRAFT
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { dryRunFillCurrentSection } from '../src/oracle/fill-phase.mjs';
import { scanCurrentSection } from '../src/oracle/scan-phase.mjs';

const reviewedField = (key: string, label: string, heading: string, name: string) => ({
  key, name, id: name, label, type: 'text', required: true,
  context: { sectionTitle: 'Application', heading }, locatorHints: { selector: `[name="${name}"]` },
});
const section = (fields: ReturnType<typeof reviewedField>[], repeatableGroups: unknown[] = []) => ({
  key: 's1', stepNumber: 1, sectionTitle: 'Application', fields, repeatableGroups, conditionalBranches: [], hasSubmitButton: true, hasNextButton: false,
});

describe('synthetic dry-run fill', () => {
  let browser: Browser;
  let page: Page;
  beforeAll(async () => { browser = await chromium.launch(); page = await browser.newPage(); });
  afterAll(async () => { await browser.close(); });

  it('fills a uniquely matched text field after its DOM ID and name change', async () => {
    await page.setContent(`<main><h2>Application</h2><div class="input-row"><label for="new-id">First Name</label><input id="new-id" name="newName" type="text" required></div><button onclick="window.submitted=true">Submit Application</button></main>`);
    const result = await dryRunFillCurrentSection(page, section([reviewedField('s1:f1', 'First Name', 'Application', 'oldName')]), [{ questionKey: 's1:f1', value: 'Test' }]);
    expect(result.filledKeys).toEqual(['s1:f1']);
    expect(await page.locator('#new-id').inputValue()).toBe('Test');
    expect(await page.evaluate(() => (window as unknown as {submitted?: boolean}).submitted)).toBeUndefined();
  });

  it('writes nothing when two live fields are indistinguishable', async () => {
    await page.setContent(`<main><h2>Application</h2><div class="input-row"><label for="a">License number</label><input id="a" name="a" type="text" required></div><div class="input-row"><label for="b">License number</label><input id="b" name="b" type="text" required></div><button>Submit Application</button></main>`);
    await expect(dryRunFillCurrentSection(page, section([reviewedField('s1:f1', 'License number', 'Application', 'old')]), [{ questionKey: 's1:f1', value: '123' }])).rejects.toThrow('fill_match_ambiguous');
    expect(await page.locator('#a').inputValue()).toBe('');
    expect(await page.locator('#b').inputValue()).toBe('');
  });

  it('refuses a legacy reviewed section without a scan-local key', async () => {
    await page.setContent(`<main><h2>Application</h2><div class="input-row"><label for="first">First Name</label><input id="first" name="firstName" type="text" required></div><button>Submit Application</button></main>`);
    const legacy = { ...section([reviewedField('s1:f1', 'First Name', 'Application', 'oldName')]), key: undefined };
    await expect(dryRunFillCurrentSection(page, legacy, [{ questionKey: 's1:f1', value: 'Test' }])).rejects.toThrow('fill_legacy_scan');
    expect(await page.locator('#first').inputValue()).toBe('');
  });

  it('fills only the uniquely matched license repeater under its heading', async () => {
    await page.setContent(`<main>
      <h2>Application</h2>
      <h3>Current license</h3><button type="button" onclick="document.getElementById('current-form').hidden=false">Add License/Certificate</button>
      <div id="current-form" role="dialog" hidden><div class="profile-item-content"><div class="input-row"><label for="current-value">License or Certificate</label><input id="current-value" name="currentName" type="text" required></div></div><button class="cancel-btn" onclick="this.parentElement.hidden=true">Cancel</button><button class="save-btn" onclick="document.getElementById('current-result').textContent=document.getElementById('current-value').value;this.parentElement.hidden=true">Add</button></div><output id="current-result"></output>
      <h3>Previous license</h3><button type="button" onclick="document.getElementById('previous-form').hidden=false">Add License/Certificate</button>
      <div id="previous-form" role="dialog" hidden><div class="profile-item-content"><div class="input-row"><label for="previous-value">License or Certificate</label><input id="previous-value" name="previousName" type="text" required></div></div><button class="cancel-btn" onclick="this.parentElement.hidden=true">Cancel</button><button class="save-btn" onclick="document.getElementById('previous-result').textContent=document.getElementById('previous-value').value;this.parentElement.hidden=true">Add</button></div><output id="previous-result"></output>
      <button class="save-btn" type="button">Unrelated save</button>
      <button onclick="window.submitted=true">Submit Application</button>
    </main>`);
    const previousGroup = { key: 's1:r1', entityName: 'License', triggerButtonText: 'Add License/Certificate', containerType: 'profile-item-form', context: { sectionTitle: 'Application', heading: 'Previous license' }, subFields: [{ ...reviewedField('s1:r1:f1', 'License or Certificate', '', 'oldName'), context: { sectionTitle: 'Application', heading: '', parentKey: 's1:r1' } }] };
    // The reviewed scan contains both controls. Only the second receives an answer.
    const currentGroup = { ...previousGroup, key: 's1:r2', context: { sectionTitle: 'Application', heading: 'Current license' }, subFields: [{ ...previousGroup.subFields[0], key: 's1:r2:f1', context: { sectionTitle: 'Application', heading: '', parentKey: 's1:r2' } }] };
    const result = await dryRunFillCurrentSection(page, section([], [previousGroup, currentGroup]), [{ questionKey: 's1:r1:f1', entryKey: 'prior-1', value: 'Synthetic credential' }]);
    expect(result.filledKeys).toEqual(['s1:r1:f1']);
    expect(await page.locator('#current-result').textContent()).toBe('');
    expect(await page.locator('#previous-result').textContent()).toBe('Synthetic credential');
    expect(await page.evaluate(() => (window as unknown as {submitted?: boolean}).submitted)).toBeUndefined();
  });

  it('does not fill indistinguishable license repeaters', async () => {
    await page.setContent(`<main><h2>Application</h2><h3>Licenses</h3>
      <button onclick="document.getElementById('form-1').hidden=false">Add License/Certificate</button>
      <div id="form-1" role="dialog" hidden><div class="profile-item-content"><input name="firstLicense" aria-label="License or Certificate" type="text" required></div><button class="cancel-btn" onclick="this.parentElement.hidden=true">Cancel</button><button class="save-btn">Add</button></div>
      <button onclick="document.getElementById('form-2').hidden=false">Add License/Certificate</button>
      <div id="form-2" role="dialog" hidden><div class="profile-item-content"><input name="secondLicense" aria-label="License or Certificate" type="text" required></div><button class="cancel-btn" onclick="this.parentElement.hidden=true">Cancel</button><button class="save-btn">Add</button></div>
      <button>Submit Application</button></main>`);
    const makeGroup = (key: string) => ({ key, entityName: 'License', triggerButtonText: 'Add License/Certificate', containerType: 'profile-item-form', context: { sectionTitle: 'Application', heading: 'Licenses' }, subFields: [{ ...reviewedField(`${key}:f1`, 'License or Certificate', '', 'oldName'), context: { sectionTitle: 'Application', heading: '', parentKey: key } }] });
    await expect(dryRunFillCurrentSection(page, section([], [makeGroup('s1:r1'), makeGroup('s1:r2')]), [{ questionKey: 's1:r1:f1', entryKey: 'one', value: 'Synthetic credential' }])).rejects.toThrow('fill_match_ambiguous');
    expect(await page.locator('[name="firstLicense"]').inputValue()).toBe('');
    expect(await page.locator('[name="secondLicense"]').inputValue()).toBe('');
  });

  it('preflights a changed repeater before writing a base answer', async () => {
    await page.setContent(`<main><h2>Application</h2><div class="input-row"><label for="first">First Name</label><input id="first" name="firstName" type="text" required></div>
      <h3>Licenses</h3><button onclick="document.getElementById('license-form').hidden=false">Add License/Certificate</button>
      <div id="license-form" role="dialog" hidden><div class="profile-item-content"><div class="input-row"><label for="cert">License or Certificate</label><input id="cert" name="cert" type="text" required></div></div><button class="cancel-btn" onclick="this.parentElement.hidden=true;document.getElementById('cert').outerHTML='<select id=cert name=cert required></select>'">Cancel</button><button class="save-btn">Add</button></div>
      <button>Submit Application</button></main>`);
    const licenseGroup = { key: 's1:r1', entityName: 'License', triggerButtonText: 'Add License/Certificate', containerType: 'profile-item-form', context: { sectionTitle: 'Application', heading: 'Licenses' }, subFields: [{ ...reviewedField('s1:r1:f1', 'License or Certificate', '', 'oldCert'), context: { sectionTitle: 'Application', heading: '', parentKey: 's1:r1' } }] };
    await expect(dryRunFillCurrentSection(page, section([reviewedField('s1:f1', 'First Name', 'Application', 'oldFirst')], [licenseGroup]), [{ questionKey: 's1:f1', value: 'Test' }, { questionKey: 's1:r1:f1', entryKey: 'one', value: 'Synthetic credential' }])).rejects.toThrow('fill_repeater_changed');
    expect(await page.locator('#first').inputValue()).toBe('');
  });

  it('reveals and fills an answered conditional child without probing other choices', async () => {
    await page.setContent(`<main><h2>Application</h2><div data-qa="ref"><div class="input-row"><div class="input-row__label">Referred?</div><div class="cx-select-pills-container"><label><input type="radio" name="ref" value="Yes">Yes</label><label><input type="radio" name="ref" value="No">No</label></div></div></div>
      <div id="child" class="input-row" hidden><label for="details">Referral details</label><input id="details" name="details" type="text"></div><button>Submit Application</button></main>`);
    await page.evaluate(() => document.querySelector('[name="ref"][value="Yes"]')?.addEventListener('change', () => { (document.querySelector('#child') as HTMLElement).hidden = false; }));
    const parent = { key: 's1:f1', name: 'ref', id: 'ref', label: 'Referred?', type: 'radio_pills', options: ['Yes', 'No'], required: false, context: { sectionTitle: 'Application', heading: 'Application' }, locatorHints: { selector: '[data-qa="ref"]' } };
    const child = { key: 's1:c1:f1', label: 'Referral details', type: 'text', required: false, context: { sectionTitle: 'Application', heading: 'Application', parentKey: 's1:c1' }, locatorHints: { selector: '[name="details"]' } };
    const reviewed = { ...section([parent]), conditionalBranches: [{ key: 's1:c1', revealedFields: [child], context: { sectionTitle: 'Application', heading: 'Application' } }] };
    const result = await dryRunFillCurrentSection(page, reviewed, [{ questionKey: 's1:f1', value: 'Yes' }, { questionKey: 's1:c1:f1', value: 'Synthetic referral' }]);
    expect(result.filledKeys).toEqual(['s1:f1', 's1:c1:f1']);
    expect(await page.locator('#details').inputValue()).toBe('Synthetic referral');
  });

  it('fills an inline timeline repeater without requiring a dialog ancestor', async () => {
    await page.setContent(`<main><h2>Application</h2><h3>Work and Education History</h3>
      <button type="button" onclick="setTimeout(()=>document.getElementById('timeline').hidden=false,100)">Add Experience</button>
      <div id="timeline" class="standard-apply-flow-timeline-form" hidden>
        <label for="employer">Employer Name</label><input id="employer" name="employer">
        <button class="cancel-btn" onclick="this.parentElement.hidden=true">Cancel</button>
        <button class="save-btn" data-qa="addTimelineItemDialogButton" onclick="document.getElementById('saved-employer').textContent=document.getElementById('employer').value;this.parentElement.hidden=true">Add Experience</button>
      </div><output id="saved-employer"></output><button>Submit Application</button></main>`);
    const group = { key: 's1:r1', containerType: 'timeline-form', triggerButtonText: 'Add Experience', context: { sectionTitle: 'Application', heading: 'Work and Education History' }, subFields: [{ key: 's1:r1:f1', name: 'oldEmployer', id: 'oldEmployer', label: 'Employer Name', type: 'input', required: false, context: { sectionTitle: 'Application', heading: '', parentKey: 's1:r1' }, locatorHints: { selector: '[name="oldEmployer"]' } }] };
    const result = await dryRunFillCurrentSection(page, section([], [group]), [{ questionKey: 's1:r1:f1', entryKey: 'one', value: 'Synthetic company' }]);
    expect(result.filledKeys).toEqual(['s1:r1:f1']);
    expect(await page.locator('#saved-employer').textContent()).toBe('Synthetic company');
  });

  it('fills multiple inline links in entry order and never submits', async () => {
    await page.setContent(`<main><h2>Application</h2><h3>Supporting Links</h3><input type="url" name="siteLink-1" aria-label="Skills Link 1"><button class="candidate-links__add-link" type="button">Add Another Link</button><button onclick="window.submitted=true">Submit</button></main>`);
    await page.evaluate(() => document.querySelector('.candidate-links__add-link')?.addEventListener('click', () => {
      const count = document.querySelectorAll('input[name^="siteLink-"]').length + 1;
      const input = document.createElement('input'); input.type = 'url'; input.name = `siteLink-${count}`; input.setAttribute('aria-label', `Skills Link ${count}`);
      document.querySelector('.candidate-links__add-link')?.before(input);
    }));
    const group = { key: 's1:r1', containerType: 'inline-links', triggerButtonText: 'Add Another Link', context: { sectionTitle: 'Application', heading: 'Supporting Links' }, subFields: [{ key: 's1:r1:f1', label: 'Link URL', type: 'url', required: false, context: { sectionTitle: 'Application', heading: 'Supporting Links', parentKey: 's1:r1' } }] };
    const result = await dryRunFillCurrentSection(page, section([], [group]), [{ questionKey: 's1:r1:f1', entryKey: 'a', value: 'https://example.test/one' }, { questionKey: 's1:r1:f1', entryKey: 'b', value: 'https://example.test/two' }]);
    expect(result.filledKeys).toEqual(['s1:r1:f1', 's1:r1:f1']);
    expect(await page.locator('[name="siteLink-1"]').inputValue()).toBe('https://example.test/one');
    expect(await page.locator('[name="siteLink-2"]').inputValue()).toBe('https://example.test/two');
    expect(await page.evaluate(() => (window as unknown as {submitted?:boolean}).submitted)).toBeUndefined();
  });

  it('matches and fills a disability radio group and nameless consent checkbox', async () => {
    await page.setContent(`<main><h2>Application</h2><div class="input-row input-row--radiogroup" role="radiogroup"><label class="input-row__label">Disability status</label><div><input id="d-yes" name="disability" type="radio" style="width:0;height:0;opacity:0"><label for="d-yes">Yes, I have a disability</label></div><div><input id="d-no" name="disability" type="radio" style="width:0;height:0;opacity:0"><label for="d-no">No</label></div><div><input id="d-decline" name="disability" type="radio" style="width:0;height:0;opacity:0"><label for="d-decline">I do not want to answer</label></div></div><div class="input-row"><div class="input-row__control-item"><input type="checkbox" style="width:0;height:0;opacity:0"><label>Marketing consent</label></div></div><button>Submit</button></main>`);
    await page.evaluate(() => document.querySelector('.input-row__control-item')?.addEventListener('click', event => {
      if (event.target !== event.currentTarget) return;
      const input = (event.currentTarget as HTMLElement).querySelector('input') as HTMLInputElement;
      input.checked = !input.checked;
    }));
    const reviewed = await scanCurrentSection(page);
    const radio = reviewed.fields.find(field => field.label === 'Disability status');
    const consent = reviewed.fields.find(field => field.label === 'Marketing consent');
    expect(radio && consent).toBeTruthy();
    const result = await dryRunFillCurrentSection(page, reviewed, [{ questionKey: radio!.key!, value: 'I do not want to answer' }, { questionKey: consent!.key!, value: true }]);
    expect(result.filledKeys).toEqual([radio!.key, consent!.key]);
    expect(await page.locator('#d-decline').isChecked()).toBe(true);
    expect(await page.locator('input[type="checkbox"]').isChecked()).toBe(true);
  });

  it('stops inline link filling when Add creates ambiguous URL inputs', async () => {
    await page.setContent('<main><h2>Application</h2><h3>Supporting Links</h3><input type="url" name="siteLink-1"><button class="candidate-links__add-link">Add Another Link</button><button>Submit</button></main>');
    await page.evaluate(() => document.querySelector('.candidate-links__add-link')?.addEventListener('click', () => {
      for (let i = 0; i < 2; i++) { const input = document.createElement('input'); input.type = 'url'; input.name = 'siteLink-2'; document.querySelector('.candidate-links__add-link')?.before(input); }
    }));
    const group = { key: 's1:r1', containerType: 'inline-links', triggerButtonText: 'Add Another Link', context: { sectionTitle: 'Application', heading: 'Supporting Links' }, subFields: [{ key: 's1:r1:f1', label: 'Link URL', type: 'url', required: false, context: { sectionTitle: 'Application', heading: 'Supporting Links', parentKey: 's1:r1' } }] };
    await expect(dryRunFillCurrentSection(page, section([], [group]), [{ questionKey: 's1:r1:f1', entryKey: 'a', value: 'https://example.test/one' }, { questionKey: 's1:r1:f1', entryKey: 'b', value: 'https://example.test/two' }])).rejects.toThrow('fill_link_input_ambiguous');
    expect(await page.locator('[name="siteLink-1"]').inputValue()).toBe('https://example.test/one');
    expect(await page.locator('[name="siteLink-2"]').count()).toBe(2);
  });

  it('fills ZIP Code before City/State and skips downstream address fields autofilled by cascade', async () => {
    await page.setContent(`
      <main>
        <h2>Application</h2>
        <h3>Address</h3>
        <div class="input-row"><label class="input-row__label input-row__label--required">City *</label><div class="cx-select-container"><input name="city" role="combobox" aria-expanded="false"></div></div>
        <div class="input-row"><label class="input-row__label input-row__label--required">State *</label><div class="cx-select-container"><input name="region2" role="combobox" aria-expanded="false"></div></div>
        <div class="input-row"><label class="input-row__label input-row__label--required">ZIP Code *</label><div class="cx-select-container"><input name="postalCode" role="combobox" aria-expanded="false"></div></div>
        <div id="zip-opts"></div>
      </main>
    `);
    await page.evaluate(() => {
      document.querySelector('[name="postalCode"]')?.addEventListener('input', () => {
        document.querySelector('#zip-opts')!.innerHTML = '<div role="option">53154, Oak Creek, Milwaukee, WI</div>';
        document.querySelector('#zip-opts [role="option"]')?.addEventListener('click', () => {
          (document.querySelector('[name="postalCode"]') as HTMLInputElement).value = '53154';
          (document.querySelector('[name="city"]') as HTMLInputElement).value = 'Oak Creek';
          (document.querySelector('[name="region2"]') as HTMLInputElement).value = 'WI';
        });
      });
    });
    const addrSection = section([
      { key: 's1:f1', id: 'city', name: 'city', label: 'City *', type: 'select', required: true, context: { sectionTitle: 'Application', heading: 'Address' }, locatorHints: { selector: 'input[name="city"]' } },
      { key: 's1:f2', id: 'region2', name: 'region2', label: 'State *', type: 'select', required: true, context: { sectionTitle: 'Application', heading: 'Address' }, locatorHints: { selector: 'input[name="region2"]' } },
      { key: 's1:f3', id: 'postalCode', name: 'postalCode', label: 'ZIP Code *', type: 'select', required: true, context: { sectionTitle: 'Application', heading: 'Address' }, locatorHints: { selector: 'input[name="postalCode"]' } }
    ]);
    const res = await dryRunFillCurrentSection(page, addrSection, [
      { questionKey: 's1:f1', value: 'Oak Creek, Milwaukee, WI' },
      { questionKey: 's1:f2', value: 'WI' },
      { questionKey: 's1:f3', value: '53154, Oak Creek, Milwaukee, WI' }
    ], { cascadeWaitMs: 10 });
    expect(res.filledKeys).toEqual(['s1:f3', 's1:f1', 's1:f2']);
    expect(await page.locator('[name="postalCode"]').inputValue()).toBe('53154');
    expect(await page.locator('[name="city"]').inputValue()).toBe('Oak Creek');
    expect(await page.locator('[name="region2"]').inputValue()).toBe('WI');
  });

  it('fills a zero-size checkbox inside an opened timeline-form repeater', async () => {
    await page.setContent(`
      <main>
        <h2>Application</h2>
        <h3>Experience</h3>
        <button id="add-exp" type="button">Add Experience</button>
        <div id="mount"></div>
      </main>
    `);
    await page.evaluate(() => {
      document.querySelector('#add-exp')?.addEventListener('click', () => {
        document.querySelector('#mount')!.innerHTML = `
          <div class="standard-apply-flow-timeline-form">
            <div class="input-row">
              <label class="input-row__label">Employer Name</label>
              <input name="employerName" type="text">
            </div>
            <div class="input-row__control-item">
              <input id="cur-job" name="af-checkbox-currentJobFlag-57" type="checkbox" style="width:0;height:0;opacity:0">
              <label for="cur-job">Current Job</label>
            </div>
            <button type="button" class="save-btn">Save</button>
            <button type="button" class="cancel-btn">Cancel</button>
          </div>
        `;
        document.querySelector('.cancel-btn')?.addEventListener('click', () => {
          document.querySelector('#mount')!.innerHTML = '';
        });
        document.querySelector('.save-btn')?.addEventListener('click', () => {
          (window as unknown as { savedExp?: boolean }).savedExp = (document.querySelector('#cur-job') as HTMLInputElement).checked;
          document.querySelector('#mount')!.innerHTML = '';
        });
      });
    });

    const expSection = {
      key: 's1',
      sectionTitle: 'Application',
      fields: [],
      conditionalBranches: [],
      repeatableGroups: [
        {
          key: 's1:r1',
          triggerButtonText: 'Add Experience',
          containerType: 'timeline-form',
          context: { sectionTitle: 'Application', heading: 'Experience' },
          subFields: [
            { key: 's1:r1:f1', label: 'Employer Name', type: 'text', required: false, context: { sectionTitle: 'Application', heading: '', parentKey: 's1:r1' }, locatorHints: { selector: '[name="employerName"]' } },
            { key: 's1:r1:f2', label: 'Current Job', type: 'checkbox', required: false, context: { sectionTitle: 'Application', heading: '', parentKey: 's1:r1' }, locatorHints: { selector: '[name="af-checkbox-currentJobFlag-57"]' } }
          ]
        }
      ]
    };

    const res = await dryRunFillCurrentSection(page, expSection, [
      { questionKey: 's1:r1:f1', entryKey: 'exp-1', value: 'Acme Corp' },
      { questionKey: 's1:r1:f2', entryKey: 'exp-1', value: true }
    ]);
    expect(res.filledKeys).toEqual(['s1:r1:f1', 's1:r1:f2']);
    expect(await page.evaluate(() => (window as unknown as { savedExp?: boolean }).savedExp)).toBe(true);
  });

  it('probes each repeatable group once and writes non-datepicker fields before datepickers', async () => {
    await page.setContent(`
      <main>
        <h2>Application</h2>
        <h3>Experience</h3>
        <button id="add-exp" type="button">Add Experience</button>
        <div id="mount"></div>
      </main>
    `);
    await page.evaluate(() => {
      const w = window as unknown as { triggerClicks?: number; writeOrder?: string[] };
      w.triggerClicks = 0;
      w.writeOrder = [];
      document.querySelector('#add-exp')?.addEventListener('click', () => {
        w.triggerClicks = (w.triggerClicks || 0) + 1;
        document.querySelector('#mount')!.innerHTML = `
          <div class="standard-apply-flow-timeline-form">
            <div class="datepicker-row">
              <div class="input-row__label">Start Date</div>
              <input id="month-startDate" name="startDate" type="text">
              <input id="year-startDate" name="startDate" type="text">
            </div>
            <div class="input-row">
              <div class="input-row__label">Employer Name</div>
              <input name="employerName" type="text">
            </div>
            <button type="button" class="save-btn">Save</button>
            <button type="button" class="cancel-btn">Cancel</button>
          </div>
        `;
        document.querySelector('[name="employerName"]')?.addEventListener('input', () => { w.writeOrder?.push('employer'); });
        document.querySelector('#month-startDate')?.addEventListener('input', () => { w.writeOrder?.push('date'); });
        document.querySelector('.cancel-btn')?.addEventListener('click', () => { document.querySelector('#mount')!.innerHTML = ''; });
        document.querySelector('.save-btn')?.addEventListener('click', () => { document.querySelector('#mount')!.innerHTML = ''; });
      });
    });

    const expSection = {
      key: 's1',
      sectionTitle: 'Application',
      fields: [],
      conditionalBranches: [],
      repeatableGroups: [
        {
          key: 's1:r1',
          triggerButtonText: 'Add Experience',
          containerType: 'timeline-form',
          context: { sectionTitle: 'Application', heading: 'Experience' },
          subFields: [
            { key: 's1:r1:f1', label: 'Start Date', type: 'datepicker', parts: [{ part: 'month' }, { part: 'year' }], context: { sectionTitle: 'Application', heading: '', parentKey: 's1:r1' }, locatorHints: { selector: '.datepicker-row:has([name="startDate"])' } },
            { key: 's1:r1:f2', label: 'Employer Name', type: 'text', context: { sectionTitle: 'Application', heading: '', parentKey: 's1:r1' }, locatorHints: { selector: '[name="employerName"]' } }
          ]
        }
      ]
    };

    await dryRunFillCurrentSection(page, expSection, [
      { questionKey: 's1:r1:f1', entryKey: 'exp-1', value: { month: '01', year: '2026' } },
      { questionKey: 's1:r1:f2', entryKey: 'exp-1', value: 'Acme' },
      { questionKey: 's1:r1:f1', entryKey: 'exp-2', value: { month: '05', year: '2024' } },
      { questionKey: 's1:r1:f2', entryKey: 'exp-2', value: 'Beta' }
    ]);

    const stats = await page.evaluate(() => ({
      triggerClicks: (window as unknown as { triggerClicks?: number }).triggerClicks,
      writeOrder: (window as unknown as { writeOrder?: string[] }).writeOrder
    }));
    // 2 preflight passes per unique group + 2 entry writes = 4 (instead of 2x2+2 = 6)
    expect(stats.triggerClicks).toBe(4);
    expect(stats.writeOrder).toEqual(['employer', 'date', 'employer', 'date']);
  });

  it('fills an inline profile-item-form repeater without requiring a dialog ancestor', async () => {
    await page.setContent(`
      <main>
        <h2>Application</h2>
        <h3>Education</h3>
        <button id="add-edu" type="button">Add Education</button>
        <div id="edu-mount"></div>
      </main>
    `);
    await page.evaluate(() => {
      document.querySelector('#add-edu')?.addEventListener('click', () => {
        document.querySelector('#edu-mount')!.innerHTML = `
          <div class="profile-item-content">
            <div class="input-row">
              <div class="input-row__label">Major</div>
              <input name="major" type="text">
            </div>
            <button type="button" class="save-btn">Save</button>
            <button type="button" class="cancel-btn">Cancel</button>
          </div>
        `;
        document.querySelector('.cancel-btn')?.addEventListener('click', () => { document.querySelector('#edu-mount')!.innerHTML = ''; });
        document.querySelector('.save-btn')?.addEventListener('click', () => {
          (window as unknown as { savedMajor?: string }).savedMajor = (document.querySelector('[name="major"]') as HTMLInputElement).value;
          document.querySelector('#edu-mount')!.innerHTML = '';
        });
      });
    });

    const eduSection = {
      key: 's1',
      sectionTitle: 'Application',
      fields: [],
      conditionalBranches: [],
      repeatableGroups: [
        {
          key: 's1:r1',
          triggerButtonText: 'Add Education',
          containerType: 'profile-item-form',
          context: { sectionTitle: 'Application', heading: 'Education' },
          subFields: [
            { key: 's1:r1:f1', label: 'Major', type: 'text', context: { sectionTitle: 'Application', heading: '', parentKey: 's1:r1' }, locatorHints: { selector: '[name="major"]' } }
          ]
        }
      ]
    };

    const res = await dryRunFillCurrentSection(page, eduSection, [
      { questionKey: 's1:r1:f1', entryKey: 'edu-1', value: 'Computer Science' }
    ]);
    expect(res.filledKeys).toEqual(['s1:r1:f1']);
    expect(await page.evaluate(() => (window as unknown as { savedMajor?: string }).savedMajor)).toBe('Computer Science');
  });

  it('skips pre-selected Country when it already matches the target value', async () => {
    await page.setContent(`
      <main>
        <h2>Application</h2>
        <h3>Address</h3>
        <div class="input-row"><label class="input-row__label input-row__label--required">Country *</label><div class="cx-select-container"><input name="country" role="combobox" value="United States" readonly></div></div>
        <button>Submit</button>
      </main>
    `);
    const countrySection = section([
      { key: 's1:f1', id: 'country', name: 'country', label: 'Country *', type: 'select', required: true, context: { sectionTitle: 'Application', heading: 'Address' }, locatorHints: { selector: 'input[name="country"]' } }
    ]);
    const res = await dryRunFillCurrentSection(page, countrySection, [{ questionKey: 's1:f1', value: 'United States' }]);
    expect(res.filledKeys).toEqual(['s1:f1']);
    expect(await page.locator('[name="country"]').inputValue()).toBe('United States');
  });
});

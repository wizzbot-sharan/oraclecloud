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
    let capturedOpen = false;
    await expect(dryRunFillCurrentSection(page, section([reviewedField('s1:f1', 'First Name', 'Application', 'oldFirst')], [licenseGroup]), [{ questionKey: 's1:f1', value: 'Test' }, { questionKey: 's1:r1:f1', entryKey: 'one', value: 'Synthetic credential' }], { captureFailure: async () => { capturedOpen = await page.locator('#license-form').isVisible(); return '00000000-0000-4000-8000-000000000000.png'; } })).rejects.toThrow('fill_repeater_changed');
    expect(capturedOpen).toBe(true);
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
      <div class="beautiful-timeline-item" hidden>Hidden prior tile</div>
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

  it('fills State before City and skips downstream address fields autofilled by cascade', async () => {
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
      document.querySelector('[name="region2"]')?.addEventListener('input', () => {
        document.querySelector('#zip-opts')!.innerHTML = '<div role="option">WI</div>';
        document.querySelector('#zip-opts [role="option"]')?.addEventListener('click', () => {
          (document.querySelector('[name="region2"]') as HTMLInputElement).value = 'WI';
          document.querySelector('#zip-opts')!.innerHTML = '';
        });
      });
      document.querySelector('[name="city"]')?.addEventListener('input', () => {
        document.querySelector('#zip-opts')!.innerHTML = '<div role="option">Oak Creek, Milwaukee, WI</div>';
        document.querySelector('#zip-opts [role="option"]')?.addEventListener('click', () => {
          (document.querySelector('[name="city"]') as HTMLInputElement).value = 'Oak Creek';
          (document.querySelector('[name="postalCode"]') as HTMLInputElement).value = '53154';
          document.querySelector('#zip-opts')!.innerHTML = '';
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
    expect(res.filledKeys).toEqual(['s1:f2', 's1:f1', 's1:f3']);
    expect(res.prefilledKeys).toContain('s1:f3');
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

  it('skips equivalent prefilled base fields and overwrites mismatched ones while reporting prefilledKeys', async () => {
    await page.setContent(`
      <main>
        <h2>Application</h2>
        <div class="input-row input-row--text input-row--filled"><label class="input-row__label" for="first">First Name</label><input id="first" name="firstName" type="text" value="Jane" required></div>
        <div class="input-row input-row--has-picker input-row--filled"><label class="input-row__label input-row__label--required">City</label><div class="cx-select-container"><input id="city" name="city" role="combobox" value="Oak Creek" required></div></div>
        <div class="input-row input-row--has-picker input-row--filled"><div class="input-row__label">Referred?</div><ul role="radiogroup" class="cx-select-pills-container"><button type="button" role="radio" class="cx-select-pill-section cx-select-pill-section--selected" aria-checked="true">No</button><button type="button" role="radio" class="cx-select-pill-section" aria-checked="false">Yes</button></ul></div>
        <div class="input-row input-row--text input-row--filled"><label class="input-row__label" for="last">Last Name</label><input id="last" name="lastName" type="text" value="OldLast" required></div>
        <button>Submit</button>
      </main>
    `);
    await page.evaluate(() => {
      document.querySelector('#city')?.addEventListener('input', () => {
        (window as unknown as { cityTouched?: boolean }).cityTouched = true;
      });
    });
    const prefillSection = section([
      reviewedField('s1:f1', 'First Name', 'Application', 'firstName'),
      { ...reviewedField('s1:f2', 'City', 'Application', 'city'), type: 'select' },
      { key: 's1:f3', label: 'Referred?', type: 'radio_pills', options: ['No', 'Yes'], required: false, context: { sectionTitle: 'Application', heading: 'Application' }, locatorHints: { selector: '.cx-select-pills-container' } } as unknown as ReturnType<typeof reviewedField>,
      reviewedField('s1:f4', 'Last Name', 'Application', 'lastName'),
    ]);
    const res = await dryRunFillCurrentSection(page, prefillSection, [
      { questionKey: 's1:f1', value: 'jane' },
      { questionKey: 's1:f2', value: 'Oak Creek, Milwaukee, WI' },
      { questionKey: 's1:f3', value: 'No' },
      { questionKey: 's1:f4', value: 'NewLast' },
    ]);
    expect(res.prefilledKeys).toEqual(['s1:f1', 's1:f2', 's1:f3']);
    expect(res.filledKeys).toEqual(['s1:f1', 's1:f2', 's1:f3', 's1:f4']);
    expect(await page.evaluate(() => (window as unknown as { cityTouched?: boolean }).cityTouched)).toBeUndefined();
    expect(await page.locator('#last').inputValue()).toBe('NewLast');
  });

  it('skips every Experience entry when any tile already exists', async () => {
    await page.setContent(`
      <main>
        <h2>Application</h2>
        <section role="region">
          <h3>Work and Education History</h3>
          <button type="button" id="timeline-add-experience-button" onclick="window.expClicks=(window.expClicks||0)+1;document.getElementById('exp-form').hidden=false">Add Experience</button>
          <div class="beautiful-timeline-item" role="group" data-profile-item-tile="true">Software Developer Tartan Supply Company From January 2026 to No date provided</div>
          <div class="beautiful-timeline-item" role="group" data-profile-item-tile="true" data-profile-item-invalid="true">Unnamed Job Title From No date provided to No date provided</div>
          <div id="exp-form" class="standard-apply-flow-timeline-form" hidden>
            <div class="input-row"><label>Job Title</label><input name="jobTitle" type="text" required></div>
            <div class="input-row"><label>Employer</label><input name="employer" type="text" required></div>
            <button class="cancel-btn" type="button" onclick="document.getElementById('exp-form').hidden=true">Cancel</button>
            <button class="save-btn" type="button" onclick="window.savedTitle=document.querySelector('[name=jobTitle]').value;document.getElementById('exp-form').hidden=true">Save</button>
          </div>
        </section>
        <button>Submit</button>
      </main>
    `);
    const expGroup = {
      key: 's1:r1', entityName: 'Experience', triggerButtonText: 'Add Experience', containerType: 'timeline-form',
      context: { sectionTitle: 'Application', heading: 'Work and Education History' },
      subFields: [
        { key: 's1:r1:f1', label: 'Job Title', type: 'text', required: true, context: { sectionTitle: 'Application', heading: '', parentKey: 's1:r1' }, locatorHints: { selector: '[name="jobTitle"]' } },
        { key: 's1:r1:f2', label: 'Employer', type: 'text', required: true, context: { sectionTitle: 'Application', heading: '', parentKey: 's1:r1' }, locatorHints: { selector: '[name="employer"]' } },
      ],
    };
    const res = await dryRunFillCurrentSection(page, section([], [expGroup]), [
      { questionKey: 's1:r1:f1', entryKey: 'exp-1', value: 'Software Developer' },
      { questionKey: 's1:r1:f2', entryKey: 'exp-1', value: 'Tartan Supply Company' },
      { questionKey: 's1:r1:f1', entryKey: 'exp-2', value: 'Intern' },
      { questionKey: 's1:r1:f2', entryKey: 'exp-2', value: 'Beta Inc' },
    ]);
    expect(res.prefilledKeys).toEqual([]);
    expect(res.filledKeys).toEqual([]);
    expect(res.skippedKeys).toEqual(['s1:r1:f1', 's1:r1:f2', 's1:r1:f1', 's1:r1:f2']);
    expect(await page.evaluate(() => (window as unknown as { expClicks?: number }).expClicks)).toBeUndefined();
    expect(await page.evaluate(() => (window as unknown as { savedTitle?: string }).savedTitle)).toBeUndefined();
  });

  it('does not open profile-item forms when Experience and Education both have tiles', async () => {
    await page.setContent(`<main><h2>Application</h2>
      <div class="apply-flow-block"><h3>Experience</h3><div class="profile-item-summary">Existing job A</div><div class="profile-item-summary">Existing job B</div><div class="profile-item-summary">Existing job C</div><button onclick="window.expClicks=(window.expClicks||0)+1">Add Experience</button></div>
      <div class="apply-flow-block"><h3>Education</h3><div class="profile-item-summary">Existing school</div><button onclick="window.eduClicks=(window.eduClicks||0)+1">Add Education</button></div>
      <button>Submit</button></main>`);
    const group = (key: string, entityName: string, label: string) => ({ key, entityName, triggerButtonText: `Add ${entityName}`, containerType: 'profile-item-form', context: { sectionTitle: 'Application', heading: entityName }, subFields: [{ key: `${key}:f1`, label, type: 'text', required: true, context: { sectionTitle: 'Application', heading: '', parentKey: key } }] });
    const res = await dryRunFillCurrentSection(page, section([], [group('s1:r1', 'Experience', 'Employer Name'), group('s1:r2', 'Education', 'Degree')]), [
      { questionKey: 's1:r1:f1', entryKey: 'exp-1', value: 'Different job A' },
      { questionKey: 's1:r1:f1', entryKey: 'exp-2', value: 'Different job B' },
      { questionKey: 's1:r1:f1', entryKey: 'exp-3', value: 'Different job C' },
      { questionKey: 's1:r2:f1', entryKey: 'edu-1', value: 'Different school' },
    ]);
    expect(res.filledKeys).toEqual([]);
    expect(res.prefilledKeys).toEqual([]);
    expect(res.skippedKeys).toEqual(['s1:r1:f1', 's1:r1:f1', 's1:r1:f1', 's1:r2:f1']);
    expect(await page.evaluate(() => ({ exp: (window as unknown as { expClicks?: number }).expClicks || 0, edu: (window as unknown as { eduClicks?: number }).eduClicks || 0 }))).toEqual({ exp: 0, edu: 0 });
  });

  it('skips Education with a textless visible tile but fills Experience in the same block', async () => {
    await page.setContent(`<main><h2>Application</h2><div class="apply-flow-block">
      <h3>Work and Education History</h3>
      <button type="button" onclick="document.getElementById('exp-form').hidden=false">Add Experience</button>
      <div id="exp-form" class="standard-apply-flow-timeline-form" hidden><div class="input-row"><label for="employer">Employer Name</label><input id="employer" name="employer" type="text" required></div><button class="cancel-btn" onclick="this.parentElement.hidden=true">Cancel</button><button class="save-btn" onclick="window.expSaved=true;this.parentElement.hidden=true">Save</button></div>
      <div class="beautiful-timeline-item beautiful-timeline-item--educations__1" data-profile-item-tile="true" style="height:20px"></div>
      <button type="button" onclick="window.eduClicks=(window.eduClicks||0)+1">Add Education</button>
    </div><button>Submit</button></main>`);
    const expGroup = { key: 's1:r1', entityName: 'Experience', triggerButtonText: 'Add Experience', containerType: 'timeline-form', context: { sectionTitle: 'Application', heading: 'Work and Education History' }, subFields: [{ key: 's1:r1:f1', label: 'Employer Name', type: 'text', required: true, context: { sectionTitle: 'Application', heading: '', parentKey: 's1:r1' }, locatorHints: { selector: '[name="employer"]' } }] };
    const eduGroup = { key: 's1:r2', entityName: 'Education', triggerButtonText: 'Add Education', containerType: 'timeline-form', context: { sectionTitle: 'Application', heading: 'Work and Education History' }, subFields: [{ key: 's1:r2:f1', label: 'Degree', type: 'text', required: true, context: { sectionTitle: 'Application', heading: '', parentKey: 's1:r2' }, locatorHints: { selector: '[name="degree"]' } }] };
    const res = await dryRunFillCurrentSection(page, section([], [expGroup, eduGroup]), [
      { questionKey: 's1:r1:f1', entryKey: 'exp-1', value: 'Synthetic company' },
      { questionKey: 's1:r2:f1', entryKey: 'edu-1', value: 'Synthetic degree' },
    ]);
    expect(res.filledKeys).toEqual(['s1:r1:f1']);
    expect(res.prefilledKeys).toEqual([]);
    expect(res.skippedKeys).toEqual(['s1:r2:f1']);
    expect(await page.evaluate(() => (window as unknown as { expSaved?: boolean }).expSaved)).toBe(true);
    expect(await page.evaluate(() => (window as unknown as { eduClicks?: number }).eduClicks)).toBeUndefined();
  });

  it('skips Experience but fills Education when only Experience has a tile in a shared block', async () => {
    await page.setContent(`<main><h2>Application</h2><div class="apply-flow-block"><h3>Work and Education History</h3>
      <div class="beautiful-timeline-item beautiful-timeline-item--experiences__1" data-profile-item-tile="true">Existing job</div>
      <button type="button" onclick="window.expClicks=(window.expClicks||0)+1">Add Experience</button>
      <button type="button" onclick="document.getElementById('edu-form').hidden=false">Add Education</button>
      <div id="edu-form" class="standard-apply-flow-timeline-form" hidden><div class="input-row"><label for="degree">Degree</label><input id="degree" name="degree" type="text" required></div><button class="cancel-btn" onclick="this.parentElement.hidden=true">Cancel</button><button class="save-btn" onclick="window.eduSaved=true;this.parentElement.hidden=true">Save</button></div>
    </div><button>Submit</button></main>`);
    const expGroup = { key: 's1:r1', entityName: 'Experience', triggerButtonText: 'Add Experience', containerType: 'timeline-form', context: { sectionTitle: 'Application', heading: 'Work and Education History' }, subFields: [{ key: 's1:r1:f1', label: 'Employer Name', type: 'text', required: true, context: { sectionTitle: 'Application', heading: '', parentKey: 's1:r1' }, locatorHints: { selector: '[name="employer"]' } }] };
    const eduGroup = { key: 's1:r2', entityName: 'Education', triggerButtonText: 'Add Education', containerType: 'timeline-form', context: { sectionTitle: 'Application', heading: 'Work and Education History' }, subFields: [{ key: 's1:r2:f1', label: 'Degree', type: 'text', required: true, context: { sectionTitle: 'Application', heading: '', parentKey: 's1:r2' }, locatorHints: { selector: '[name="degree"]' } }] };
    const res = await dryRunFillCurrentSection(page, section([], [expGroup, eduGroup]), [
      { questionKey: 's1:r1:f1', entryKey: 'exp-1', value: 'Synthetic company' },
      { questionKey: 's1:r2:f1', entryKey: 'edu-1', value: 'Synthetic degree' },
    ]);
    expect(res.filledKeys).toEqual(['s1:r2:f1']);
    expect(res.skippedKeys).toEqual(['s1:r1:f1']);
    expect(await page.evaluate(() => (window as unknown as { expClicks?: number }).expClicks)).toBeUndefined();
    expect(await page.evaluate(() => (window as unknown as { eduSaved?: boolean }).eduSaved)).toBe(true);
  });

  it('skips preflight and Add click completely when all non-timeline profile-item cards are prefilled', async () => {
    await page.setContent(`
      <main>
        <h2>Application</h2>
        <div class="apply-flow-block">
          <h3>Licenses</h3>
          <div class="profile-item-summary">AWS Solutions Architect</div>
          <button type="button" onclick="window.licClicks=(window.licClicks||0)+1">Add License/Certificate</button>
        </div>
        <button>Submit</button>
      </main>
    `);
    const licGroup = {
      key: 's1:r1', entityName: 'License', triggerButtonText: 'Add License/Certificate', containerType: 'profile-item-form',
      context: { sectionTitle: 'Application', heading: 'Licenses' },
      subFields: [{ key: 's1:r1:f1', label: 'License or Certificate', type: 'text', required: true, context: { sectionTitle: 'Application', heading: '', parentKey: 's1:r1' }, locatorHints: { selector: '[name="cert"]' } }],
    };
    const res = await dryRunFillCurrentSection(page, section([], [licGroup]), [
      { questionKey: 's1:r1:f1', entryKey: 'lic-1', value: 'AWS Solutions Architect' },
    ]);
    expect(res.prefilledKeys).toEqual(['s1:r1:f1']);
    expect(res.filledKeys).toEqual(['s1:r1:f1']);
    expect(await page.evaluate(() => (window as unknown as { licClicks?: number }).licClicks)).toBeUndefined();
  });

  it('scopes repeatable card deduplication by heading so another group is not suppressed', async () => {
    await page.setContent(`
      <main>
        <h2>Application</h2>
        <div class="apply-flow-block">
          <h3>Previous license</h3>
          <div class="profile-item-summary">Cert A</div>
          <button type="button" onclick="window.prevClicks=(window.prevClicks||0)+1">Add License/Certificate</button>
        </div>
        <div class="apply-flow-block">
          <h3>Current license</h3>
          <button type="button" onclick="document.getElementById('cur-form').hidden=false">Add License/Certificate</button>
          <div id="cur-form" role="dialog" hidden><div class="profile-item-content"><div class="input-row"><label>License or Certificate</label><input name="cert" type="text" required></div></div><button class="cancel-btn" type="button" onclick="document.getElementById('cur-form').hidden=true">Cancel</button><button class="save-btn" type="button" onclick="window.savedCur=document.querySelector('#cur-form [name=cert]').value;document.getElementById('cur-form').hidden=true">Save</button></div>
        </div>
        <button>Submit</button>
      </main>
    `);
    const makeGroup = (key: string, heading: string) => ({
      key, entityName: 'License', triggerButtonText: 'Add License/Certificate', containerType: 'profile-item-form',
      context: { sectionTitle: 'Application', heading },
      subFields: [{ key: `${key}:f1`, label: 'License or Certificate', type: 'text', required: true, context: { sectionTitle: 'Application', heading: '', parentKey: key }, locatorHints: { selector: '[name="cert"]' } }],
    });
    const res = await dryRunFillCurrentSection(page, section([], [makeGroup('s1:r1', 'Previous license'), makeGroup('s1:r2', 'Current license')]), [
      { questionKey: 's1:r1:f1', entryKey: 'p-1', value: 'Cert A' },
      { questionKey: 's1:r2:f1', entryKey: 'c-1', value: 'Cert A' },
    ]);
    expect(res.prefilledKeys).toEqual(['s1:r1:f1']);
    expect(res.filledKeys).toEqual(['s1:r1:f1', 's1:r2:f1']);
    expect(await page.evaluate(() => (window as unknown as { prevClicks?: number }).prevClicks)).toBeUndefined();
    expect(await page.evaluate(() => (window as unknown as { savedCur?: string }).savedCur)).toBe('Cert A');
  });

  it('deduplicates prefilled inline-links and only adds missing URLs', async () => {
    await page.setContent(`
      <main>
        <h2>Application</h2>
        <h3>Links</h3>
        <input type="url" name="siteLink-1" value="https://linkedin.com/in/test">
        <button type="button" class="candidate-links__add-link" onclick="window.linkAdds=(window.linkAdds||0)+1;const i=document.createElement('input');i.type='url';i.name='siteLink-2';this.before(i)">Add Link</button>
        <button>Submit</button>
      </main>
    `);
    const linkGroup = {
      key: 's1:r1', containerType: 'inline-links', triggerButtonText: 'Add Link', context: { sectionTitle: 'Application', heading: 'Links' },
      subFields: [{ key: 's1:r1:f1', type: 'url', label: 'Link URL', context: { sectionTitle: 'Application', heading: 'Links', parentKey: 's1:r1' } }],
    };
    const res = await dryRunFillCurrentSection(page, section([], [linkGroup]), [
      { questionKey: 's1:r1:f1', entryKey: 'l-1', value: 'https://linkedin.com/in/test' },
      { questionKey: 's1:r1:f1', entryKey: 'l-2', value: 'https://github.com/test' },
    ]);
    expect(res.prefilledKeys).toEqual(['s1:r1:f1']);
    expect(res.filledKeys).toEqual(['s1:r1:f1', 's1:r1:f1']);
    expect(await page.evaluate(() => (window as unknown as { linkAdds?: number }).linkAdds)).toBe(1);
    expect(await page.locator('[name="siteLink-2"]').inputValue()).toBe('https://github.com/test');
  });

  it('passes City and State hints when filling ZIP Code with duplicate spaced/unspaced options', async () => {
    await page.setContent(`
      <main>
        <h2>Application</h2>
        <div class="input-row"><label class="input-row__label input-row__label--required">ZIP Code *</label><div class="cx-select-container"><input name="postalCode" role="combobox" required></div></div>
        <div class="input-row"><label class="input-row__label input-row__label--required">City *</label><div class="cx-select-container"><input name="city" role="combobox" required></div></div>
        <div class="input-row"><label class="input-row__label input-row__label--required">State *</label><div class="cx-select-container"><input name="region2" role="combobox" required></div></div>
        <div id="zip-opts" role="listbox"></div>
        <button>Submit</button>
      </main>
    `);
    await page.evaluate(() => {
      const zip = document.querySelector('[name="postalCode"]') as HTMLInputElement;
      const city = document.querySelector('[name="city"]') as HTMLInputElement;
      const state = document.querySelector('[name="region2"]') as HTMLInputElement;
      const box = document.querySelector('#zip-opts')!;
      state.addEventListener('input', () => {
        box.innerHTML = '<div role="option">TX</div>';
        box.querySelector('[role="option"]')?.addEventListener('click', () => { state.value = 'TX'; box.innerHTML = ''; });
      });
      city.addEventListener('input', () => {
        box.innerHTML = '<div role="option">McKinney, Collin, TX</div>';
        box.querySelector('[role="option"]')?.addEventListener('click', () => { city.value = 'McKinney'; box.innerHTML = ''; });
      });
      zip.addEventListener('input', () => {
        box.innerHTML = '<div role="option">75070, Mc Kinney, Collin, TX</div><div role="option">75070, McKinney, Collin, TX</div>';
        box.querySelectorAll('[role="option"]').forEach(opt => {
          opt.addEventListener('click', () => {
            const text = (opt.textContent || '').trim();
            (window as unknown as { pickedZip?: string }).pickedZip = text;
            zip.value = '75070';
            city.value = 'McKinney';
            state.value = 'TX';
            box.innerHTML = '';
          });
        });
      });
    });
    const addrSection = section([
      { key: 's1:f1', id: 'postalCode', name: 'postalCode', label: 'ZIP Code *', type: 'select', required: true, context: { sectionTitle: 'Application', heading: 'Application' }, locatorHints: { selector: '[name="postalCode"]' } },
      { key: 's1:f2', id: 'city', name: 'city', label: 'City *', type: 'select', required: true, context: { sectionTitle: 'Application', heading: 'Application' }, locatorHints: { selector: '[name="city"]' } },
      { key: 's1:f3', id: 'region2', name: 'region2', label: 'State *', type: 'select', required: true, context: { sectionTitle: 'Application', heading: 'Application' }, locatorHints: { selector: '[name="region2"]' } },
    ]);
    const res = await dryRunFillCurrentSection(page, addrSection, [
      { questionKey: 's1:f1', value: '75070' },
      { questionKey: 's1:f2', value: 'McKinney, TX' },
      { questionKey: 's1:f3', value: 'TX' },
    ], { cascadeWaitMs: 10 });
    expect(res.filledKeys).toEqual(['s1:f3', 's1:f2', 's1:f1']);
    expect(await page.evaluate(() => (window as unknown as { pickedZip?: string }).pickedZip)).toBe('75070, McKinney, Collin, TX');
  });

  it('skips already-uploaded Resume showing REMOVE RESUME without fill_match_missing', async () => {
    await page.setContent(`
      <main>
        <h2>Application</h2>
        <div class="file-form-element">
          <span>AWL-30979-resume.pdf</span>
          <button type="button">REMOVE RESUME</button>
        </div>
        <div class="input-row"><label class="input-row__label" for="first">First Name</label><input id="first" name="firstName" type="text" required></div>
        <button>Submit</button>
      </main>
    `);
    const fileSection = section([
      { key: 's1:f1', id: 'attachment-upload-4', name: 'attachment-upload', label: 'Upload Resume', type: 'file', required: false, context: { sectionTitle: 'Application', heading: 'Application' }, locatorHints: { selector: '[name="attachment-upload"]' } },
      reviewedField('s1:f2', 'First Name', 'Application', 'firstName'),
    ]);
    const res = await dryRunFillCurrentSection(page, fileSection, [
      { questionKey: 's1:f1', value: { fileRef: 'resume.pdf' } },
      { questionKey: 's1:f2', value: 'Deva Sen' },
    ]);
    expect(res.prefilledKeys).toEqual(['s1:f1']);
    expect(res.filledKeys).toEqual(['s1:f1', 's1:f2']);
    expect(await page.locator('#first').inputValue()).toBe('Deva Sen');
  });

  it('closes a leftover open repeater form before preflighting and filling another repeater', async () => {
    await page.setContent(`
      <main>
        <h2>Application</h2>
        <div class="apply-flow-block">
          <h3>Work Experience</h3>
          <button type="button" onclick="document.getElementById('exp-form').hidden=false">Add Experience</button>
          <div id="exp-form" class="profile-item-content" hidden>
            <div class="input-row"><label>Job Title</label><input name="jobTitle" type="text" required></div>
            <button class="cancel-btn" type="button" onclick="document.getElementById('exp-form').hidden=true">Cancel</button>
            <button class="save-btn" type="button" onclick="window.savedExp=document.querySelector('#exp-form [name=jobTitle]').value;document.getElementById('exp-form').hidden=true">Save</button>
          </div>
        </div>
        <div class="apply-flow-block">
          <h3>Education</h3>
          <div id="edu-form" class="profile-item-content">
            <div class="input-row"><label>Degree</label><input name="degree" type="text"></div>
            <button type="button" onclick="document.getElementById('edu-form').hidden=true">Cancel</button>
          </div>
        </div>
        <button>Submit</button>
      </main>
    `);
    const expGroup = {
      key: 's1:r1', entityName: 'Experience', triggerButtonText: 'Add Experience', containerType: 'profile-item-form',
      context: { sectionTitle: 'Application', heading: 'Work Experience' },
      subFields: [{ key: 's1:r1:f1', label: 'Job Title', type: 'text', required: true, context: { sectionTitle: 'Application', heading: '', parentKey: 's1:r1' }, locatorHints: { selector: '[name="jobTitle"]' } }],
    };
    const res = await dryRunFillCurrentSection(page, section([], [expGroup]), [
      { questionKey: 's1:r1:f1', entryKey: 'exp-1', value: 'Software Engineer' },
    ]);
    expect(res.filledKeys).toEqual(['s1:r1:f1']);
    expect(await page.evaluate(() => (window as unknown as { savedExp?: string }).savedExp)).toBe('Software Engineer');
  });

  it('removes marked invalid placeholder tiles without touching valid repeatable cards', async () => {
    await page.setContent(`
      <main>
        <h2>Application</h2>
        <div class="apply-flow-block">
          <h3>Experience</h3>
          <div id="valid-unnamed-tile" class="profile-item-summary">Unnamed Job Title <span>Synthetic employer</span><button type="button" aria-label="Remove" onclick="this.parentElement.remove()">×</button></div>
          <button type="button">Add Experience</button>
        </div>
        <div class="apply-flow-block">
          <h3>Education</h3>
          <div id="bad-tile" class="profile-item-summary" data-profile-item-invalid="true">Unnamed Major Fields to fix: 1 <button type="button" aria-label="Remove" onclick="this.parentElement.remove()">×</button></div>
          <div id="good-tile" class="profile-item-summary">Master's Degree <button type="button" aria-label="Remove" onclick="this.parentElement.remove()">×</button></div>
          <button type="button">Add Education</button>
        </div>
        <button>Submit</button>
      </main>
    `);
    const eduGroup = {
      key: 's1:r1', entityName: 'Education', triggerButtonText: 'Add Education', containerType: 'profile-item-form',
      context: { sectionTitle: 'Application', heading: 'Education' },
      subFields: [{ key: 's1:r1:f1', label: 'Degree', type: 'text', required: true, context: { sectionTitle: 'Application', heading: '', parentKey: 's1:r1' }, locatorHints: { selector: '[name="degree"]' } }],
    };
    const res = await dryRunFillCurrentSection(page, section([], [eduGroup]), [
      { questionKey: 's1:r1:f1', entryKey: 'edu-1', value: "Master's Degree" },
    ]);
    expect(res.prefilledKeys).toEqual([]);
    expect(res.skippedKeys).toEqual(['s1:r1:f1']);
    expect(await page.locator('#bad-tile').count()).toBe(0);
    expect(await page.locator('#good-tile').count()).toBe(1);
    expect(await page.locator('#valid-unnamed-tile').count()).toBe(1);
  });

  it('fills State before City, skips autofilled County, and fills Postal Code last', async () => {
    await page.setContent(`
      <main>
        <h2>Application</h2>
        <div class="input-row"><label class="input-row__label input-row__label--required">Country *</label><div class="cx-select-container"><input name="country" role="combobox" value="United States" required></div></div>
        <div class="input-row"><label class="input-row__label input-row__label--required">Postal Code *</label><div class="cx-select-container"><input name="postalCode" role="combobox" aria-controls="zip-list" required></div></div>
        <div id="zip-list" role="grid" class="cx-select__list" hidden></div>
        <div class="input-row"><label class="input-row__label input-row__label--required">County *</label><div class="cx-select-container"><input name="region1" role="combobox" required></div></div>
        <div class="input-row"><label class="input-row__label input-row__label--required">City *</label><div class="cx-select-container"><input name="city" role="combobox" aria-controls="city-list" required></div></div>
        <div id="city-list" role="grid" class="cx-select__list" hidden></div>
        <div class="input-row"><label class="input-row__label input-row__label--required">State *</label><div class="cx-select-container"><input name="region2" role="combobox" aria-controls="state-list" required></div></div>
        <div id="state-list" role="grid" class="cx-select__list" hidden></div>
        <button>Submit</button>
      </main>
    `);
    await page.evaluate(() => {
      const state = document.querySelector('[name="region2"]') as HTMLInputElement;
      const city = document.querySelector('[name="city"]') as HTMLInputElement;
      const county = document.querySelector('[name="region1"]') as HTMLInputElement;
      const zip = document.querySelector('[name="postalCode"]') as HTMLInputElement;
      state.addEventListener('input', () => {
        const box = document.querySelector('#state-list') as HTMLElement;
        box.hidden = false;
        box.innerHTML = state.value === 'Kansas' ? '<div role="gridcell" class="cx-select__list-item">Kansas</div>' : '';
        box.querySelector('.cx-select__list-item')?.addEventListener('click', () => {
          state.value = 'Kansas';
          box.hidden = true;
          (window as unknown as { order: string[] }).order = [...((window as unknown as { order: string[] }).order || []), 'state'];
        });
      });
      city.addEventListener('input', () => {
        const box = document.querySelector('#city-list') as HTMLElement;
        box.hidden = false;
        box.innerHTML = city.value === 'Overland Park' ? '<div role="gridcell" class="cx-select__list-item">Overland Park, Johnson, Kansas</div>' : '';
        box.querySelector('.cx-select__list-item')?.addEventListener('click', () => {
          city.value = 'Overland Park';
          county.value = 'Johnson';
          box.hidden = true;
          (window as unknown as { order: string[] }).order = [...((window as unknown as { order: string[] }).order || []), 'city'];
        });
      });
      zip.addEventListener('input', () => {
        const box = document.querySelector('#zip-list') as HTMLElement;
        box.hidden = false;
        box.innerHTML = '<div role="gridcell" class="cx-select__list-item">66223, Overland Park, Johnson, Kansas</div>';
        box.querySelector('.cx-select__list-item')?.addEventListener('click', () => {
          zip.value = '66223';
          box.hidden = true;
          (window as unknown as { order: string[] }).order = [...((window as unknown as { order: string[] }).order || []), 'zip'];
        });
      });
    });
    const addrSection = section([
      { key: 's1:c', id: 'country', name: 'country', label: 'Country *', type: 'select', required: true, context: { sectionTitle: 'Application', heading: 'Application' }, locatorHints: { selector: '[name="country"]' } },
      { key: 's1:z', id: 'postalCode', name: 'postalCode', label: 'Postal Code *', type: 'select', required: true, context: { sectionTitle: 'Application', heading: 'Application' }, locatorHints: { selector: '[name="postalCode"]' } },
      { key: 's1:co', id: 'region1', name: 'region1', label: 'County *', type: 'select', required: true, context: { sectionTitle: 'Application', heading: 'Application' }, locatorHints: { selector: '[name="region1"]' } },
      { key: 's1:ci', id: 'city', name: 'city', label: 'City *', type: 'select', required: true, context: { sectionTitle: 'Application', heading: 'Application' }, locatorHints: { selector: '[name="city"]' } },
      { key: 's1:st', id: 'region2', name: 'region2', label: 'State *', type: 'select', required: true, context: { sectionTitle: 'Application', heading: 'Application' }, locatorHints: { selector: '[name="region2"]' } }
    ]);
    const res = await dryRunFillCurrentSection(page, addrSection, [
      { questionKey: 's1:c', value: 'United States' },
      { questionKey: 's1:z', value: '66223' },
      { questionKey: 's1:co', value: 'Johnson, KS' },
      { questionKey: 's1:ci', value: 'Overland Park, KS' },
      { questionKey: 's1:st', value: 'KS' }
    ], { cascadeWaitMs: 50 });
    expect(res.prefilledKeys).toContain('s1:co');
    expect(await page.evaluate(() => (window as unknown as { order: string[] }).order)).toEqual(['state', 'city', 'zip']);
  }, 15000);

  it('skips existing Experience and Education groups while preserving Skill matching', async () => {
    await page.setContent(`
      <main>
        <h2>Application</h2>
        <div class="apply-flow-block">
          <h3>Experience</h3>
          <div class="beautiful-timeline-item beautiful-timeline-item--experiences__2" data-profile-item-tile="true">
            <div class="beautiful-timeline-item__content"><div class="beautiful-timeline-item__info">
              <span class="beautiful-timeline-item__title">Unnamed Job Title</span>
              <span class="beautiful-timeline-item__subtitle">Acme Corp</span>
            </div></div>
          </div>
          <button type="button" onclick="window.expAddClicks=(window.expAddClicks||0)+1">Add Experience</button>
        </div>
        <div class="apply-flow-block">
          <h3>Education</h3>
          <div class="beautiful-timeline-item beautiful-timeline-item--educations__4" data-profile-item-tile="true">
            <div class="beautiful-timeline-item__content"><div class="beautiful-timeline-item__info">
              <span class="beautiful-timeline-item__title">Bachelor’s degree</span>
              <span class="beautiful-timeline-item__subtitle">Other School Name</span>
            </div></div>
          </div>
          <button type="button" onclick="window.eduAddClicks=(window.eduAddClicks||0)+1">Add Education</button>
        </div>
        <div class="apply-flow-block">
          <h3>Skills</h3>
          <article class="apply-flow-profile-item-tile">
            <div class="apply-flow-profile-item-tile__summary" data-profile-item-tile="true" aria-label="TypeScript ">
              <div class="apply-flow-profile-item-tile__summary-content">
                <div class="apply-flow-profile-item-tile__summary-title"><span>TypeScript</span></div>
              </div>
            </div>
          </article>
          <button type="button" onclick="window.skillAddClicks=(window.skillAddClicks||0)+1">Add Skill</button>
        </div>
        <button>Submit</button>
      </main>
    `);
    const expGroup = {
      key: 's1:r0', entityName: 'Experience', triggerButtonText: 'Add Experience', containerType: 'timeline-form',
      context: { sectionTitle: 'Application', heading: 'Experience' },
      subFields: [
        { key: 's1:r0:f1', label: 'Job Title', type: 'text', required: false, context: { sectionTitle: 'Application', heading: '', parentKey: 's1:r0' } },
        { key: 's1:r0:f2', label: 'Employer Name', type: 'text', required: true, context: { sectionTitle: 'Application', heading: '', parentKey: 's1:r0' } },
      ],
    };
    const eduGroup = {
      key: 's1:r1', entityName: 'Education', triggerButtonText: 'Add Education', containerType: 'timeline-form',
      context: { sectionTitle: 'Application', heading: 'Education' },
      subFields: [
        { key: 's1:r1:f1', label: 'School', type: 'text', required: false, context: { sectionTitle: 'Application', heading: '', parentKey: 's1:r1' } },
        { key: 's1:r1:f2', label: 'Degree', type: 'select', required: true, context: { sectionTitle: 'Application', heading: '', parentKey: 's1:r1' } },
        { key: 's1:r1:f3', label: 'Major', type: 'text', required: false, context: { sectionTitle: 'Application', heading: '', parentKey: 's1:r1' } },
      ],
    };
    const skillGroup = {
      key: 's1:r2', entityName: 'Skill', triggerButtonText: 'Add Skill', containerType: 'profile-item-form',
      context: { sectionTitle: 'Application', heading: 'Skills' },
      subFields: [
        { key: 's1:r2:f1', label: 'Skill Name', type: 'text', required: true, context: { sectionTitle: 'Application', heading: '', parentKey: 's1:r2' } },
      ],
    };
    const res = await dryRunFillCurrentSection(page, section([], [expGroup, eduGroup, skillGroup]), [
      { questionKey: 's1:r0:f1', entryKey: 'exp-1', value: 'Software Engineer' },
      { questionKey: 's1:r0:f2', entryKey: 'exp-1', value: 'Acme Corp' },
      { questionKey: 's1:r1:f1', entryKey: 'edu-1', value: 'State Tech University' },
      { questionKey: 's1:r1:f2', entryKey: 'edu-1', value: 'Bachelor of Technology' },
      { questionKey: 's1:r1:f3', entryKey: 'edu-1', value: 'Computer Science' },
      { questionKey: 's1:r2:f1', entryKey: 'skill-1', value: 'TypeScript' },
    ]);
    expect(res.prefilledKeys).toEqual(['s1:r2:f1']);
    expect(res.filledKeys).toEqual(['s1:r2:f1']);
    expect(res.skippedKeys).toEqual(['s1:r0:f1', 's1:r0:f2', 's1:r1:f1', 's1:r1:f2', 's1:r1:f3']);
    expect(await page.evaluate(() => ({
      exp: (window as unknown as { expAddClicks?: number }).expAddClicks || 0,
      edu: (window as unknown as { eduAddClicks?: number }).eduAddClicks || 0,
      skill: (window as unknown as { skillAddClicks?: number }).skillAddClicks || 0,
    }))).toEqual({ exp: 0, edu: 0, skill: 0 });
  });

  it('locates generic repeatables like Add Reference and scopes container lookup to the triggered block when another block has an open form', async () => {
    await page.setContent(`
      <main>
        <h2>Application</h2>
        <div class="apply-flow-block">
          <h3>Education</h3>
          <div class="profile-item-content">
            <div class="input-row"><div class="input-row__label">Legacy Open</div><input name="legacyOpen" type="text"></div>
          </div>
        </div>
        <div class="apply-flow-block">
          <h3>References</h3>
          <button id="add-ref" type="button">Add Reference</button>
          <div id="ref-mount"></div>
        </div>
        <button type="button">Submit</button>
      </main>
    `);
    await page.evaluate(() => {
      document.querySelector('#add-ref')?.addEventListener('click', () => {
        document.querySelector('#ref-mount')!.innerHTML = `
          <div class="profile-item-content">
            <div class="input-row"><div class="input-row__label">Reference Name</div><input name="refName" type="text" required></div>
            <button type="button" class="save-btn">Save</button>
            <button type="button" class="cancel-btn">Cancel</button>
          </div>
        `;
        document.querySelector('#ref-mount .cancel-btn')?.addEventListener('click', () => { document.querySelector('#ref-mount')!.innerHTML = ''; });
        document.querySelector('#ref-mount .save-btn')?.addEventListener('click', () => {
          (window as unknown as { savedRef?: string }).savedRef = (document.querySelector('[name="refName"]') as HTMLInputElement).value;
          document.querySelector('#ref-mount')!.innerHTML = '';
        });
      });
    });

    const refGroup = {
      key: 's1:r1',
      entityName: 'Reference',
      triggerButtonText: 'Add Reference',
      containerType: 'profile-item-form',
      context: { sectionTitle: 'Application', heading: 'References' },
      subFields: [
        { key: 's1:r1:f1', label: 'Reference Name', type: 'text', required: true, context: { sectionTitle: 'Application', heading: '', parentKey: 's1:r1' }, locatorHints: { selector: '[name="refName"]' } },
      ],
    };

    const res = await dryRunFillCurrentSection(page, section([], [refGroup]), [
      { questionKey: 's1:r1:f1', entryKey: 'ref-1', value: 'Jordan Lee' },
    ]);
    expect(res.filledKeys).toEqual(['s1:r1:f1']);
    expect(await page.evaluate(() => (window as unknown as { savedRef?: string }).savedRef)).toBe('Jordan Lee');
  }, 15000);
});

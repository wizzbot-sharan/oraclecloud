// Status: DRAFT
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createViewerServer, isAllowedHost, isSameOrigin, loadScanMaps, parseAllowedOrigins } from '../scripts/serve-viewer.mjs';
import { createTestAnswerStore } from '../src/oracle/test-answer-store.mjs';

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

describe('local scan viewer', () => {
  it('returns an empty list before any scans exist', async () => {
    const root = await mkdtemp(join(tmpdir(), 'oracle-viewer-'));
    directories.push(root);
    expect(await loadScanMaps(root)).toEqual([]);
  });

  it('lists saved form maps and skips malformed files', async () => {
    const root = await mkdtemp(join(tmpdir(), 'oracle-viewer-'));
    directories.push(root);
    const scans = join(root, '.diagnostics', 'scans');
    await mkdir(scans, { recursive: true });
    await writeFile(join(scans, 'howmet-form-map.json'), JSON.stringify({
      url: 'https://example.oraclecloud.com/job/118941/apply/section/1',
      pageTitle: 'Senior Financial Analyst', topology: 'single-page', scannedAt: '2026-11-22T12:47:29Z',
      sections: [{ stepNumber: 1, sectionTitle: 'Job application form', fields: [{ name: 'firstName', label: 'First Name', type: 'input', required: true }], conditionalBranches: [], repeatableGroups: [] }],
    }));
    await writeFile(join(scans, 'newer-form-map.json'), JSON.stringify({
      pageTitle: 'New posting', topology: 'single-page', scannedAt: '2026-11-23T00:00:00Z',
      sections: [{ stepNumber: 1, sectionTitle: 'Form', fields: [], conditionalBranches: [], repeatableGroups: [] }],
    }));
    await writeFile(join(scans, 'broken-form-map.json'), '{');
    const maps = await loadScanMaps(root);
    expect(maps).toHaveLength(2);
    expect(maps.map(map => map.scanFile)).toEqual(['newer-form-map.json', 'howmet-form-map.json']);
    expect(maps[1]).toMatchObject({ sections: [{ fields: [{ label: 'First Name' }] }] });
  });

  it('shows saved heading context for duplicate repeaters', async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(2000);
      page.on('pageerror', error => { throw error; });
      const html = await readFile(join(process.cwd(), 'tools/form-viewer/index.html'), 'utf8');
      await page.route('http://viewer.test/**', route => route.fulfill(route.request().url().endsWith('/api/scans')
        ? { contentType: 'application/json', body: JSON.stringify([{ pageTitle: 'Synthetic posting', topology: 'single-page', totalFields: 0, sections: [{ sectionTitle: 'Form', fields: [], conditionalBranches: [], repeatableGroups: [
          { key: 's1:r1', triggerButtonText: 'Add License/Certificate', context: { sectionTitle: 'Form', heading: 'Current license' }, subFields: [] },
          { key: 's1:r2', triggerButtonText: 'Add License/Certificate', context: { sectionTitle: 'Form', heading: 'Previous license' }, subFields: [] },
        ] }] }]) }
        : { contentType: 'text/html', body: html }));
      await page.goto('http://viewer.test/');
      expect(await page.locator('[data-repeatable]').allTextContents()).toEqual([
        expect.stringContaining('Current license'),
        expect.stringContaining('Previous license'),
      ]);
    } finally {
      await browser.close();
    }
  });

  it('edits captured fields across sections and saves a partial answer set', async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(2000);
      const html = await readFile(join(process.cwd(), 'tools/form-viewer/index.html'), 'utf8');
      const saved: {answers?: {questionKey:string,value:unknown,entryKey?:string}[]} = {};
      await page.route('http://127.0.0.1:3333/**', async route => {
        const url = route.request().url();
        if (url.endsWith('/api/scans')) return route.fulfill({ contentType: 'application/json', body: JSON.stringify([{ scanFile: 'test-form-map.json', schemaVersion: 2, pageTitle: 'Synthetic', topology: 'multi-page', sections: [
          { sectionTitle: 'Identity', fields: [{ key: 's1:f1', label: 'First Name', type: 'text', required: true }], conditionalBranches: [], repeatableGroups: [] },
          { sectionTitle: 'Qualifications', fields: [{ key: 's2:f1', label: 'Choice', type: 'radio_pills', options: ['Yes', 'No'] }], conditionalBranches: [], repeatableGroups: [{ key: 's2:r1', triggerButtonText: 'Add License', context: { heading: 'License' }, subFields: [{ key: 's2:r1:f1', label: 'License name', type: 'text' }] }] },
        ] }]) });
        if (url.endsWith('/api/test-answer-sets')) {
          Object.assign(saved, JSON.parse(route.request().postData() || '{}'));
          return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ answerSetId: 'dummy-id' }) });
        }
        return route.fulfill({ contentType: 'text/html', body: html });
      });
      await page.goto('http://127.0.0.1:3333/');
      await page.locator('[data-question="s1:f1"]').fill('Test');
      await page.locator('#btnNext').click();
      await page.locator('[data-question="s2:f1"][data-option="Yes"]').click();
      await page.locator('[data-repeatable="0"]').click();
      expect(await page.locator('#repeatableModal').getAttribute('class')).toContain('open');
      await page.locator('#modalBody [data-question="s2:r1:f1"]').fill('Synthetic license');
      await page.locator('#btnModalSave').click();
      await page.locator('[data-repeatable="0"]').click();
      await page.locator('#modalBody [data-question="s2:r1:f1"]').fill('Second license');
      await page.locator('#btnModalSave').click();
      await page.locator('#saveAnswerSet').click();
      await expect.poll(() => saved.answers?.length).toBe(4);
      expect(new Set(saved.answers?.filter(answer => answer.questionKey === 's2:r1:f1').map(answer => answer.entryKey)).size).toBe(2);
      await expect.poll(() => page.locator('#saveStatus').textContent()).toContain('dummy-id');
    } finally { await browser.close(); }
  }, 15000);

  it('adds and removes inline link entries before saving', async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      const html = await readFile(join(process.cwd(), 'tools/form-viewer/index.html'), 'utf8');
      let saved: {answers:{questionKey:string,entryKey:string,value:string}[]} | undefined;
      await page.route('http://127.0.0.1:3344/**', route => {
        if (route.request().url().endsWith('/api/scans')) return route.fulfill({ contentType: 'application/json', body: JSON.stringify([{ scanFile: 'test-form-map.json', schemaVersion: 2, pageTitle: 'Synthetic', topology: 'single-page', sections: [{ sectionTitle: 'Application', fields: [], conditionalBranches: [], repeatableGroups: [{ key: 's1:r1', containerType: 'inline-links', triggerButtonText: 'Add Another Link', context: { heading: 'Supporting Links' }, subFields: [{ key: 's1:r1:f1', label: 'Link URL', type: 'url' }] }] }] }]) });
        if (route.request().url().endsWith('/api/test-answer-sets')) { saved = JSON.parse(route.request().postData() || '{}'); return route.fulfill({ status: 201, contentType: 'application/json', body: '{"answerSetId":"dummy-id"}' }); }
        return route.fulfill({ contentType: 'text/html', body: html });
      });
      await page.goto('http://127.0.0.1:3344/');
      await page.locator('[data-question="s1:r1:f1"]').fill('https://example.test/one');
      await page.locator('[data-repeatable="0"]').click();
      await page.locator('[data-question="s1:r1:f1"]').nth(1).fill('https://example.test/two');
      await page.locator('#saveAnswerSet').click();
      await expect.poll(() => saved?.answers.length).toBe(2);
      expect(saved?.answers.map(answer => answer.value)).toEqual(['https://example.test/one', 'https://example.test/two']);
      await page.locator('[data-remove-entry="s1:r1"]').click();
      expect(await page.locator('[data-question="s1:r1:f1"]').count()).toBe(1);
    } finally { await browser.close(); }
  }, 15000);

  it('serializes choice, composite, conditional and file intents as typed values', async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      const html = await readFile(join(process.cwd(), 'tools/form-viewer/index.html'), 'utf8');
      let submitted: {answers:{questionKey:string,value:unknown}[]} | undefined;
      await page.route('http://127.0.0.1:3334/**', route => {
        if (route.request().url().endsWith('/api/scans')) return route.fulfill({ contentType: 'application/json', body: JSON.stringify([{ scanFile: 'typed-form-map.json', schemaVersion: 2, pageTitle: 'Synthetic', topology: 'single-page', sections: [{ sectionTitle: 'Form', fields: [
          { key: 's1:f1', label: 'Consent', type: 'checkbox' }, { key: 's1:f2', label: 'Licenses', type: 'checkbox_group', options: ['A', 'B'] },
          { key: 's1:f3', label: 'Country', type: 'select' }, { key: 's1:f4', label: 'Phone', type: 'phone' },
          { key: 's1:f5', label: 'Start', type: 'datepicker' }, { key: 's1:f6', label: 'Resume', type: 'file' },
        ], conditionalBranches: [{ parentPrompt: 'Consent', triggerOption: 'Yes', revealedFields: [{ key: 's1:c1:f1', label: 'Details', type: 'text' }] }], repeatableGroups: [] }] }]) });
        if (route.request().url().endsWith('/api/test-answer-sets')) { submitted = JSON.parse(route.request().postData() || '{}'); return route.fulfill({ status: 201, contentType: 'application/json', body: '{"answerSetId":"test-id"}' }); }
        return route.fulfill({ contentType: 'text/html', body: html });
      });
      await page.goto('http://127.0.0.1:3334/');
      await page.locator('[data-question="s1:f1"]').check();
      await page.locator('[data-question="s1:f2"][data-option="B"]').check();
      await page.locator('[data-question="s1:f3"]').fill('Canada');
      await page.locator('[data-question="s1:f4"][data-part="country"]').fill('Canada');
      await page.locator('[data-question="s1:f4"][data-part="number"]').fill('5550101');
      for (const [part, value] of Object.entries({ month: '01', day: '02', year: '2000' })) await page.locator(`[data-question="s1:f5"][data-part="${part}"]`).fill(value);
      await page.locator('[data-question="s1:f6"]').fill('https://bucket.s3.amazonaws.com/resume.pdf');
      await page.locator('[data-question="s1:c1:f1"]').fill('Synthetic');
      await page.locator('#saveAnswerSet').click();
      await expect.poll(() => submitted?.answers.length).toBe(7);
      expect(submitted?.answers).toEqual(expect.arrayContaining([
        { questionKey: 's1:f1', value: true }, { questionKey: 's1:f2', value: ['B'] },
        { questionKey: 's1:f4', value: { country: 'Canada', number: '5550101' } },
        { questionKey: 's1:f5', value: { month: '01', day: '02', year: '2000' } },
        { questionKey: 's1:f6', value: { sourceUrl: 'https://bucket.s3.amazonaws.com/resume.pdf' } },
      ]));
    } finally { await browser.close(); }
  }, 15000);

  it('identifies an incomplete composite field before Save', async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      const html = await readFile(join(process.cwd(), 'tools/form-viewer/index.html'), 'utf8');
      let saveRequests = 0;
      await page.route('http://127.0.0.1:3335/**', route => {
        if (route.request().url().endsWith('/api/scans')) return route.fulfill({ contentType: 'application/json', body: JSON.stringify([{ scanFile: 'test-form-map.json', schemaVersion: 2, pageTitle: 'Synthetic', topology: 'single-page', sections: [{ sectionTitle: 'Form', fields: [{ key: 's1:f1', label: 'Phone Number', type: 'phone' }, { key: 's1:f2', label: 'Start Date', type: 'datepicker' }], conditionalBranches: [], repeatableGroups: [] }] }]) });
        if (route.request().url().endsWith('/api/test-answer-sets')) { saveRequests++; return route.fulfill({ status: 201, contentType: 'application/json', body: '{"answerSetId":"test-id"}' }); }
        return route.fulfill({ contentType: 'text/html', body: html });
      });
      await page.goto('http://127.0.0.1:3335/');
      await page.locator('[data-question="s1:f1"][data-part="country"]').fill('United States');
      await page.locator('#saveAnswerSet').click();
      expect(await page.locator('#saveStatus').textContent()).toContain('Phone Number');
      expect(await page.locator('#saveStatus').textContent()).toContain('number');
      expect(saveRequests).toBe(0);
      await page.locator('[data-question="s1:f1"][data-part="number"]').fill('5550101');
      await page.locator('[data-question="s1:f2"][data-part="month"]').fill('01');
      await page.locator('#saveAnswerSet').click();
      expect(await page.locator('#saveStatus').textContent()).toContain('Start Date');
      expect(saveRequests).toBe(0);
    } finally { await browser.close(); }
  });

  it('saves dummy answers through the loopback viewer and rejects a foreign origin', async () => {
    const root = await mkdtemp(join(tmpdir(), 'oracle-viewer-save-'));
    directories.push(root);
    const scans = join(root, '.diagnostics', 'scans');
    await mkdir(scans, { recursive: true });
    await writeFile(join(scans, 'tenant-123-form-map.json'), JSON.stringify({ schemaVersion: 2, url: 'https://tenant.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/123/apply/section/1', sections: [{ key: 's1', sectionTitle: 'Form', fields: [{ key: 's1:f1', label: 'First Name', type: 'text', context: { sectionTitle: 'Form', heading: 'Identity' } }], conditionalBranches: [], repeatableGroups: [] }] }));
    const store = createTestAnswerStore({ directory: join(root, 'private'), scanDirectory: scans });
    const server = createViewerServer(root, { store, testEmail: 'dummy@example.test' });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      const port = (server.address() as {port:number}).port;
      const base = `http://127.0.0.1:${port}`;
      const body = JSON.stringify({ testClientKey: 'test-client-1', scanFile: 'tenant-123-form-map.json', answers: [{ questionKey: 's1:f1', value: 'Dummy' }] });
      const blocked = await fetch(`${base}/api/test-answer-sets`, { method: 'POST', headers: { origin: 'https://other.example', 'content-type': 'application/json' }, body });
      expect(blocked.status).toBe(403);
      const saved = await fetch(`${base}/api/test-answer-sets`, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body });
      expect(saved.status).toBe(201);
      const { answerSetId } = await saved.json();
      const loaded = await store.load(answerSetId, { testEmail: 'dummy@example.test' });
      expect(loaded.answerSet.answers).toEqual([{ questionKey: 's1:f1', value: 'Dummy' }]);
      const review = await fetch(`${base}/api/test-answer-sets/${answerSetId}`);
      expect(review.status).toBe(200);
      expect((await review.json()).answerSet.answers).toEqual(loaded.answerSet.answers);
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });

  it('serves only page captures listed in the selected private fill report', async () => {
    const root = await mkdtemp(join(tmpdir(), 'oracle-viewer-captures-'));
    directories.push(root);
    const privateDir = join(root, 'private');
    await mkdir(join(privateDir, 'reports'), { recursive: true });
    await mkdir(join(privateDir, 'captures'), { recursive: true });
    const report = '00000000-0000-0000-0000-000000000001.json';
    const allowed = '00000000-0000-0000-0000-000000000002.png';
    const denied = '00000000-0000-0000-0000-000000000003.png';
    const submitted = '00000000-0000-0000-0000-000000000004.png';
    const preSubmit = '00000000-0000-0000-0000-000000000005.png';
    await writeFile(join(privateDir, 'reports', report), JSON.stringify({ sections: [{ capture: allowed }], submission: { capture: submitted } }));
    await writeFile(join(privateDir, 'captures', allowed), Buffer.from([137, 80, 78, 71]));
    await writeFile(join(privateDir, 'captures', denied), Buffer.from([137, 80, 78, 71]));
    await writeFile(join(privateDir, 'captures', submitted), Buffer.from([137, 80, 78, 71]));
    await writeFile(join(privateDir, 'captures', preSubmit), Buffer.from([137, 80, 78, 71]));
    const store = createTestAnswerStore({ directory: privateDir, scanDirectory: join(root, 'scans') });
    const dbPool = { query: async () => ({ rows: [{ capture_ref: report, submission_pre_capture_ref: preSubmit, submission_result_capture_ref: submitted }] }) };
    const server = createViewerServer(root, { store, dbPool });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      const base = `http://127.0.0.1:${(server.address() as {port:number}).port}`;
      const config = await fetch(`${base}/api/config`);
      expect(await config.json()).toEqual({ dryFill: process.env.DRY_FILL !== 'false' });
      const captureList = await fetch(`${base}/api/captures/1`);
      expect(await captureList.json()).toEqual([{ name: allowed, label: 'Page 1' }, { name: submitted, label: 'After Submit' }, { name: preSubmit, label: 'Before Submit' }]);
      expect((await fetch(`${base}/api/captures/1/${allowed}`)).status).toBe(200);
      expect((await fetch(`${base}/api/captures/1/${submitted}`)).status).toBe(200);
      expect((await fetch(`${base}/api/captures/1/${preSubmit}`)).status).toBe(200);
      expect((await fetch(`${base}/api/captures/1/${denied}`)).status).toBe(404);
      expect((await fetch(`${base}/api/captures/1/${allowed}`, { headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403);
    } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
  });

  it('loads a DB resolved answer set in the viewer, highlights unresolved fields, and saves updates in place via PUT', async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(3000);
      page.on('pageerror', error => { throw error; });
      const html = await readFile(join(process.cwd(), 'tools/form-viewer/index.html'), 'utf8');
      const scanMap = {
        schemaVersion: 2,
        pageTitle: 'Software Engineer',
        topology: 'single-page',
        totalFields: 2,
        sections: [{
          key: 's1',
          sectionTitle: 'Questions',
          fields: [
            { key: 's1:f1', label: 'First Name', type: 'text', required: true },
            { key: 's1:f2', label: 'Willing to relocate?', type: 'radio', options: ['Yes', 'No'], required: true },
          ],
          conditionalBranches: [],
          repeatableGroups: [],
        }],
      };
      let putPayload: unknown = null;
      await page.route('http://viewer.test/**', async route => {
        const reqUrl = route.request().url();
        if (reqUrl.endsWith('/api/scans')) {
          return route.fulfill({ contentType: 'application/json', body: JSON.stringify([]) });
        }
        if (reqUrl.includes('/api/resolved-answers?')) {
          return route.fulfill({
            contentType: 'application/json',
            body: JSON.stringify([{ id: 'ra-1', applywizz_id: 'AWL-1', job_key: 'job_413', status: 'needs_review', unresolved_count: 1 }]),
          });
        }
        if (reqUrl.endsWith('/api/resolved-answers/ra-1') && route.request().method() === 'GET') {
          return route.fulfill({
            contentType: 'application/json',
            body: JSON.stringify({
              record: {
                id: 'ra-1',
                applywizz_id: 'AWL-1',
                job_key: 'job_413',
                status: 'needs_review',
                answers: [{ questionKey: 's1:f1', value: 'Alex' }],
                unresolved_questions: [{ key: 's1:f2', label: 'Willing to relocate?' }],
              },
              scanMap,
              stale: false,
            }),
          });
        }
        if (reqUrl.endsWith('/api/resolved-answers/ra-1') && route.request().method() === 'PUT') {
          putPayload = JSON.parse(route.request().postData() || '{}');
          return route.fulfill({
            contentType: 'application/json',
            body: JSON.stringify({
              record: { id: 'ra-1', status: 'ready', unresolved_questions: [] },
              bankUpsertsCount: 1,
            }),
          });
        }
        return route.fulfill({ contentType: 'text/html', body: html });
      });

      await page.goto('http://viewer.test/');
      await page.locator('#resolvedSetSelect option[value="ra-1"]').waitFor({ state: 'attached' });
      await page.locator('#loadResolvedSet').click();
      await page.locator('[data-question="s1:f2"]').first().waitFor();
      expect(await page.locator('#sectionContainer').textContent()).toContain('Unresolved');
      await page.locator('.pill-btn[data-question="s1:f2"][data-option="Yes"]').click();
      await page.locator('#saveAnswerSet').click();
      await page.waitForFunction(() => document.getElementById('saveStatus')?.textContent?.includes('question_bank updates'));
      expect(await page.locator('#saveStatus').textContent()).toContain('status: ready, 1 question_bank updates');
      expect(putPayload).toEqual({
        answers: [
          { questionKey: 's1:f1', value: 'Alex' },
          { questionKey: 's1:f2', value: 'Yes' },
        ],
      });
    } finally {
      await browser.close();
    }
  });

  it('opens a linked pair from the sidebar and previews a fixed command before running', async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(3000);
      page.on('pageerror', error => { throw error; });
      const html = await readFile(join(process.cwd(), 'tools/form-viewer/index.html'), 'utf8');
      const scanMap = { pageTitle: 'Synthetic', topology: 'single-page', sections: [{ sectionTitle: 'Form', fields: [{ key: 'f1', label: 'Preferred Name', type: 'text', required: true }], conditionalBranches: [], repeatableGroups: [] }] };
      let runRequests = 0;
      await page.route('http://viewer.test/**', route => {
        const url = route.request().url();
        const json = (body: unknown) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
        if (url.endsWith('/api/pairs')) return json([{ applywizzId: 'CLIENT-1', jobKey: 'job_410', resolvedAnswerId: 'ra-1', status: 'ready', unresolvedCount: 0, reviewed: true, lastFillStatus: null }]);
        if (url.endsWith('/api/scans') || url.includes('/api/resolved-answers?') || url.endsWith('/api/dashboard-runs')) return json([]);
        if (url.endsWith('/api/resolved-answers/ra-1')) return json({ record: { id: 'ra-1', applywizz_id: 'CLIENT-1', job_key: 'job_410', status: 'ready', answers: [{ questionKey: 'f1', value: 'Alex' }], unresolved_questions: [] }, scanMap, stale: false });
        if (url.endsWith('/api/commands/preview')) return json({ command: 'scan', scope: { mode: 'job_key', value: 'job_410' }, targets: [{ jobKey: 'job_410' }], count: 1 });
        if (url.endsWith('/api/commands/run')) { runRequests += 1; return json({ id: '00000000-0000-0000-0000-000000000001', status: 'running', count: 1 }); }
        return route.fulfill({ contentType: 'text/html', body: html });
      });
      await page.goto('http://viewer.test/');
      await page.locator('[data-client="CLIENT-1"]').click();
      await page.locator('[data-pair="CLIENT-1|job_410"]').click();
      expect(await page.locator('[data-question="f1"]').inputValue()).toBe('Alex');
      await page.locator('[data-command="scan"]').click();
      await page.locator('#commandValue').fill('job_410');
      expect(await page.locator('#commandRun').isDisabled()).toBe(true);
      await page.locator('#commandPreviewBtn').click();
      await page.waitForFunction(() => document.getElementById('commandPreview')?.textContent?.includes('1 eligible target'));
      await page.locator('#commandRun').click();
      expect(runRequests).toBe(1);
    } finally { await browser.close(); }
  });

  it('updates expanded command output when a run finishes', async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      const html = await readFile(join(process.cwd(), 'tools/form-viewer/index.html'), 'utf8');
      const runId = '00000000-0000-0000-0000-000000000001';
      let finished = false;
      await page.route('http://viewer.test/**', route => {
        const url = route.request().url();
        const json = (body: unknown) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
        if (url.endsWith('/api/config')) return json({ dryFill: true });
        if (url.endsWith('/api/pairs') || url.endsWith('/api/scans') || url.includes('/api/resolved-answers?') || url.includes('/api/pipeline-runs')) return json([]);
        if (url.endsWith(`/api/dashboard-runs/${runId}`)) return json([{ id: 1, applywizz_id: 'CLIENT-1', status: finished ? 'completed' : 'queued', error_code: null }]);
        if (url.endsWith('/api/dashboard-runs')) return json([{ id: runId, command: 'sync_clients', status: finished ? 'completed' : 'running', total_items: 1 }]);
        return route.fulfill({ contentType: 'text/html', body: html });
      });
      await page.goto('http://viewer.test/');
      await page.locator(`[data-run="${runId}"]`).click();
      await expect.poll(() => page.locator('.run-detail').textContent()).toContain('queued');
      finished = true;
      await page.evaluate('loadRunHistory()');
      await expect.poll(() => page.locator('.run-detail').textContent()).toContain('completed');
    } finally { await browser.close(); }
  });

  it('runs Apply for one reviewed pair in dry mode', async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(3000);
      const html = await readFile(join(process.cwd(), 'tools/form-viewer/index.html'), 'utf8');
      const scanMap = { pageTitle: 'Synthetic', topology: 'single-page', sections: [{ sectionTitle: 'Form', fields: [], conditionalBranches: [], repeatableGroups: [] }] };
      const requests: { command: string; scope: { mode: string; clientId: string; value: string } }[] = [];
      await page.route('http://viewer.test/**', route => {
        const url = route.request().url();
        const json = (body: unknown) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
        if (url.endsWith('/api/config')) return json({ dryFill: true });
        if (url.endsWith('/api/pairs')) return json([{ applywizzId: 'CLIENT-1', jobKey: 'job_410', resolvedAnswerId: 'ra-1', status: 'ready', unresolvedCount: 0, reviewed: true }]);
        if (url.endsWith('/api/scans') || url.includes('/api/resolved-answers?') || url.includes('/api/dashboard-runs') || url.includes('/api/pipeline-runs')) return json([]);
        if (url.endsWith('/api/resolved-answers/ra-1')) return json({ record: { id: 'ra-1', answers: [], unresolved_questions: [] }, scanMap, stale: false });
        if (url.endsWith('/api/commands/preview')) {
          const body = JSON.parse(route.request().postData() || '{}');
          requests.push(body);
          return json({ command: body.command, scope: body.scope, targets: [{ jobKey: 'job_410', applywizzId: 'CLIENT-1' }], count: 1 });
        }
        if (url.endsWith('/api/commands/run')) {
          requests.push(JSON.parse(route.request().postData() || '{}'));
          return json({ id: '00000000-0000-0000-0000-000000000001', status: 'running', count: 1 });
        }
        return route.fulfill({ contentType: 'text/html', body: html });
      });
      await page.goto('http://viewer.test/');
      await page.locator('[data-client="CLIENT-1"]').click();
      await page.locator('[data-pair="CLIENT-1|job_410"]').click();
      await page.locator('#applyPair').click();
      await expect.poll(() => requests.length).toBe(2);
      expect(requests.map(request => request.command)).toEqual(['fill', 'fill']);
      expect(requests[0]?.scope).toEqual({ mode: 'pair', clientId: 'CLIENT-1', value: 'job_410' });
    } finally { await browser.close(); }
  });

  it('enables Apply directly when unresolvedCount is 0 even without prior Save review', async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(3000);
      const html = await readFile(join(process.cwd(), 'tools/form-viewer/index.html'), 'utf8');
      const scanMap = { pageTitle: 'Synthetic', topology: 'single-page', sections: [{ sectionTitle: 'Form', fields: [], conditionalBranches: [], repeatableGroups: [] }] };
      const requests: { command: string }[] = [];
      await page.route('http://viewer.test/**', route => {
        const url = route.request().url();
        const json = (body: unknown) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
        if (url.endsWith('/api/config')) return json({ dryFill: true });
        if (url.endsWith('/api/pairs')) return json([{ applywizzId: 'CLIENT-1', jobKey: 'job_410', resolvedAnswerId: 'ra-1', status: 'ready', unresolvedCount: 0, reviewed: false, eligibleForApply: true }]);
        if (url.endsWith('/api/scans') || url.includes('/api/resolved-answers?') || url.includes('/api/dashboard-runs') || url.includes('/api/pipeline-runs')) return json([]);
        if (url.endsWith('/api/resolved-answers/ra-1')) return json({ record: { id: 'ra-1', answers: [], unresolved_questions: [] }, scanMap, stale: false });
        if (url.endsWith('/api/commands/preview')) {
          const body = JSON.parse(route.request().postData() || '{}');
          requests.push(body);
          return json({ command: body.command, scope: body.scope, targets: [{ jobKey: 'job_410', applywizzId: 'CLIENT-1' }], count: 1 });
        }
        if (url.endsWith('/api/commands/run')) {
          requests.push(JSON.parse(route.request().postData() || '{}'));
          return json({ id: '00000000-0000-0000-0000-000000000001', status: 'running', count: 1 });
        }
        return route.fulfill({ contentType: 'text/html', body: html });
      });
      await page.goto('http://viewer.test/');
      await page.locator('[data-client="CLIENT-1"]').click();
      await page.locator('[data-pair="CLIENT-1|job_410"]').click();
      expect(await page.locator('#applyPair').isDisabled()).toBe(false);
      await page.locator('#applyPair').click();
      await expect.poll(() => requests.length).toBe(2);
      expect(requests.map(r => r.command)).toEqual(['fill', 'fill']);
    } finally { await browser.close(); }
  });

  it('serves /api/health and guards /api/import-jobs on loopback', async () => {
    const root = await mkdtemp(join(tmpdir(), 'oracle-viewer-'));
    directories.push(root);
    const fakeDb = {
      query: async (sql: string) => {
        if (/FROM public\.oracle_jobs/i.test(sql)) return { rows: [] };
        return { rows: [] };
      },
    };
    const server = createViewerServer(root, { dbPool: fakeDb });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('unexpected_address');
      const base = `http://127.0.0.1:${address.port}`;
      const health = await fetch(`${base}/api/health`);
      expect(health.status).toBe(200);
      expect(await health.json()).toEqual({ ok: true, db: true });

      const csvText = 'applywizz_id,job_url\nAW-1,https://example.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX/job/1';
      const forbidden = await fetch(`${base}/api/import-jobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'http://evil.example' },
        body: JSON.stringify({ csvText, dryRun: true }),
      });
      expect(forbidden.status).toBe(403);

      const ok = await fetch(`${base}/api/import-jobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: base },
        body: JSON.stringify({ csvText, dryRun: true }),
      });
      expect(ok.status).toBe(200);
      expect(await ok.json()).toMatchObject({ totalCsvRows: 1, insertedCount: 1 });
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });

  it('reports unavailable when the configured database cannot answer a health query', async () => {
    const server = createViewerServer(process.cwd(), { dbPool: { query: async () => { throw new Error('connection_failed'); } } });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('unexpected_address');
      const response = await fetch(`http://127.0.0.1:${address.port}/api/health`);
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ ok: false, db: false });
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });

  it('validates ALLOWED_ORIGIN alongside loopback origins', () => {
    const allowed = parseAllowedOrigins('https://dash.example.com/, https://other.example.com');
    expect(allowed).toEqual(['https://dash.example.com', 'https://other.example.com']);
    expect(isAllowedHost({ headers: { host: 'dash.example.com' } } as never, allowed)).toBe(true);
    expect(isAllowedHost({ headers: { host: 'evil.example.com' } } as never, allowed)).toBe(false);
    expect(isSameOrigin({ headers: { host: 'dash.example.com', origin: 'https://dash.example.com', 'content-type': 'application/json' } } as never, allowed)).toBe(true);
    expect(isSameOrigin({ headers: { host: 'dash.example.com', origin: 'https://evil.example.com', 'content-type': 'application/json' } } as never, allowed)).toBe(false);
  });

  it('enforces HMAC session auth when DASHBOARD_AUTH_ENABLED is true while keeping /api/health open', async () => {
    const fakeDb = { query: async () => ({ rows: [] }) };
    const server = createViewerServer(process.cwd(), {
      dbPool: fakeDb,
      authEnabled: true,
      authSecret: 'test-secret-for-unit-tests',
      developerEmail: 'dev@example.test',
      developerPassword: 'correct-horse-battery',
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('unexpected_address');
      const base = `http://127.0.0.1:${address.port}`;

      const health = await fetch(`${base}/api/health`);
      expect(health.status).toBe(200);

      const unauth = await fetch(`${base}/api/dashboard-runs`);
      expect(unauth.status).toBe(401);

      const badLogin = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: base },
        body: JSON.stringify({ email: 'dev@example.test', password: 'wrong' }),
      });
      expect(badLogin.status).toBe(401);

      const goodLogin = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: base },
        body: JSON.stringify({ email: 'dev@example.test', password: 'correct-horse-battery' }),
      });
      expect(goodLogin.status).toBe(200);
      const setCookie = goodLogin.headers.get('set-cookie') || '';
      expect(setCookie).toContain('HttpOnly');
      expect(setCookie).toContain('SameSite=Lax');
      const cookieHeader = setCookie.split(';')[0] || '';

      const authed = await fetch(`${base}/api/dashboard-runs`, { headers: { Cookie: cookieHeader } });
      expect(authed.status).toBe(200);

      const logout = await fetch(`${base}/api/auth/logout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: base, Cookie: cookieHeader },
      });
      expect(logout.status).toBe(200);
      expect(logout.headers.get('set-cookie')).toContain('Max-Age=0');
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });

  it('reads captures and reports from ARTIFACT_DIR when configured', async () => {
    const artifactDir = await mkdtemp(join(tmpdir(), 'oracle-artifacts-'));
    directories.push(artifactDir);
    await mkdir(join(artifactDir, 'reports'), { recursive: true });
    await mkdir(join(artifactDir, 'captures'), { recursive: true });
    const reportId = '00000000-0000-0000-0000-000000000010.json';
    const captureId = '00000000-0000-0000-0000-000000000011.png';
    await writeFile(join(artifactDir, 'reports', reportId), JSON.stringify({ sections: [{ capture: captureId }] }));
    await writeFile(join(artifactDir, 'captures', captureId), Buffer.from('png-bytes'));

    const fakeDb = {
      query: async () => ({
        rows: [{ capture_ref: reportId, submission_pre_capture_ref: null, submission_result_capture_ref: null }],
      }),
    };
    const server = createViewerServer(process.cwd(), { dbPool: fakeDb, artifactDir });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('unexpected_address');
      const base = `http://127.0.0.1:${address.port}`;
      const listRes = await fetch(`${base}/api/captures/1`);
      expect(listRes.status).toBe(200);
      expect(await listRes.json()).toEqual([{ name: captureId, label: 'Page 1' }]);

      const imgRes = await fetch(`${base}/api/captures/1/${captureId}`);
      expect(imgRes.status).toBe(200);
      expect(Buffer.from(await imgRes.arrayBuffer()).toString()).toBe('png-bytes');
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });

  it('shows sign-in overlay on 401 and reloads dashboard after login', async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      const html = await readFile(join(process.cwd(), 'tools/form-viewer/index.html'), 'utf8');
      let authenticated = false;
      await page.route('http://viewer.test/**', route => {
        const url = route.request().url();
        const json = (status: number, body: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
        if (url.endsWith('/api/auth/session')) return json(authenticated ? 200 : 401, { authenticated });
        if (url.endsWith('/api/auth/login')) { authenticated = true; return json(200, { ok: true }); }
        if (url.endsWith('/api/config')) return json(authenticated ? 200 : 401, { dryFill: true });
        if (url.endsWith('/api/scans') || url.endsWith('/api/pairs') || url.includes('/api/resolved-answers') || url.includes('/api/dashboard-runs') || url.includes('/api/pipeline-runs')) {
          return json(authenticated ? 200 : 401, []);
        }
        return route.fulfill({ contentType: 'text/html', body: html });
      });
      await page.goto('http://viewer.test/');
      await expect.poll(() => page.locator('#authOverlay').getAttribute('class')).toContain('open');
      await page.locator('#authEmail').fill('dev@example.test');
      await page.locator('#authPassword').fill('secret');
      await page.locator('#authSubmit').click();
      await expect.poll(() => page.locator('#authOverlay').getAttribute('class')).not.toContain('open');
    } finally {
      await browser.close();
    }
  });
});

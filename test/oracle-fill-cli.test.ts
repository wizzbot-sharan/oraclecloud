// Status: DRAFT
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { runDryRunOnPage, sectionActivityDetails, resolveFillIdentity, parseFillCliArgs, prepareFileAnswers, clientStorageStatePath } from '../scripts/oracle-fill-cli.mjs';
import { createTestAnswerStore } from '../src/oracle/test-answer-store.mjs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const field = (key: string, label: string) => ({ key, label, type: 'text', required: true, context: { sectionTitle: label === 'First Name' ? 'Identity' : 'Experience', heading: label === 'First Name' ? 'Identity' : 'Experience' }, locatorHints: { selector: '[name="old"]' } });
const scanMap = { sections: [
  { key: 's1', sectionTitle: 'Identity', fields: [field('s1:f1', 'First Name'), { ...field('s1:f2', 'First Name'), label: 'Last Name' }], conditionalBranches: [], repeatableGroups: [] },
  { key: 's2', sectionTitle: 'Experience', fields: [field('s2:f1', 'Role')], conditionalBranches: [], repeatableGroups: [] },
] };

describe('terminal dry-run traversal', () => {
  let browser: Browser;
  let page: Page;
  beforeAll(async () => { browser = await chromium.launch(); page = await browser.newPage(); });
  afterAll(async () => { await browser.close(); });

  it('fills captured answers, advances through Next, and never submits', async () => {
    await page.setContent('<main><h2>Identity</h2><label for="first">First Name</label><input id="first" name="first" type="text" required><label for="last">Last Name</label><input id="last" name="last" type="text" required><label for="extra">Unknown</label><input id="extra" name="extra"><button id="next">Next</button></main>');
    await page.evaluate(() => document.querySelector('#next')?.addEventListener('click', () => { document.querySelector('main')!.innerHTML = '<h2>Experience</h2><label for="role">Role</label><input id="role" name="role" type="text" required><button id="submit">Submit Application</button>'; document.querySelector('#submit')?.addEventListener('click', () => { (window as unknown as {submitted?:boolean}).submitted = true; }); }));
    const captures: string[] = [];
    const store = { resolveFile: async () => { throw new Error('unused'); }, saveCapture: async () => { captures.push('capture'); return `capture-${captures.length}.png`; } };
    const report = await runDryRunOnPage(page, scanMap, { answerSetId: 'dummy', postingKey: 'test|1', answers: [{ questionKey: 's1:f1', value: 'Test' }, { questionKey: 's2:f1', value: 'Analyst' }] }, store);
    expect(report.status).toBe('submit_visible');
    expect(report.sections.map(section => section.filledKeys)).toEqual([['s1:f1'], ['s2:f1']]);
    expect(report.sections.map(section => section.prefilledKeys)).toEqual([[], []]);
    expect(report.sections[0].unmappedLive).toHaveLength(1);
    expect(report.sections[0].skippedKeys).toEqual(['s1:f2']);
    expect(captures).toHaveLength(2);
    expect(await page.locator('[name="role"]').inputValue()).toBe('Analyst');
    expect(await page.evaluate(() => (window as unknown as {submitted?: boolean}).submitted)).toBeUndefined();
  });

  it('reports validation blocking Next after a partial scan', async () => {
    await page.setContent('<main><h2>Identity</h2><label for="first">First Name</label><input id="first" name="first" type="text" required><label for="last">Last Name</label><input id="last" name="last" type="text" required><button>Next</button></main>');
    const store = { resolveFile: async () => { throw new Error('unused'); }, saveCapture: async () => 'capture.png' };
    const report = await runDryRunOnPage(page, scanMap, { answerSetId: 'dummy', postingKey: 'test|1', answers: [{ questionKey: 's1:f1', value: 'Test' }] }, store);
    expect(report).toMatchObject({ status: 'blocked', error: 'oracle_validation_blocked', sections: [{ status: 'blocked', filledKeys: ['s1:f1'] }] });
  });

  it('reports a disabled Next button as Oracle validation blocking', async () => {
    await page.setContent('<main><h2>Identity</h2><label for="first">First Name</label><input id="first" name="first" type="text" required><label for="last">Last Name</label><input id="last" name="last" type="text" required><button disabled>Next</button></main>');
    page.setDefaultTimeout(1000);
    const store = { resolveFile: async () => { throw new Error('unused'); }, saveCapture: async () => 'capture.png' };
    const report = await runDryRunOnPage(page, scanMap, { answerSetId: 'dummy', postingKey: 'test|1', answers: [{ questionKey: 's1:f1', value: 'Test' }] }, store);
    expect(report).toMatchObject({ status: 'blocked', error: 'oracle_validation_blocked', sections: [{ status: 'blocked', filledKeys: ['s1:f1'] }] });
  });

  it('identifies the failing field without exposing its value or raw browser error', async () => {
    await page.setContent('<main><h2>Identity</h2><label for="first">First Name</label><input id="first" name="first" type="text" required readonly><button>Next</button></main>');
    page.setDefaultTimeout(500);
    const store = { resolveFile: async () => { throw new Error('unused'); }, saveCapture: async () => '00000000-0000-4000-8000-000000000000.png' };
    const report = await runDryRunOnPage(page, scanMap, { answerSetId: 'dummy', postingKey: 'test|1', answers: [{ questionKey: 's1:f1', value: 'Private answer' }] }, store);
    expect(report).toMatchObject({ status: 'blocked', error: 'fill_actionability', sections: [{ status: 'blocked', failure: { questionKey: 's1:f1', stage: 'write', controlType: 'text' } }] });
    expect(JSON.stringify(report)).not.toContain('Private answer');
    expect(JSON.stringify(report)).not.toContain('locator.fill');
    expect(report.sections[0]?.diagnostic).toMatchObject({ failureSite: 'fill.unknown', questionKey: 's1:f1', captureRef: '00000000-0000-4000-8000-000000000000.png', captureStatus: 'last_completed' });
    expect(sectionActivityDetails(report.sections[0])).toMatchObject({ diagnostic: report.sections[0]?.diagnostic, capture: report.sections[0]?.capture });
  });

  it('blocks an already applied page before writing or starting submission', async () => {
    await page.setContent('<main><h2>Identity</h2><p>You already applied for this job.</p><input id="first" name="first" type="text"><button>Submit Application</button></main>');
    const store = { resolveFile: async () => { throw new Error('unused'); }, saveCapture: async () => '00000000-0000-4000-8000-000000000000.png' };
    let started = false;
    const report = await runDryRunOnPage(page, scanMap, { answerSetId: 'dummy', postingKey: 'test|1', answers: [{ questionKey: 's1:f1', value: 'Synthetic' }] }, store, { submit: true, onSubmissionStarted: async () => { started = true; return 'attempt'; } });
    expect(report).toMatchObject({ status: 'blocked', error: 'already_applied', sections: [{ diagnostic: { failureSite: 'login.already_applied', captureStatus: 'at_failure' } }] });
    expect(started).toBe(false);
    expect(await page.locator('#first').inputValue()).toBe('');
  });

  it('records a safe link-entry failure after a partial write', async () => {
    await page.setContent('<main><h2>Identity</h2><h3>Links</h3><input type="url" name="siteLink-1"><button class="candidate-links__add-link">Add Another Link</button><button>Submit</button></main>');
    await page.evaluate(() => document.querySelector('.candidate-links__add-link')?.addEventListener('click', () => {
      for (let i = 0; i < 2; i++) { const input = document.createElement('input'); input.type = 'url'; input.name = 'siteLink-2'; document.querySelector('.candidate-links__add-link')?.before(input); }
    }));
    const group = { key: 's1:r1', containerType: 'inline-links', triggerButtonText: 'Add Another Link', context: { heading: 'Links' }, subFields: [{ key: 's1:r1:f1', type: 'url', label: 'Link URL', context: { heading: 'Links', parentKey: 's1:r1' } }] };
    const map = { sections: [{ key: 's1', sectionTitle: 'Identity', fields: [], conditionalBranches: [], repeatableGroups: [group] }] };
    const store = { resolveFile: async () => { throw new Error('unused'); }, saveCapture: async () => 'capture.png' };
    const report = await runDryRunOnPage(page, map, { answerSetId: 'dummy', postingKey: 'test|1', answers: [{ questionKey: 's1:r1:f1', entryKey: 'first', value: 'https://example.test/one' }, { questionKey: 's1:r1:f1', entryKey: 'second', value: 'https://example.test/two' }] }, store);
    expect(report).toMatchObject({ status: 'blocked', error: 'fill_link_input_ambiguous', sections: [{ status: 'blocked', filledKeys: ['s1:r1:f1'], failure: { questionKey: 's1:r1:f1', controlType: 'url', stage: 'locate' } }] });
  });

  it('resolves company_email via --client when TEST_EMAIL is unset, and lets TEST_EMAIL override', async () => {
    const clientMode = await resolveFillIdentity(
      ['--client', 'AWL-TEST-1'],
      { ORACLE_TEST_SURNAME: 'ScannerSurname' },
      async id => (id === 'AWL-TEST-1' ? { company_email: 'client@company.test', last_name: 'Morgan' } : null)
    );
    expect(clientMode).toEqual({ email: 'client@company.test', surname: 'Morgan' });

    const testMode = await resolveFillIdentity(
      ['--client', 'AWL-TEST-1'],
      { TEST_EMAIL: 'dummy@mailbox.test', ORACLE_TEST_SURNAME: 'Dummy' },
      async () => { throw new Error('should_not_query_db'); }
    );
    expect(testMode).toEqual({ email: 'dummy@mailbox.test', surname: 'Dummy' });

    await expect(resolveFillIdentity([], {})).rejects.toThrow('missing_test_email');
  });

  it('forwards humanPace to dryRunFillCurrentSection and advances cleanly', async () => {
    await page.setContent('<main><h2>Identity</h2><label for="first">First Name</label><input id="first" name="first" type="text" required><button id="next">Next</button></main>');
    await page.evaluate(() => document.querySelector('#next')?.addEventListener('click', () => { document.querySelector('main')!.innerHTML = '<h2>Experience</h2><label for="role">Role</label><input id="role" name="role" type="text" required><button id="submit">Submit Application</button>'; }));
    const store = { resolveFile: async () => { throw new Error('unused'); }, saveCapture: async () => 'capture.png' };
    const report = await runDryRunOnPage(page, scanMap, { answerSetId: 'dummy', postingKey: 'test|1', answers: [{ questionKey: 's1:f1', value: 'Ana' }, { questionKey: 's2:f1', value: 'Dev' }] }, store, { humanPace: true, sectionWaitMs: 50 });
    expect(report.status).toBe('submit_visible');
    expect(await page.locator('[name="role"]').inputValue()).toBe('Dev');
  });

  it('parses all 3 fill CLI modes (--answer-set, --client + --job-key|--url, --range)', () => {
    const originalDryFill = process.env.DRY_FILL;
    process.env.DRY_FILL = 'true';
    expect(() => parseFillCliArgs(['--client', 'AWL-1', '--job-key', 'job_413', '--submit'])).toThrow('submission_disabled_by_dry_fill');
    expect(parseFillCliArgs(['--answer-set', 'as-1', '--url', 'https://a.example/job/1'])).toEqual({
      mode: 'answer_set',
      answerSetId: 'as-1',
      url: 'https://a.example/job/1',
      clientId: undefined,
      jobKey: undefined,
      range: undefined,
      workers: 1,
      headed: false,
      force: false,
      dryRun: false,
      submit: false,
      dashboardRunId: undefined,
    });

    expect(parseFillCliArgs(['--client', 'AWL-1', '--job-key', 'job_413', '--headed'])).toEqual({
      mode: 'client_job',
      answerSetId: undefined,
      url: undefined,
      clientId: 'AWL-1',
      jobKey: 'job_413',
      range: undefined,
      workers: 1,
      headed: true,
      force: false,
      dryRun: false,
      submit: false,
      dashboardRunId: undefined,
    });

    expect(parseFillCliArgs(['--range', 'job_410..job_415', '--dry-run', '--force'])).toEqual({
      mode: 'range',
      answerSetId: undefined,
      url: undefined,
      clientId: undefined,
      jobKey: undefined,
      range: 'job_410..job_415',
      workers: 3,
      headed: false,
      force: true,
      dryRun: true,
      submit: false,
      dashboardRunId: undefined,
    });

    expect(() => parseFillCliArgs(['--headed'])).toThrow('usage_fill_target_required');
    process.env.DRY_FILL = 'false';
    expect(parseFillCliArgs(['--client', 'AWL-1', '--job-key', 'job_413', '--submit']).submit).toBe(true);
    expect(() => parseFillCliArgs(['--range', 'job_410..job_415', '--submit'])).toThrow('live_submission_requires_single_pair');
    expect(() => parseFillCliArgs(['--client', 'AWL-1', '--job-key', 'job_413'])).toThrow('live_submission_requires_single_pair');
    if (originalDryFill === undefined) delete process.env.DRY_FILL;
    else process.env.DRY_FILL = originalDryFill;
  });

  it('logs and classifies a submitted application after the requested pauses', async () => {
    const originalDryFill = process.env.DRY_FILL;
    process.env.DRY_FILL = 'false';
    try {
      await page.setContent('<main><h2>Identity</h2><label for="first">First Name</label><input id="first" name="first" type="text"><button id="submit">Submit Application</button></main>');
      await page.evaluate(() => document.querySelector('#submit')?.addEventListener('click', () => { document.querySelector('main')!.innerHTML = '<h2>Application submitted</h2>'; }));
      const events: string[] = [];
      const delays: number[] = [];
      const store = { resolveFile: async () => { throw new Error('unused'); }, saveCapture: async () => { events.push('capture'); return `capture-${events.length}.png`; } };
      const report = await runDryRunOnPage(page, { sections: [{ ...scanMap.sections[0], fields: [], sectionTitle: 'Identity' }] }, { answerSetId: 'dummy', postingKey: 'test|1', answers: [] }, store, {
        submit: true,
        wait: async ms => { delays.push(ms); },
        onSubmissionStarted: async () => { events.push('started'); return 'attempt-1'; },
        onSubmissionClicked: async () => { events.push('clicked'); },
        onSubmissionFinished: async result => { events.push(`finished:${result.outcome}`); },
      });
      expect(report).toMatchObject({ status: 'submitted_confirmed', submission: { outcome: 'confirmed', reasonCode: null } });
      expect(delays).toEqual([5000, 10000]);
      expect(events).toEqual(['capture', 'started', 'clicked', 'capture', 'finished:success']);
    } finally {
      if (originalDryFill === undefined) delete process.env.DRY_FILL;
      else process.env.DRY_FILL = originalDryFill;
    }
  });

  it('keeps Submit untouched whenever DRY_FILL is true', async () => {
    const originalDryFill = process.env.DRY_FILL;
    process.env.DRY_FILL = 'true';
    try {
      await page.setContent('<main><h2>Identity</h2><button id="submit">Submit</button></main>');
      await page.evaluate(() => document.querySelector('#submit')?.addEventListener('click', () => { (window as unknown as {submitted?:boolean}).submitted = true; }));
      const store = { resolveFile: async () => { throw new Error('unused'); }, saveCapture: async () => 'capture.png' };
      const report = await runDryRunOnPage(page, { sections: [{ key: 's1', sectionTitle: 'Identity', fields: [], conditionalBranches: [], repeatableGroups: [] }] }, { answerSetId: 'dummy', postingKey: 'test|1', answers: [] }, store, { submit: true });
      expect(report.status).toBe('submit_visible');
      expect(report.submission).toBeUndefined();
      expect(await page.evaluate(() => (window as unknown as {submitted?:boolean}).submitted)).toBeUndefined();
    } finally {
      if (originalDryFill === undefined) delete process.env.DRY_FILL;
      else process.env.DRY_FILL = originalDryFill;
    }
  });

  it('refuses live Submit without durable lifecycle callbacks', async () => {
    const originalDryFill = process.env.DRY_FILL;
    process.env.DRY_FILL = 'false';
    try {
      await page.setContent('<main><h2>Identity</h2><button id="submit">Submit</button></main>');
      await page.evaluate(() => document.querySelector('#submit')?.addEventListener('click', () => { (window as unknown as {submitted?:boolean}).submitted = true; }));
      const store = { resolveFile: async () => { throw new Error('unused'); }, saveCapture: async () => 'capture.png' };
      const report = await runDryRunOnPage(page, { sections: [{ key: 's1', sectionTitle: 'Identity', fields: [], conditionalBranches: [], repeatableGroups: [] }] }, { answerSetId: 'dummy', postingKey: 'test|1', answers: [] }, store, { submit: true, wait: async () => {} });
      expect(report).toMatchObject({ status: 'blocked', error: 'submission_log_unavailable' });
      expect(await page.evaluate(() => (window as unknown as {submitted?:boolean}).submitted)).toBeUndefined();
    } finally {
      if (originalDryFill === undefined) delete process.env.DRY_FILL;
      else process.env.DRY_FILL = originalDryFill;
    }
  });

  it('refuses live Submit before the final section or with multiple visible controls', async () => {
    const originalDryFill = process.env.DRY_FILL;
    process.env.DRY_FILL = 'false';
    try {
      const store = { resolveFile: async () => { throw new Error('unused'); }, saveCapture: async () => 'capture.png' };
      const hooks = { wait: async () => {}, onSubmissionStarted: async () => 'attempt-1', onSubmissionClicked: async () => {}, onSubmissionFinished: async () => {} };
      await page.setContent('<main><h2>Identity</h2><button id="submit">Submit</button><button id="next">Next</button></main>');
      await page.evaluate(() => document.querySelector('#submit')?.addEventListener('click', () => { (window as unknown as {submitted?:boolean}).submitted = true; }));
      const early = await runDryRunOnPage(page, { sections: [{ key: 's1', sectionTitle: 'Identity', fields: [], conditionalBranches: [], repeatableGroups: [] }, { key: 's2', sectionTitle: 'Last', fields: [], conditionalBranches: [], repeatableGroups: [] }] }, { answerSetId: 'dummy', postingKey: 'test|1', answers: [] }, store, { submit: true, ...hooks });
      expect(early).toMatchObject({ status: 'blocked', error: 'submission_form_mismatch' });
      expect(await page.evaluate(() => (window as unknown as {submitted?:boolean}).submitted)).toBeUndefined();

      await page.setContent('<main><h2>Last</h2><button>Submit</button><button>Submit</button></main>');
      const duplicate = await runDryRunOnPage(page, { sections: [{ key: 's1', sectionTitle: 'Last', fields: [], conditionalBranches: [], repeatableGroups: [] }] }, { answerSetId: 'dummy', postingKey: 'test|1', answers: [] }, store, { submit: true, ...hooks });
      expect(duplicate).toMatchObject({ status: 'blocked', error: 'submission_form_mismatch' });
    } finally {
      if (originalDryFill === undefined) delete process.env.DRY_FILL;
      else process.env.DRY_FILL = originalDryFill;
    }
  });

  it('marks a clear Oracle rejection as failed and ambiguous feedback as unknown', async () => {
    const originalDryFill = process.env.DRY_FILL;
    process.env.DRY_FILL = 'false';
    try {
      const store = { resolveFile: async () => { throw new Error('unused'); }, saveCapture: async () => 'capture.png' };
      await page.setContent('<main><h2>Identity</h2><button id="submit">Submit</button></main>');
      await page.evaluate(() => document.querySelector('#submit')?.addEventListener('click', () => { document.querySelector('main')!.innerHTML = '<p>Unable to submit your application</p>'; }));
      const hooks = { submit: true, wait: async () => {}, onSubmissionStarted: async () => 'attempt-1', onSubmissionClicked: async () => {}, onSubmissionFinished: async () => {} };
      const rejected = await runDryRunOnPage(page, { sections: [{ key: 's1', sectionTitle: 'Identity', fields: [], conditionalBranches: [], repeatableGroups: [] }] }, { answerSetId: 'dummy', postingKey: 'test|1', answers: [] }, store, hooks);
      expect(rejected).toMatchObject({ status: 'submission_failed', submission: { outcome: 'failed', reasonCode: 'oracle_submission_rejected' } });

      await page.setContent('<main><h2>Identity</h2><button id="submit">Submit</button></main>');
      await page.locator('#submit').evaluate(button => button.addEventListener('click', () => {}));
      const uncertain = await runDryRunOnPage(page, { sections: [{ key: 's1', sectionTitle: 'Identity', fields: [], conditionalBranches: [], repeatableGroups: [] }] }, { answerSetId: 'dummy', postingKey: 'test|1', answers: [] }, store, hooks);
      expect(uncertain).toMatchObject({ status: 'submission_unknown', submission: { outcome: 'unknown', reasonCode: 'confirmation_not_detected' } });
    } finally {
      if (originalDryFill === undefined) delete process.env.DRY_FILL;
      else process.env.DRY_FILL = originalDryFill;
    }
  });

  it('does not click when the run is cancelled during the pre-submit pause', async () => {
    const originalDryFill = process.env.DRY_FILL;
    process.env.DRY_FILL = 'false';
    try {
      await page.setContent('<main><h2>Identity</h2><button id="submit">Submit</button></main>');
      await page.evaluate(() => document.querySelector('#submit')?.addEventListener('click', () => { (window as unknown as {submitted?:boolean}).submitted = true; }));
      let aborted = false;
      const store = { resolveFile: async () => { throw new Error('unused'); }, saveCapture: async () => 'capture.png' };
      const hooks = { submit: true, shouldAbort: () => aborted, wait: async () => { aborted = true; }, onSubmissionStarted: async () => 'attempt-1', onSubmissionClicked: async () => {}, onSubmissionFinished: async () => {} };
      const report = await runDryRunOnPage(page, { sections: [{ key: 's1', sectionTitle: 'Identity', fields: [], conditionalBranches: [], repeatableGroups: [] }] }, { answerSetId: 'dummy', postingKey: 'test|1', answers: [] }, store, hooks);
      expect(report).toMatchObject({ status: 'submission_unknown', submission: { reasonCode: 'submission_aborted_before_click' } });
      expect(await page.evaluate(() => (window as unknown as {submitted?:boolean}).submitted)).toBeUndefined();
    } finally {
      if (originalDryFill === undefined) delete process.env.DRY_FILL;
      else process.env.DRY_FILL = originalDryFill;
    }
  });

  it('prepareFileAnswers downloads into store.directory so resolveFile succeeds', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fill-prep-'));
    try {
      const store = createTestAnswerStore({ directory: dir, scanDirectory: join(process.cwd(), '.diagnostics', 'scans') });
      const mockFetch = async () => new Response('%PDF-1.4\nsynthetic', { status: 200, headers: { 'content-type': 'application/pdf' } });
      const prepared = await prepareFileAnswers(
        [{ questionKey: 's1:f32', value: { sourceUrl: 'https://bucket.s3.us-east-1.amazonaws.com/resume.pdf' } }],
        store.directory,
        mockFetch as unknown as typeof fetch
      );
      expect(prepared).toHaveLength(1);
      const resolved = await store.resolveFile(prepared[0].value.fileRef);
      expect(resolved.filename).toBe('resume.pdf');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('allows --dashboard-run-id in dry-run fill mode when DRY_FILL=true', () => {
    const originalDryFill = process.env.DRY_FILL;
    process.env.DRY_FILL = 'true';
    try {
      const parsed = parseFillCliArgs([
        '--client', 'AW-101',
        '--job-key', 'job_410',
        '--dashboard-run-id', '11111111-1111-4111-8111-111111111111',
      ]);
      expect(parsed).toMatchObject({
        mode: 'client_job',
        clientId: 'AW-101',
        jobKey: 'job_410',
        submit: false,
        dashboardRunId: '11111111-1111-4111-8111-111111111111',
      });
    } finally {
      if (originalDryFill === undefined) delete process.env.DRY_FILL;
      else process.env.DRY_FILL = originalDryFill;
    }
  });

  it('maps each client ID to a sanitized per-client storageState JSON path', () => {
    expect(clientStorageStatePath('AW-101', '/repo')).toBe(join('/repo', '.diagnostics', 'profiles', 'clients', 'AW-101.json'));
    expect(clientStorageStatePath('../evil/id', '/repo')).toBe(join('/repo', '.diagnostics', 'profiles', 'clients', '___evil_id.json'));
  });
});

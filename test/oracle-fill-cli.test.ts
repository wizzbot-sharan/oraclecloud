// Status: DRAFT
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { runDryRunOnPage, resolveFillIdentity, parseFillCliArgs, prepareFileAnswers } from '../scripts/oracle-fill-cli.mjs';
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
    const store = { resolveFile: async () => { throw new Error('unused'); }, saveCapture: async () => 'capture.png' };
    const report = await runDryRunOnPage(page, scanMap, { answerSetId: 'dummy', postingKey: 'test|1', answers: [{ questionKey: 's1:f1', value: 'Private answer' }] }, store);
    expect(report).toMatchObject({ status: 'blocked', error: 'fill_actionability', sections: [{ status: 'blocked', failure: { questionKey: 's1:f1', stage: 'write', controlType: 'text' } }] });
    expect(JSON.stringify(report)).not.toContain('Private answer');
    expect(JSON.stringify(report)).not.toContain('locator.fill');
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
      {},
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
    });

    expect(() => parseFillCliArgs(['--headed'])).toThrow('usage_fill_target_required');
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
});

// Status: DRAFT
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, readdir, rm, stat, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTestAnswerStore, postingKeyFromUrl } from '../src/oracle/test-answer-store.mjs';
import { downloadTestFile } from '../src/oracle/test-file-download.mjs';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'oracle-answer-test-'));
  roots.push(root);
  const scanDirectory = join(root, 'scans');
  await mkdir(scanDirectory);
  const scanFile = 'tenant-123-form-map.json';
  await writeFile(join(scanDirectory, scanFile), JSON.stringify({ schemaVersion: 2, url: 'https://tenant.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/123/apply/section/1', sections: [{ key: 's1', sectionTitle: 'Application', fields: [{ key: 's1:f1', label: 'First Name', type: 'text', context: { sectionTitle: 'Application', heading: 'Identity' } }, { key: 's1:f2', label: 'Resume', type: 'file', context: { sectionTitle: 'Application', heading: 'Identity' } }], conditionalBranches: [], repeatableGroups: [] }] }));
  return { root, scanDirectory, scanFile, directory: join(root, 'private') };
}

describe('private dummy answer store', () => {
  it('freezes a scan and binds an answer set to the test mailbox', async () => {
    const f = await fixture();
    const store = createTestAnswerStore({ directory: f.directory, scanDirectory: f.scanDirectory });
    const input = { testClientKey: 'test-client-1', testEmail: 'dummy@example.test', scanFile: f.scanFile, answers: [{ questionKey: 's1:f1', value: 'Dummy' }] };
    const first = await store.save(input);
    const second = await store.save(input);
    expect(first.answerSetId).not.toBe(second.answerSetId);
    const loaded = await store.load(first.answerSetId, { testEmail: 'dummy@example.test' });
    expect(loaded.answerSet.testClientKey).toBe('test-client-1');
    expect(loaded.answerSet.postingKey).toBe('tenant.fa.oraclecloud.com|123');
    expect(loaded.answerSet.answers).toEqual([{ questionKey: 's1:f1', value: 'Dummy' }]);
    expect(JSON.stringify(loaded.answerSet)).not.toContain('dummy@example.test');
    await writeFile(join(f.scanDirectory, f.scanFile), '{"replaced":true}');
    expect((await store.load(first.answerSetId, { testEmail: 'dummy@example.test' })).scanMap.sections[0].fields[0].label).toBe('First Name');
    await expect(store.load(first.answerSetId, { testEmail: 'other@example.test' })).rejects.toThrow('test_mailbox_mismatch');
    expect((await stat(f.directory)).mode & 0o777).toBe(0o700);
    const answerFile = join(f.directory, 'answer-sets', `${first.answerSetId}.json`);
    expect((await stat(answerFile)).mode & 0o777).toBe(0o600);
  });

  it('rejects traversal, duplicate answers, and modified frozen scans', async () => {
    const f = await fixture();
    const store = createTestAnswerStore({ directory: f.directory, scanDirectory: f.scanDirectory });
    const base = { testClientKey: 'test-client-1', testEmail: 'dummy@example.test', scanFile: f.scanFile, answers: [{ questionKey: 's1:f1', value: 'Dummy' }] };
    await expect(store.save({ ...base, scanFile: '../secret.json' })).rejects.toThrow('invalid_scan_file');
    await expect(store.save({ ...base, answers: [base.answers[0], base.answers[0]] })).rejects.toThrow('duplicate_answer');
    const { answerSetId } = await store.save(base);
    const snapshot = (await readdir(join(f.directory, 'snapshots')))[0];
    await writeFile(join(f.directory, 'snapshots', snapshot!), '{"modified":true}');
    await expect(store.load(answerSetId, { testEmail: base.testEmail })).rejects.toThrow('scan_hash_mismatch');
  });

  it('saves separate inline link entries under one scanned question key', async () => {
    const f = await fixture();
    const map = JSON.parse(await readFile(join(f.scanDirectory, f.scanFile), 'utf8'));
    map.sections[0].repeatableGroups = [{ key: 's1:r1', containerType: 'inline-links', subFields: [{ key: 's1:r1:f1', type: 'url', label: 'Link URL' }] }];
    await writeFile(join(f.scanDirectory, f.scanFile), JSON.stringify(map));
    const store = createTestAnswerStore({ directory: f.directory, scanDirectory: f.scanDirectory });
    const answers = [{ questionKey: 's1:r1:f1', entryKey: 'first', value: 'https://example.test/one' }, { questionKey: 's1:r1:f1', entryKey: 'second', value: 'https://example.test/two' }];
    const { answerSetId } = await store.save({ testClientKey: 'test-client-1', testEmail: 'dummy@example.test', scanFile: f.scanFile, answers });
    expect((await store.load(answerSetId, { testEmail: 'dummy@example.test' })).answerSet.answers).toEqual(answers);
  });

  it('downloads a dummy S3 PDF and stores only an opaque file reference', async () => {
    const f = await fixture();
    const signedUrl = 'https://bucket.s3.us-east-1.amazonaws.com/resume.pdf?X-Amz-Signature=secret';
    const fetchImpl = async (_url: string, options: { redirect: string }) => {
      expect(options.redirect).toBe('manual');
      return new Response('%PDF-1.4\nsynthetic', { status: 200, headers: { 'content-type': 'application/pdf' } });
    };
    const store = createTestAnswerStore({ directory: f.directory, scanDirectory: f.scanDirectory, fetchImpl: fetchImpl as typeof fetch });
    const { answerSetId } = await store.save({ testClientKey: 'test-client-1', testEmail: 'dummy@example.test', scanFile: f.scanFile, answers: [{ questionKey: 's1:f2', value: { sourceUrl: signedUrl } }] });
    const { answerSet } = await store.load(answerSetId, { testEmail: 'dummy@example.test' });
    const raw = await readFile(join(f.directory, 'answer-sets', `${answerSetId}.json`), 'utf8');
    expect(raw).not.toContain('X-Amz-Signature');
    expect(raw).not.toContain(signedUrl);
    expect(answerSet.answers[0].value.fileRef).toMatch(/^[0-9a-f-]{36}$/);
    const local = await store.resolveFile(answerSet.answers[0].value.fileRef);
    expect(local.filename).toBe('resume.pdf');
    expect((await readFile(local.path, 'utf8')).startsWith('%PDF-')).toBe(true);
  });

  it('rejects unsafe file URLs and redirects without printing them', async () => {
    const f = await fixture();
    await expect(downloadTestFile('https://127.0.0.1/resume.pdf?token=secret', f.directory, async () => { throw new Error('should_not_fetch'); })).rejects.toThrow('invalid_file_source');
    await expect(downloadTestFile('https://bucket.s3.us-east-1.amazonaws.com/resume.pdf?token=secret', f.directory, async () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/' } }))).rejects.toThrow('file_download_failed');
  });

  it('accepts string[] for multi-select and 2-part { month, year } for 2-part datepicker', async () => {
    const f = await fixture();
    const map = JSON.parse(await readFile(join(f.scanDirectory, f.scanFile), 'utf8'));
    map.sections[0].fields.push(
      { key: 's1:f3', label: 'Certifications', type: 'select', multiple: true, options: ['CPA', 'CFA', 'None'] },
      { key: 's1:f4', label: 'Start Date', type: 'datepicker', parts: [{ part: 'month' }, { part: 'year' }] }
    );
    await writeFile(join(f.scanDirectory, f.scanFile), JSON.stringify(map));
    const store = createTestAnswerStore({ directory: f.directory, scanDirectory: f.scanDirectory });
    const answers = [
      { questionKey: 's1:f3', value: ['CPA', 'CFA'] },
      { questionKey: 's1:f4', value: { month: '03', year: '2021' } }
    ];
    const { answerSetId } = await store.save({ testClientKey: 'test-client-1', testEmail: 'dummy@example.test', scanFile: f.scanFile, answers });
    expect((await store.load(answerSetId, { testEmail: 'dummy@example.test' })).answerSet.answers).toEqual(answers);
  });

  it('allows non-empty string outside 500-option truncated select list while rejecting empty or <500 out-of-list values', async () => {
    const f = await fixture();
    const map = JSON.parse(await readFile(join(f.scanDirectory, f.scanFile), 'utf8'));
    map.sections[0].fields.push(
      { key: 's1:f5', label: 'School', type: 'select', options: Array.from({ length: 500 }, (_, i) => `Opt ${i}`) },
      { key: 's1:f6', label: 'Degree', type: 'select', options: ["Bachelor's Degree", "Master's Degree"] }
    );
    await writeFile(join(f.scanDirectory, f.scanFile), JSON.stringify(map));
    const store = createTestAnswerStore({ directory: f.directory, scanDirectory: f.scanDirectory });

    const { answerSetId } = await store.save({
      testClientKey: 'test-client-1',
      testEmail: 'dummy@example.test',
      scanFile: f.scanFile,
      answers: [{ questionKey: 's1:f5', value: 'University of Texas' }]
    });
    expect((await store.load(answerSetId, { testEmail: 'dummy@example.test' })).answerSet.answers).toEqual([
      { questionKey: 's1:f5', value: 'University of Texas' }
    ]);

    await expect(store.save({
      testClientKey: 'test-client-1',
      testEmail: 'dummy@example.test',
      scanFile: f.scanFile,
      answers: [{ questionKey: 's1:f5', value: '   ' }]
    })).rejects.toThrow('invalid_choice');

    await expect(store.save({
      testClientKey: 'test-client-1',
      testEmail: 'dummy@example.test',
      scanFile: f.scanFile,
      answers: [{ questionKey: 's1:f6', value: 'Not In List' }]
    })).rejects.toThrow('invalid_choice');
  });

  it('extracts alphanumeric requisition IDs in postingKeyFromUrl', () => {
    expect(postingKeyFromUrl('https://fa-etqd-saasfaprod1.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/requisitions/preview/PF2026000273')).toBe(
      'fa-etqd-saasfaprod1.fa.ocs.oraclecloud.com|PF2026000273'
    );
    expect(postingKeyFromUrl('https://tenant.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/REQ-123_A/apply/section/1')).toBe(
      'tenant.fa.us2.oraclecloud.com|REQ-123_A'
    );
    expect(() => postingKeyFromUrl('http://tenant.fa.us2.oraclecloud.com/job/123')).toThrow('invalid_posting_url');
  });
});

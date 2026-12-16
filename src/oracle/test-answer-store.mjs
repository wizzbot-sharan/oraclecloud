// Status: DRAFT
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, chmod } from 'node:fs/promises';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { URL } from 'node:url';
import { downloadTestFile } from './test-file-download.mjs';

/** @param {string} value */
const sha256 = value => createHash('sha256').update(value).digest('hex');
export const defaultTestStoreDirectory = join(tmpdir(), `oraclecloud-test-store-${process.getuid?.() ?? 'local'}`);

/** @param {string} url */
export function postingKeyFromUrl(url) {
  const parsed = new URL(url);
  const id = parsed.pathname.match(/\/job\/([A-Za-z0-9_-]+)(?:\/|$)/)?.[1] || parsed.pathname.match(/\/requisitions\/preview\/([A-Za-z0-9_-]+)(?:\/|$)/)?.[1];
  if (!id || !/^https:$/.test(parsed.protocol)) throw new Error('invalid_posting_url');
  return `${parsed.hostname.toLowerCase()}|${id}`;
}

/** @param {string} path @param {string} data */
async function writePrivate(path, data) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  const file = await open(temporary, 'wx', 0o600);
  try { await file.writeFile(data); } finally { await file.close(); }
  await rename(temporary, path);
  await chmod(path, 0o600);
}

/** @param {any} scanMap */
function validQuestionKeys(scanMap) {
  const keys = new Map();
  for (const section of scanMap.sections || []) {
    for (const field of section.fields || []) if (field.key) keys.set(field.key, { field, repeater: false });
    for (const branch of section.conditionalBranches || []) for (const field of branch.revealedFields || []) if (field.key) keys.set(field.key, { field, repeater: false });
    for (const group of section.repeatableGroups || []) for (const field of group.subFields || []) if (field.key) keys.set(field.key, { field, repeater: true });
  }
  return keys;
}

/**
 * Private, disposable store for dummy answers; never use for real clients.
 * @param {{directory?:string,scanDirectory:string,fetchImpl?:typeof fetch}} options
 */
export function createTestAnswerStore(options) {
  const directory = resolve(options.directory || process.env.ARTIFACT_DIR || defaultTestStoreDirectory);
  const scanDirectory = resolve(options.scanDirectory);
  const rel = relative(process.cwd(), directory);
  if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) throw new Error('test_store_inside_repo');

  async function prepare() {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await chmod(directory, 0o700);
    for (const sub of ['snapshots', 'answer-sets', 'files', 'captures', 'reports']) {
      await mkdir(join(directory, sub), { recursive: true, mode: 0o700 });
      await chmod(join(directory, sub), 0o700);
    }
  }

  /** @param {{testClientKey:string,testEmail:string,scanFile:string,answers:any[]}} input */
  async function save(input) {
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(input.testClientKey || '')) throw new Error('invalid_test_client');
    if (!input.testEmail || !input.testEmail.includes('@')) throw new Error('missing_test_email');
    if (!/^[a-zA-Z0-9_-]+-form-map\.json$/.test(input.scanFile || '') || basename(input.scanFile) !== input.scanFile) throw new Error('invalid_scan_file');
    const bytes = await readFile(join(scanDirectory, input.scanFile), 'utf8').catch(() => { throw new Error('scan_file_missing'); });
    const scanMap = JSON.parse(bytes);
    if (scanMap.schemaVersion !== 2 || !Array.isArray(scanMap.sections)) throw new Error('legacy_scan');
    const allowed = validQuestionKeys(scanMap);
    const seen = new Set();
    if (!Array.isArray(input.answers)) throw new Error('invalid_answers');
    for (const answer of input.answers) {
      const definition = allowed.get(answer.questionKey);
      if (!definition) throw new Error('unknown_question');
      if (answer.entryKey && !/^[a-zA-Z0-9_-]{1,64}$/.test(answer.entryKey)) throw new Error('invalid_entry_key');
      if (Boolean(answer.entryKey) !== definition.repeater) throw new Error('invalid_entry_key');
      const identity = `${answer.entryKey || ''}:${answer.questionKey}`;
      if (seen.has(identity)) throw new Error('duplicate_answer');
      seen.add(identity);
      if (answer.value === undefined || answer.value === null) throw new Error('invalid_answer_value');
      const { field } = definition;
      const value = answer.value;
      const isMultiSelect = field.type === 'select' && Boolean(field.multiple);
      const isTruncatedSelect = field.type === 'select' && Array.isArray(field.options) && field.options.length >= 500;
      if ((['radio', 'radio_pills'].includes(field.type) || (field.type === 'select' && !isMultiSelect)) && (typeof value !== 'string' || !value.trim() || (!isTruncatedSelect && field.options?.length && !field.options.includes(value)))) throw new Error('invalid_choice');
      if (['radio', 'radio_pills'].includes(field.type) && !field.options?.length) throw new Error('invalid_choice');
      if (field.type === 'checkbox' && typeof value !== 'boolean') throw new Error('invalid_answer_value');
      if ((field.type === 'checkbox_group' || isMultiSelect) && (!Array.isArray(value) || value.length === 0 || !value.every(choice => typeof choice === 'string' && choice.trim() && (isTruncatedSelect || !field.options?.length || field.options.includes(choice))) || new Set(value).size !== value.length)) throw new Error('invalid_choice');
      if (field.type === 'phone' && (!value || typeof value !== 'object' || typeof value.country !== 'string' || typeof value.number !== 'string' || !value.country.trim() || !value.number.trim())) throw new Error('invalid_answer_value');
      if (field.type === 'datepicker') {
        const expectedParts = Array.isArray(field.parts) && field.parts.length > 0 ? field.parts.map((/** @type {any} */ p) => p.part).filter(Boolean) : ['month', 'day', 'year'];
        if (!value || typeof value !== 'object' || !expectedParts.every((/** @type {string} */ part) => typeof value[part] === 'string' && value[part].trim())) throw new Error('invalid_answer_value');
      }
      if (field.type === 'file' && (typeof value?.sourceUrl !== 'string')) throw new Error('invalid_file_source');
      if (!['radio', 'radio_pills', 'select', 'checkbox', 'checkbox_group', 'phone', 'datepicker', 'file'].includes(field.type) && typeof value !== 'string') throw new Error('invalid_answer_value');
    }
    await prepare();
    const storedAnswers = [];
    for (const answer of input.answers) {
      const field = allowed.get(answer.questionKey).field;
      if (field.type === 'file') {
        if (typeof answer.value?.sourceUrl !== 'string') throw new Error('invalid_file_source');
        const downloaded = await downloadTestFile(answer.value.sourceUrl, directory, options.fetchImpl);
        storedAnswers.push({ questionKey: answer.questionKey, value: { fileRef: downloaded.fileRef } });
      } else {
        if (answer.value && typeof answer.value === 'object' && 'sourceUrl' in answer.value) throw new Error('invalid_answer_value');
        storedAnswers.push({ ...answer });
      }
    }
    const scanHash = sha256(bytes);
    const scanSnapshotRef = `${scanHash}.json`;
    const snapshotPath = join(directory, 'snapshots', scanSnapshotRef);
    try { await readFile(snapshotPath); } catch { await writePrivate(snapshotPath, bytes); }
    const answerSetId = randomUUID();
    const answerSet = {
      formatVersion: 1,
      answerSetId,
      testClientKey: input.testClientKey,
      testMailboxFingerprint: sha256(input.testEmail.trim().toLowerCase()),
      postingKey: postingKeyFromUrl(scanMap.url),
      scanSnapshotRef,
      scanHash,
      savedAt: new Date().toISOString(),
      answers: storedAnswers,
    };
    await writePrivate(join(directory, 'answer-sets', `${answerSetId}.json`), JSON.stringify(answerSet));
    return { answerSetId };
  }

  /** @param {string} answerSetId @param {{testEmail:string}} identity */
  async function load(answerSetId, identity) {
    if (!/^[0-9a-f-]{36}$/.test(answerSetId || '')) throw new Error('invalid_answer_set_id');
    const answerSet = JSON.parse(await readFile(join(directory, 'answer-sets', `${answerSetId}.json`), 'utf8').catch(() => { throw new Error('answer_set_missing'); }));
    if (answerSet.testMailboxFingerprint !== sha256((identity.testEmail || '').trim().toLowerCase())) throw new Error('test_mailbox_mismatch');
    const snapshot = await readFile(join(directory, 'snapshots', answerSet.scanSnapshotRef), 'utf8').catch(() => { throw new Error('scan_snapshot_missing'); });
    if (sha256(snapshot) !== answerSet.scanHash) throw new Error('scan_hash_mismatch');
    const scanMap = JSON.parse(snapshot);
    if (postingKeyFromUrl(scanMap.url) !== answerSet.postingKey) throw new Error('posting_mismatch');
    return { answerSet, scanMap };
  }

  /** @param {string} fileRef */
  async function resolveFile(fileRef) {
    if (!/^[0-9a-f-]{36}$/.test(fileRef || '')) throw new Error('invalid_file_ref');
    const metadata = JSON.parse(await readFile(join(directory, 'files', `${fileRef}.json`), 'utf8').catch(() => { throw new Error('file_ref_missing'); }));
    if (!['pdf', 'docx'].includes(metadata.extension)) throw new Error('invalid_file_ref');
    return { path: join(directory, 'files', `${fileRef}.${metadata.extension}`), filename: metadata.filename, mimeType: metadata.mimeType };
  }

  /** @param {import('playwright').Page} page */
  async function saveCapture(page) {
    await prepare();
    const file = `${randomUUID()}.png`;
    await page.screenshot({ path: join(directory, 'captures', file), fullPage: true });
    await chmod(join(directory, 'captures', file), 0o600);
    return file;
  }

  /** @param {any} report */
  async function saveReport(report) {
    await prepare();
    const file = `${randomUUID()}.json`;
    await writePrivate(join(directory, 'reports', file), JSON.stringify(report, null, 2));
    return file;
  }

  return { save, load, resolveFile, saveCapture, saveReport, directory };
}

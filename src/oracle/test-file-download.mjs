// Status: DRAFT
import { randomUUID } from 'node:crypto';
import { mkdir, open, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { URL } from 'node:url';
import { Buffer } from 'node:buffer';
/** @type {typeof globalThis.fetch} */
const fetch = globalThis.fetch;

const MAX_BYTES = 10 * 1024 * 1024;
const S3_HOST = /^(?:[a-z0-9.-]+\.)?s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com$/;

/**
 * Download one dummy PDF/DOCX from an HTTPS S3 object URL without retaining the URL.
 * @param {string} sourceUrl
 * @param {string} directory
 * @param {typeof fetch} [fetchImpl]
 */
export async function downloadTestFile(sourceUrl, directory, fetchImpl = fetch) {
  let parsed;
  try { parsed = new URL(sourceUrl); } catch { throw new Error('invalid_file_source'); }
  if (parsed.protocol !== 'https:' || !S3_HOST.test(parsed.hostname.toLowerCase())) throw new Error('invalid_file_source');
  let filename;
  try { filename = basename(decodeURIComponent(parsed.pathname)); } catch { throw new Error('invalid_file_source'); }
  if (!/^[a-zA-Z0-9._-]{1,120}\.(pdf|docx)$/i.test(filename)) throw new Error('unsupported_file_type');
  const extension = filename.split('.').at(-1)?.toLowerCase();
  let response;
  try { response = await fetchImpl(sourceUrl, { redirect: 'manual' }); } catch { throw new Error('file_download_failed'); }
  if (!response.ok || response.redirected || response.status >= 300) throw new Error('file_download_failed');
  const declared = Number(response.headers.get('content-length') || 0);
  if (declared > MAX_BYTES) throw new Error('file_too_large');
  const reader = response.body?.getReader();
  if (!reader) throw new Error('file_download_failed');
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) { await reader.cancel(); throw new Error('file_too_large'); }
    chunks.push(Buffer.from(value));
  }
  const bytes = Buffer.concat(chunks);
  const isPdf = extension === 'pdf' && bytes.subarray(0, 5).toString() === '%PDF-';
  const isDocx = extension === 'docx' && bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  if (!isPdf && !isDocx) throw new Error('unsupported_file_type');
  const fileRef = randomUUID();
  const files = join(directory, 'files');
  await mkdir(files, { recursive: true, mode: 0o700 });
  const path = join(files, `${fileRef}.${extension}`);
  const file = await open(path, 'wx', 0o600);
  try { await file.writeFile(bytes); } finally { await file.close(); }
  const mimeType = isPdf ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  await writeFile(join(files, `${fileRef}.json`), JSON.stringify({ filename, mimeType, extension }), { mode: 0o600, flag: 'wx' });
  return { fileRef, filename, mimeType, path };
}

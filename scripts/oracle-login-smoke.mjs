// Status: DRAFT
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { loginPhase } from '../src/oracle/login-phase.mjs';

try {
  process.loadEnvFile('.env');
} catch {
  // .env absent or already provided in shell
}

const email = process.env.TEST_EMAIL || process.env.ORACLE_TEST_EMAIL;
const surname = process.env.ORACLE_TEST_SURNAME;

/** @typedef {{url:string, senderDomain:string}} TaskItem */

/** @param {string[]} args @returns {Promise<TaskItem[]>} */
async function parseArgs(args) {
  const items = [];
  const csvIndex = args.indexOf('--csv');
  const limitIndex = args.indexOf('--limit');
  const limit = limitIndex !== -1 && args[limitIndex + 1] ? Number.parseInt(args[limitIndex + 1] || '', 10) : undefined;

  if (csvIndex !== -1) {
    const csvPath = args[csvIndex + 1];
    if (!csvPath) throw new Error('missing_csv_path');
    const content = await readFile(csvPath, 'utf8');
    const lines = content.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    if (!lines.length) return [];

    let urlCol = 0;
    const headerRow = splitCsvLine(lines[0] || '');
    const detected = headerRow.findIndex(cell => /^(job_url|url|link)$/i.test(cell.trim()));
    const startIndex = detected !== -1 ? (urlCol = detected, 1) : 0;

    for (let i = startIndex; i < lines.length; i++) {
      const row = splitCsvLine(lines[i] || '');
      const rawUrl = (row[urlCol] || '').trim();
      if (!rawUrl || !rawUrl.startsWith('http')) continue;
      items.push({ url: rawUrl, senderDomain: '' });
      if (limit && items.length >= limit) break;
    }
    return items;
  }

  // Positional arguments: <url> [<senderDomain>] ...
  const positional = args.filter((arg, idx) => {
    if (arg === '--limit' || args[idx - 1] === '--limit') return false;
    return true;
  });

  for (let i = 0; i < positional.length; i += 2) {
    const url = positional[i] || '';
    const sender = positional[i + 1] === '-' ? '' : positional[i + 1] || '';
    items.push({ url, senderDomain: sender });
    if (limit && items.length >= limit) break;
  }
  return items;
}

/** @param {string} line */
function splitCsvLine(line) {
  const cells = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      inQuotes = !inQuotes;
    } else if (char === ',' && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  cells.push(current.trim());
  return cells;
}

const args = process.argv.slice(2);
/** @type {TaskItem[]} */
let tasks = [];
try {
  tasks = await parseArgs(args);
} catch (err) {
  console.error(`Invalid arguments: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 2;
}

if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !tasks.length) {
  if (process.exitCode !== 2) {
    console.error('Usage: TEST_EMAIL=<mailbox> node scripts/oracle-login-smoke.mjs --csv <file.csv> [--limit <n>]');
    console.error('   or: TEST_EMAIL=<mailbox> node scripts/oracle-login-smoke.mjs <Oracle URL> [<senderDomain or ->] [...]');
    process.exitCode = 2;
  }
} else {
  const captureDir = await mkdtemp(join(tmpdir(), 'oracle-login-'));
  const browser = await chromium.launch({ headless: true });
  try {
    for (let index = 0; index < tasks.length; index++) {
      const task = tasks[index];
      if (!task) continue;
      const { url, senderDomain } = task;
      const started = Date.now();
      let context;
      let page;
      try {
        const parsed = new globalThis.URL(url);
        if (parsed.protocol !== 'https:' || !parsed.hostname.endsWith('.oraclecloud.com') || (senderDomain && !/^[\w.-]+$/.test(senderDomain))) {
          throw new Error('invalid_input');
        }
        context = await browser.newContext({ storageState: { cookies: [], origins: [] }, permissions: [] });
        page = await context.newPage();
        await loginPhase({ page, url, email, senderDomain, surname });
        console.log(JSON.stringify({ posting: safeUrl(url), status: 'ready', page: safeUrl(page.url()), elapsedMs: Date.now() - started }));
      } catch (error) {
        const code = safeError(error);
        const screenshot = page ? await safeScreenshot(page, email, captureDir, index + 1) : undefined;
        console.log(JSON.stringify({ posting: safeUrl(url), status: 'paused', code, page: page && safeUrl(page.url()), screenshot, elapsedMs: Date.now() - started }));
      } finally {
        await context?.close();
      }
    }
  } finally {
    await browser.close();
  }
}

/** @param {string} raw */
function safeUrl(raw) {
  try {
    const url = new globalThis.URL(raw);
    return `${url.origin}${url.pathname}`;
  } catch {
    return 'invalid_url';
  }
}

/** @param {unknown} error */
function safeError(error) {
  const codes = new Set(['invalid_input', 'unknown_sender', 'unknown_consent', 'unknown_modal', 'unknown_otp_layout', 'email_validation', 'ambiguous_mail', 'ambiguous_code', 'missing_code', 'mail_api_error', 'otp_timeout', 'otp_rejected', 'surname_rejected', 'unknown_state', 'challenge', 'surname_required', 'unexpected_state']);
  return error instanceof Error && codes.has(error.message) ? error.message : 'browser_error';
}

/** @param {import('playwright').Page} page @param {string} email @param {string} directory @param {number} index */
async function safeScreenshot(page, email, directory, index) {
  const path = new globalThis.URL(page.url()).pathname;
  if (!path.endsWith('/apply/email') && !/\/job\/\d+$/.test(path)) return undefined;
  try {
    const mask = [page.locator('input, textarea, [contenteditable="true"]'), page.getByText(email, { exact: false })];
    const filename = join(directory, `posting-${index}.png`);
    await page.screenshot({ path: filename, mask, timeout: 5000 });
    return filename;
  } catch {
    return undefined;
  }
}

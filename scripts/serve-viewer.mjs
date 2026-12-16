// Status: DRAFT
import { Buffer } from 'node:buffer';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { URL } from 'node:url';
import { createTestAnswerStore } from '../src/oracle/test-answer-store.mjs';
import { importOracleJobsCsv } from '../src/jobs/job-sync.mjs';
import { previewCommand, startDashboardRun, listDashboardRuns, listDashboardRunItems, recoverStaleDashboardRuns } from '../src/dashboard/commands.mjs';
import { listPipelineRuns, getPipelineRunEvents } from '../src/dashboard/pipeline-activity.mjs';
import {
  listResolvedAnswers,
  getResolvedAnswerSet,
  updateResolvedAnswerSetInPlace,
  listLinkedPairWorkspace,
} from '../src/resolution/resolved-answers-store.mjs';

try { process.loadEnvFile('.env'); } catch { /* optional local environment */ }

const PORT = Number(process.env.PORT || process.env.VIEWER_PORT) || 3333;
const HOST = process.env.HOST || (process.env.PORT ? '0.0.0.0' : '127.0.0.1');
const ROOT = process.cwd();
const SESSION_COOKIE_NAME = 'oracle_dashboard_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** @param {string} root */
export async function loadScanMaps(root) {
  const directory = join(root, '.diagnostics', 'scans');
  const files = await readdir(directory).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const maps = [];
  for (const file of files.filter(name => name.endsWith('-form-map.json'))) {
    try {
      const map = /** @type {{sections: {fields: unknown[], conditionalBranches: unknown[], repeatableGroups: unknown[]}[], scannedAt?: string}} */ (JSON.parse(await readFile(join(directory, file), 'utf8')));
      if (!Array.isArray(map.sections) || !map.sections.every(section => Array.isArray(section.fields) && Array.isArray(section.conditionalBranches) && Array.isArray(section.repeatableGroups))) throw new Error('invalid_form_map');
      maps.push({ ...map, scanFile: file });
    } catch {
      console.warn(`Skipping unreadable scan map: ${file}`);
    }
  }
  return maps.sort((a, b) => String(b.scannedAt || '').localeCompare(String(a.scannedAt || '')));
}

/**
 * Loads scanned FormMaps from `public.form_templates` when DB is available.
 * @param {any} dbPool
 */
async function loadScanMapsFromDb(dbPool) {
  const res = await dbPool.query(`
    SELECT job_key, template_id, scan_metadata, updated_at
    FROM public.form_templates
    WHERE scan_metadata IS NOT NULL
    ORDER BY updated_at DESC
    LIMIT 200
  `);
  return res.rows
    .filter((/** @type {any} */ row) => row.scan_metadata && Array.isArray(row.scan_metadata.sections))
    .map((/** @type {any} */ row) => ({
      ...row.scan_metadata,
      jobKey: row.job_key,
      scanFile: `${row.job_key}-form-map.json`,
      scannedAt: row.scan_metadata.scannedAt || row.updated_at,
    }));
}

/**
 * Reads JSON body up to 1MB.
 * @param {import('node:http').IncomingMessage} req
 */
async function readJsonBody(req) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 1024 * 1024) {
      const err = new Error('payload_too_large');
      throw err;
    }
  }
  return JSON.parse(body);
}

/** @param {string} [raw] */
export function parseAllowedOrigins(raw = process.env.ALLOWED_ORIGIN || '') {
  return String(raw)
    .split(',')
    .map(item => item.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

/** @param {import('node:http').IncomingMessage} req @param {string[]} [allowedOrigins] */
export function isAllowedHost(req, allowedOrigins = []) {
  const host = String(req.headers.host || '');
  if (/^127\.0\.0\.1:\d+$/.test(host)) return true;
  return allowedOrigins.some(origin => {
    try { return new URL(origin).host === host; } catch { return false; }
  });
}

/** @param {import('node:http').IncomingMessage} req @param {string[]} [allowedOrigins] */
export function isSameOrigin(req, allowedOrigins = []) {
  const host = String(req.headers.host || '');
  const origin = String(req.headers.origin || '').replace(/\/+$/, '');
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') return false;
  if (/^127\.0\.0\.1:\d+$/.test(host) && origin === `http://${host}`) return true;
  if (!origin || !allowedOrigins.includes(origin)) return false;
  try { return new URL(origin).host === host; } catch { return false; }
}

/** @param {string} a @param {string} b */
function safeEqual(a, b) {
  const bufA = Buffer.from(String(a), 'utf8');
  const bufB = Buffer.from(String(b), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/** @param {string | undefined} header */
function parseCookies(header) {
  /** @type {Record<string, string>} */
  const cookies = {};
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try { cookies[key] = decodeURIComponent(val); } catch { cookies[key] = val; }
  }
  return cookies;
}

/** @param {string} email @param {string} secret @param {number} [now] */
function createSessionToken(email, secret, now = Date.now()) {
  const payload = Buffer.from(JSON.stringify({ email: email.trim().toLowerCase(), exp: now + SESSION_TTL_MS }), 'utf8').toString('base64url');
  const sig = createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

/** @param {string | undefined} token @param {string} secret @param {string} expectedEmail @param {number} [now] */
function verifySessionToken(token, secret, expectedEmail, now = Date.now()) {
  if (!token || !secret || !expectedEmail) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return false;
  const expectedSig = createHmac('sha256', secret).update(payloadB64).digest('base64url');
  if (!safeEqual(sigB64, expectedSig)) return false;
  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (typeof payload?.exp !== 'number' || payload.exp <= now) return false;
    return safeEqual(String(payload.email || '').trim().toLowerCase(), expectedEmail.trim().toLowerCase());
  } catch {
    return false;
  }
}

/** @param {string} value @param {import('node:http').IncomingMessage} req @param {number} maxAgeSeconds */
function buildSessionCookie(value, req, maxAgeSeconds) {
  const isHttps = req.headers['x-forwarded-proto'] === 'https' || Boolean(/** @type {any} */ (req.socket)?.encrypted);
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${isHttps ? '; Secure' : ''}`;
}

/**
 * @param {string} root
 * @param {{store?: ReturnType<typeof createTestAnswerStore>, testEmail?: string, dbPool?: any, artifactDir?: string, allowedOrigin?: string, authEnabled?: boolean, authSecret?: string, developerEmail?: string, developerPassword?: string, host?: string}} options
 */
export function createViewerServer(root, options = {}) {
  const artifactDir = options.artifactDir || process.env.ARTIFACT_DIR;
  const store = options.store || createTestAnswerStore({ ...(artifactDir ? { directory: artifactDir } : {}), scanDirectory: join(root, '.diagnostics', 'scans') });
  const testEmail = options.testEmail || process.env.TEST_EMAIL || process.env.ORACLE_TEST_EMAIL || '';
  const dbPool = options.dbPool || null;
  const allowedOrigins = parseAllowedOrigins(options.allowedOrigin ?? process.env.ALLOWED_ORIGIN ?? '');
  const bindHost = options.host || HOST;
  const authEnabled = options.authEnabled ?? (
    process.env.DASHBOARD_AUTH_ENABLED === 'true'
      ? true
      : process.env.DASHBOARD_AUTH_ENABLED === 'false'
        ? false
        : bindHost === '0.0.0.0'
  );
  const authSecret = options.authSecret ?? process.env.DASHBOARD_AUTH_SECRET ?? '';
  const developerEmail = options.developerEmail ?? process.env.DEVELOPER_EMAIL ?? '';
  const developerPassword = options.developerPassword ?? process.env.DEVELOPER_PASSWORD ?? '';

  return createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = reqUrl.pathname;
      const isAuthenticated = () => {
        if (!authEnabled) return true;
        const cookies = parseCookies(req.headers.cookie);
        return verifySessionToken(cookies[SESSION_COOKIE_NAME], authSecret, developerEmail);
      };

      if (pathname === '/api/health' && req.method === 'GET') {
        let ready = Boolean(dbPool);
        if (ready) {
          try {
            await dbPool.query('SELECT 1');
          } catch { ready = false; }
        }
        res.writeHead(ready ? 200 : 503, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: ready, db: ready }));
        return;
      }

      if (pathname === '/api/auth/session' && req.method === 'GET') {
        const authenticated = isAuthenticated();
        res.writeHead(authenticated ? 200 : 401, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ authenticated, authEnabled }));
        return;
      }

      if (pathname === '/api/auth/login' && req.method === 'POST') {
        if (!isAllowedHost(req, allowedOrigins) || (req.headers.origin && !isSameOrigin(req, allowedOrigins))) {
          res.writeHead(403).end('Forbidden');
          return;
        }
        if (!authSecret || !developerEmail || !developerPassword) {
          res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ error: 'auth_not_configured' }));
          return;
        }
        let input;
        try {
          input = await readJsonBody(req);
        } catch (err) {
          if (err instanceof Error && err.message === 'payload_too_large') {
            res.writeHead(413).end('Request too large');
            return;
          }
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'invalid_json' }));
          return;
        }
        const emailOk = safeEqual(String(input?.email || '').trim().toLowerCase(), developerEmail.trim().toLowerCase());
        const passwordOk = safeEqual(String(input?.password || ''), developerPassword);
        if (!emailOk || !passwordOk) {
          res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ error: 'invalid_credentials' }));
          return;
        }
        const token = createSessionToken(developerEmail, authSecret);
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'Set-Cookie': buildSessionCookie(token, req, SESSION_TTL_MS / 1000),
        });
        res.end(JSON.stringify({ ok: true }));
        return;
      }

      if (pathname === '/api/auth/logout' && req.method === 'POST') {
        if (req.headers.origin && !isSameOrigin(req, allowedOrigins)) {
          res.writeHead(403).end('Forbidden');
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'Set-Cookie': buildSessionCookie('', req, 0),
        });
        res.end(JSON.stringify({ ok: true }));
        return;
      }

      if (pathname.startsWith('/api/') && !isAuthenticated()) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ error: 'unauthorized' }));
        return;
      }

      if (pathname === '/api/import-jobs' && req.method === 'POST') {
        if (!dbPool || !isSameOrigin(req, allowedOrigins)) { res.writeHead(403).end('Forbidden'); return; }
        let input;
        try {
          input = await readJsonBody(req);
        } catch (err) {
          if (err instanceof Error && err.message === 'payload_too_large') {
            res.writeHead(413).end('Request too large');
            return;
          }
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'invalid_json' }));
          return;
        }
        try {
          const csvText = String(input?.csvText || '');
          if (!csvText.trim()) throw new Error('csv_required');
          const summary = await importOracleJobsCsv(dbPool, csvText, { dryRun: Boolean(input?.dryRun) });
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify(summary));
        } catch (error) {
          const code = error instanceof Error && /^[a-z_]+$/.test(error.message) ? error.message : 'import_failed';
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: code }));
        }
        return;
      }

      if (pathname === '/api/config' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ dryFill: process.env.DRY_FILL !== 'false' }));
        return;
      }

      if (pathname === '/api/pairs' && req.method === 'GET') {
        const pairs = dbPool ? await listLinkedPairWorkspace(dbPool) : [];
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(pairs));
        return;
      }
      if (pathname === '/api/pipeline-runs' && req.method === 'GET') {
        if (!dbPool) { res.writeHead(404).end('Not Found'); return; }
        const date = (/** @type {string|null} */ value) => /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? value || undefined : undefined;
        const rows = await listPipelineRuns(dbPool, { from: date(reqUrl.searchParams.get('from')), to: date(reqUrl.searchParams.get('to')) });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(rows)); return;
      }
      if (pathname.startsWith('/api/pipeline-runs/') && req.method === 'GET') {
        if (!dbPool) { res.writeHead(404).end('Not Found'); return; }
        const id = pathname.slice('/api/pipeline-runs/'.length);
        if (!/^[0-9a-f-]{36}$/i.test(id)) { res.writeHead(400).end('Invalid ID'); return; }
        const rows = await getPipelineRunEvents(dbPool, id);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(rows)); return;
      }
      if (pathname.startsWith('/api/scan-map/') && req.method === 'GET') {
        if (!dbPool) { res.writeHead(404).end('Not Found'); return; }
        const key = decodeURIComponent(pathname.slice('/api/scan-map/'.length));
        if (!/^job_\d+$/.test(key)) { res.writeHead(400).end('Invalid job key'); return; }
        const result = await dbPool.query('SELECT scan_metadata FROM public.form_templates WHERE job_key=$1 LIMIT 1', [key]);
        res.writeHead(result.rows[0]?.scan_metadata ? 200 : 404, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(result.rows[0]?.scan_metadata || { error: 'scan_not_found' })); return;
      }
      if (pathname.startsWith('/api/captures/') && req.method === 'GET') {
        if (!dbPool || !isAllowedHost(req, allowedOrigins) || (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')) { res.writeHead(403).end('Forbidden'); return; }
        const match = pathname.match(/^\/api\/captures\/(\d+)(?:\/([0-9a-f-]{36}\.png))?$/i);
        if (!match) { res.writeHead(400).end('Invalid capture'); return; }
        const result = await dbPool.query('SELECT capture_ref,submission_pre_capture_ref,submission_result_capture_ref FROM public.dashboard_run_items WHERE id=$1 LIMIT 1', [match[1]]);
        const reportName = result.rows[0]?.capture_ref;
        /** @type {Array<{name:string,label:string}>} */
        const files = [];
        if (/^[0-9a-f-]{36}\.json$/i.test(reportName || '')) {
          const report = JSON.parse(await readFile(join(store.directory, 'reports', reportName), 'utf8'));
          for (const [index, section] of (report.sections || []).entries()) {
            if (/^[0-9a-f-]{36}\.png$/i.test(section.capture || '')) files.push({ name: section.capture, label: `Page ${index + 1}` });
          }
          if (/^[0-9a-f-]{36}\.png$/i.test(report.submission?.capture || '')) files.push({ name: report.submission.capture, label: 'After Submit' });
        }
        const preCapture = result.rows[0]?.submission_pre_capture_ref;
        const resultCapture = result.rows[0]?.submission_result_capture_ref;
        if (/^[0-9a-f-]{36}\.png$/i.test(preCapture || '') && !files.some(capture => capture.name === preCapture)) files.push({ name: preCapture, label: 'Before Submit' });
        if (/^[0-9a-f-]{36}\.png$/i.test(resultCapture || '') && !files.some(capture => capture.name === resultCapture)) files.push({ name: resultCapture, label: 'After Submit' });
        if (match[2]) {
          if (!files.some((/** @type {{name:string}} */ capture) => capture.name === match[2])) { res.writeHead(404).end('Not Found'); return; }
          const png = await readFile(join(store.directory, 'captures', match[2]));
          res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
          res.end(png); return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(files)); return;
      }

      if (pathname === '/api/dashboard-runs' && req.method === 'GET') {
        const requestedDate = reqUrl.searchParams.get('date');
        const date = /^\d{4}-\d{2}-\d{2}$/.test(requestedDate || '') ? requestedDate || undefined : undefined;
        const rows = dbPool ? await listDashboardRuns(dbPool, date) : [];
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(rows)); return;
      }
      if (pathname.startsWith('/api/dashboard-runs/') && req.method === 'GET') {
        const id = pathname.slice('/api/dashboard-runs/'.length);
        if (!/^[0-9a-f-]{36}$/i.test(id)) { res.writeHead(400).end('Invalid ID'); return; }
        const rows = dbPool ? await listDashboardRunItems(dbPool, id) : [];
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(rows)); return;
      }
      if (['/api/commands/preview', '/api/commands/run'].includes(pathname) && req.method === 'POST') {
        if (!dbPool || !isSameOrigin(req, allowedOrigins)) { res.writeHead(403).end('Forbidden'); return; }
        try {
          const input = await readJsonBody(req);
          const preview = await previewCommand(dbPool, input.command, input.scope);
          if (pathname.endsWith('/run') && JSON.stringify(preview.targets) !== JSON.stringify(input.expectedTargets)) throw new Error('targets_changed_repreview');
          const result = pathname.endsWith('/run') ? await startDashboardRun(dbPool, preview, { cwd: root }) : preview;
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify(result));
        } catch (error) {
          const code = error instanceof Error && /^[a-z_]+$/.test(error.message) ? error.message : 'command_unavailable';
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: code }));
        }
        return;
      }

      if (pathname === '/api/resolved-answers' && req.method === 'GET') {
        if (!dbPool) {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify([]));
          return;
        }
        const status = reqUrl.searchParams.get('status') || undefined;
        const applywizzId = reqUrl.searchParams.get('applywizzId') || undefined;
        const jobKey = reqUrl.searchParams.get('jobKey') || undefined;
        const limitRaw = reqUrl.searchParams.get('limit');
        const limit = limitRaw ? Number.parseInt(limitRaw, 10) : undefined;
        const rows = await listResolvedAnswers(dbPool, {
          ...(status ? { status } : {}),
          ...(applywizzId ? { applywizzId } : {}),
          ...(jobKey ? { jobKey } : {}),
          ...(limit && Number.isFinite(limit) ? { limit } : {}),
        });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(rows));
        return;
      }

      if (pathname.startsWith('/api/resolved-answers/') && req.method === 'GET') {
        if (!dbPool) { res.writeHead(404).end('Not Found'); return; }
        const id = decodeURIComponent(pathname.slice('/api/resolved-answers/'.length));
        const loaded = await getResolvedAnswerSet(dbPool, id);
        if (!loaded) {
          res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'resolved_answer_not_found' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(loaded));
        return;
      }

      if (pathname.startsWith('/api/resolved-answers/') && req.method === 'PUT') {
        if (!dbPool) { res.writeHead(404).end('Not Found'); return; }
        if (!isSameOrigin(req, allowedOrigins)) {
          res.writeHead(403).end('Forbidden');
          return;
        }
        const id = decodeURIComponent(pathname.slice('/api/resolved-answers/'.length));
        let input;
        try {
          input = await readJsonBody(req);
        } catch (err) {
          if (err instanceof Error && err.message === 'payload_too_large') {
            res.writeHead(413).end('Request too large');
            return;
          }
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'invalid_json' }));
          return;
        }
        try {
          const updated = await updateResolvedAnswerSetInPlace(dbPool, { id, answers: input.answers });
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify(updated));
        } catch (error) {
          const code = error instanceof Error ? error.message : 'update_failed';
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ error: code }));
        }
        return;
      }

      if (pathname.startsWith('/api/test-answer-sets/') && req.method === 'GET') {
        if (!isAllowedHost(req, allowedOrigins)) { res.writeHead(403).end('Forbidden'); return; }
        try {
          const id = pathname.slice('/api/test-answer-sets/'.length);
          const saved = await store.load(id, { testEmail });
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify(saved));
        } catch {
          res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'answer_set_unavailable' }));
        }
        return;
      }

      if (pathname === '/api/test-answer-sets' && req.method === 'POST') {
        if (!isSameOrigin(req, allowedOrigins)) {
          res.writeHead(403).end('Forbidden');
          return;
        }
        let input;
        try {
          input = await readJsonBody(req);
        } catch (err) {
          if (err instanceof Error && err.message === 'payload_too_large') {
            res.writeHead(413).end('Request too large');
            return;
          }
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'invalid_json' }));
          return;
        }
        try {
          const saved = await store.save({ ...input, testEmail });
          res.writeHead(201, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify(saved));
        } catch (error) {
          const code = error instanceof Error ? error.message : 'save_failed';
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ error: /^[a-z_]+$/.test(code) ? code : 'save_failed' }));
        }
        return;
      }

      if (pathname === '/api/scans') {
        let maps = [];
        if (dbPool) {
          maps = await loadScanMapsFromDb(dbPool).catch(() => []);
        }
        if (maps.length === 0) {
          maps = await loadScanMaps(root);
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(maps));
        return;
      }

      if (pathname === '/' || pathname === '/index.html') {
        const content = await readFile(join(root, 'tools', 'form-viewer', 'index.html'), 'utf8');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(content);
        return;
      }

      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not Found');
    } catch {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('Unable to load viewer');
    }
  });
}

if (process.argv[1]?.endsWith('serve-viewer.mjs')) {
  let dbPool = null;
  if (process.env.DATABASE_URL) {
    try {
      const Pool = createRequire(process.cwd() + '/package.json')('pg').Pool;
      dbPool = new Pool({ connectionString: process.env.DATABASE_URL, max: 5, ssl: { rejectUnauthorized: false } });
    } catch { /* fallback to local files if pg unavailable */ }
  }
  if (dbPool) await recoverStaleDashboardRuns(dbPool).catch(() => {});
  createViewerServer(ROOT, { dbPool, host: HOST }).listen(PORT, HOST, () => {
    console.log(`Oracle Form Visual Reviewer running at http://${HOST}:${PORT} (${dbPool ? 'DB + local fallback' : 'local-only'})`);
  });
}

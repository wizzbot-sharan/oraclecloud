// Status: DRAFT
import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { URL } from 'node:url';
import { createTestAnswerStore } from '../src/oracle/test-answer-store.mjs';
import {
  listResolvedAnswers,
  getResolvedAnswerSet,
  updateResolvedAnswerSetInPlace,
} from '../src/resolution/resolved-answers-store.mjs';

try { process.loadEnvFile('.env'); } catch { /* optional local environment */ }

const PORT = Number(process.env.VIEWER_PORT) || 3333;
const ROOT = process.cwd();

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

/** @param {import('node:http').IncomingMessage} req */
function isLoopbackSameOrigin(req) {
  const host = req.headers.host || '';
  const origin = req.headers.origin || '';
  return /^127\.0\.0\.1:\d+$/.test(host) && origin === `http://${host}` && req.headers['content-type']?.split(';')[0] === 'application/json';
}

/** @param {string} root @param {{store?: ReturnType<typeof createTestAnswerStore>, testEmail?: string, dbPool?: any}} options */
export function createViewerServer(root, options = {}) {
  const store = options.store || createTestAnswerStore({ scanDirectory: join(root, '.diagnostics', 'scans') });
  const testEmail = options.testEmail || process.env.TEST_EMAIL || process.env.ORACLE_TEST_EMAIL || '';
  const dbPool = options.dbPool || null;

  return createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = reqUrl.pathname;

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
        if (!isLoopbackSameOrigin(req)) {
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
        if (!/^127\.0\.0\.1:\d+$/.test(req.headers.host || '')) { res.writeHead(403).end('Forbidden'); return; }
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
        if (!isLoopbackSameOrigin(req)) {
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
      const Pool = createRequire(process.cwd())('pg').Pool;
      dbPool = new Pool({ connectionString: process.env.DATABASE_URL, max: 5, ssl: { rejectUnauthorized: false } });
    } catch { /* fallback to local files if pg unavailable */ }
  }
  createViewerServer(ROOT, { dbPool }).listen(PORT, '127.0.0.1', () => {
    console.log(`Oracle Form Visual Reviewer running at http://127.0.0.1:${PORT} (${dbPool ? 'DB + local fallback' : 'local-only'})`);
  });
}

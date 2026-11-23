// Status: DRAFT
import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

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

/** @param {string} root */
export function createViewerServer(root) {
  return createServer(async (req, res) => {
    try {
      if (req.url === '/api/scans') {
        const maps = await loadScanMaps(root);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(maps));
        return;
      }
      if (req.url === '/' || req.url === '/index.html') {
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
  createViewerServer(ROOT).listen(PORT, '127.0.0.1', () => {
    console.log(`Oracle form viewer: http://127.0.0.1:${PORT}`);
  });
}

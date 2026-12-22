// Status: DRAFT
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = process.cwd();
const ignored = new Set([
  '.git',
  'node_modules',
  'coverage',
  '.pnpm-store',
  '.diagnostics',
  '.playwright-mcp',
  '.auth',
  'artifacts',
  'captures',
  'screenshots',
  'traces',
  'videos',
]);

/** @param {string} dir
 * @returns {string[]}
 */
function markdownFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return ignored.has(entry.name) ? [] : markdownFiles(path);
    return entry.isFile() && entry.name.endsWith('.md') ? [path] : [];
  });
}

/** @param {string} path */
export function documentErrors(path) {
  const name = relative(root, path).replaceAll('\\', '/');
  const lines = readFileSync(path, 'utf8').split(/\r?\n/);
  const first = lines[0];
  const errors = [];
  if (name === 'STATE.md') {
    if (first !== 'New chat? Read this file, then docs/INTERVIEW_LOG.md, then resume the current stage. Do not re-ask confirmed decisions.' || lines[1] !== 'Status: DRAFT') errors.push('STATE.md pointer/status missing');
    if (lines.length > 60) errors.push('STATE.md exceeds 60 lines');
  } else if (name.startsWith('skills/') || /^\.agents\/skills\/[^/]+\/SKILL\.md$/.test(name)) {
    if (first !== '---' || lines[1] !== 'Status: DRAFT') errors.push('skill frontmatter/status missing');
    if (lines.length > 80) errors.push('skill exceeds 80 lines');
  } else if (first !== 'Status: DRAFT') {
    errors.push('DRAFT status missing at start');
  }
  if (name === 'AGENTS.md' && lines.length > 120) errors.push('AGENTS.md exceeds 120 lines');
  return errors;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const failures = markdownFiles(root).flatMap((path) => documentErrors(path).map((error) => `${relative(root, path)}: ${error}`));
  for (const failure of failures) console.error(failure);
  if (failures.length > 0) process.exitCode = 1;
  else console.log('Document status and size checks passed.');
}

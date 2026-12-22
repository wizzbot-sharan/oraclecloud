// Status: DRAFT
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { unsafeStagedPath } from '../scripts/staged-paths.mjs';
import { documentErrors } from '../scripts/check-docs.mjs';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('repository guardrails', () => {
  it.each([
    '.env',
    '.env.local',
    'nested/.env.production',
    'captures/page.png',
    'traces/run.zip',
    '.diagnostics/scans/map.json',
    '.playwright-mcp/page.yml',
    '.auth/user.json',
    'oracle_jobs.csv',
    '.DS_Store',
  ])(
    'denies %s from a staged commit', (path) => {
      expect(unsafeStagedPath(path)).not.toBeNull();
    },
  );

  it.each(['.env.example', 'docs/PRD.md', 'test/enforcement.test.ts'])(
    'allows %s', (path) => {
      expect(unsafeStagedPath(path)).toBeNull();
    },
  );

  it('rejects a Markdown file without DRAFT status', () => {
    const dir = mkdtempSync(join(tmpdir(), 'oracle-doc-check-'));
    dirs.push(dir);
    const file = join(dir, 'bad.md');
    writeFileSync(file, '# Missing status\n');
    expect(documentErrors(file)).toContain('DRAFT status missing at start');
  });
});

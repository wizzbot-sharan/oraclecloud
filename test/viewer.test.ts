// Status: DRAFT
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadScanMaps } from '../scripts/serve-viewer.mjs';

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

describe('local scan viewer', () => {
  it('returns an empty list before any scans exist', async () => {
    const root = await mkdtemp(join(tmpdir(), 'oracle-viewer-'));
    directories.push(root);
    expect(await loadScanMaps(root)).toEqual([]);
  });

  it('lists saved form maps and skips malformed files', async () => {
    const root = await mkdtemp(join(tmpdir(), 'oracle-viewer-'));
    directories.push(root);
    const scans = join(root, '.diagnostics', 'scans');
    await mkdir(scans, { recursive: true });
    await writeFile(join(scans, 'howmet-form-map.json'), JSON.stringify({
      url: 'https://example.oraclecloud.com/job/118941/apply/section/1',
      pageTitle: 'Senior Financial Analyst', topology: 'single-page', scannedAt: '2026-11-22T12:47:29Z',
      sections: [{ stepNumber: 1, sectionTitle: 'Job application form', fields: [{ name: 'firstName', label: 'First Name', type: 'input', required: true }], conditionalBranches: [], repeatableGroups: [] }],
    }));
    await writeFile(join(scans, 'newer-form-map.json'), JSON.stringify({
      pageTitle: 'New posting', topology: 'single-page', scannedAt: '2026-11-23T00:00:00Z',
      sections: [{ stepNumber: 1, sectionTitle: 'Form', fields: [], conditionalBranches: [], repeatableGroups: [] }],
    }));
    await writeFile(join(scans, 'broken-form-map.json'), '{');
    const maps = await loadScanMaps(root);
    expect(maps).toHaveLength(2);
    expect(maps.map(map => map.scanFile)).toEqual(['newer-form-map.json', 'howmet-form-map.json']);
    expect(maps[1]).toMatchObject({ sections: [{ fields: [{ label: 'First Name' }] }] });
  });
});

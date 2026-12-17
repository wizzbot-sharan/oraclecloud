import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, it, expect, vi } from 'vitest';
import { main, parseResolveCliArgs } from '../../scripts/resolve-cli.mjs';
import { resolveTarget } from '../../scripts/oracle-scan-cli.mjs';

const SYNTHETIC_SCAN_MAP = {
  schemaVersion: 2,
  url: 'https://ibtcjb.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/careers/job/44354/apply/section/1',
  canonicalKey: 'ibtcjb.fa.ocs.oraclecloud.com|44354',
  sections: [
    {
      key: 's1',
      sectionTitle: 'Contact Information',
      fields: [
        { key: 's1:f1', label: 'First Name *', type: 'input', required: true },
        { key: 's1:f2', label: 'Last Name *', type: 'input', required: true },
        { key: 's1:f3', label: 'Email Address *', type: 'email', required: true },
        { key: 's1:f4', label: 'Phone Number *', type: 'phone', required: true },
        { key: 's1:f5', label: 'Address Line 1 *', type: 'input', required: true },
        { key: 's1:f6', label: 'City *', type: 'input', required: true },
        { key: 's1:f7', label: 'Postal Code *', type: 'input', required: true },
        { key: 's1:f8', label: 'Preferred First Name *', type: 'input', required: true },
        { key: 's1:f9', label: 'Full Name *', type: 'input', required: true },
        { key: 's1:f10', label: 'Middle Name *', type: 'input', required: true },
        { key: 's1:f11', label: 'LinkedIn Profile *', type: 'input', required: true },
        { key: 's1:f12', label: 'Resume *', type: 'file', required: true },
        { key: 's1:f13', label: 'State *', type: 'input', required: true },
        { key: 's1:f14', label: 'Country *', type: 'input', required: true },
      ],
      conditionalBranches: [],
      repeatableGroups: [],
    },
  ],
};

describe('Resolve CLI', () => {
  let tempRoot = '';
  let scanDir = '';
  let answerDirectory = '';

  beforeAll(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'oracle-resolve-cli-'));
    scanDir = join(tempRoot, 'scans');
    answerDirectory = join(tempRoot, 'answers');
    mkdirSync(scanDir, { recursive: true });
    writeFileSync(join(scanDir, 'ibtcjb-44354-form-map.json'), JSON.stringify(SYNTHETIC_SCAN_MAP));
  });

  afterAll(() => {
    if (tempRoot) rmSync(tempRoot, { recursive: true, force: true });
  });

  it('runs CLI in offline mode and outputs valid answerSetId', async () => {
    const output = await main(['--client', 'AWL-TEST-001', '--url', SYNTHETIC_SCAN_MAP.url, '--offline'], { scanDir, answerDirectory });

    expect(output.answerSetId).toBeDefined();
    expect(output.answerSetId.length).toBe(36); // UUID
    expect(output.result.breakdown.tier1Count).toBeGreaterThan(10);
    expect(output.result.answers.length).toBeGreaterThan(10);
  });

  it('defaults ANTHROPIC_MODEL to claude-haiku-5-5 when unset', async () => {
    const prevModel = process.env.ANTHROPIC_MODEL;
    const prevKey = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_MODEL;
    process.env.ANTHROPIC_API_KEY = 'synthetic-test-key';
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const url = 'https://ibtcjb.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/careers/job/44354/apply/section/1';
      await main(['--client', 'AWL-TEST-001', '--url', url, '--offline'], { scanDir, answerDirectory });
      const logged = logSpy.mock.calls.map(c => c.join(' ')).join('\n');
      expect(logged).toContain('claude-haiku-5-5');
      expect(logged).not.toContain('claude-3-5-sonnet');
    } finally {
      logSpy.mockRestore();
      if (prevModel === undefined) delete process.env.ANTHROPIC_MODEL;
      else process.env.ANTHROPIC_MODEL = prevModel;
      if (prevKey === undefined) delete process.env.ANTHROPIC_API_KEY;
      else process.env.ANTHROPIC_API_KEY = prevKey;
    }
  });

  it('throws missing_database_url when DATABASE_URL is unset without --offline', async () => {
    const prevDb = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;
    try {
      const url = 'https://ibtcjb.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/careers/job/44354/apply/section/1';
      await expect(main(['--client', 'AWL-30979', '--url', url], { scanDir, answerDirectory })).rejects.toThrow('missing_database_url');
    } finally {
      if (prevDb !== undefined) process.env.DATABASE_URL = prevDb;
    }
  });

  it('throws missing_resume_parsed when DB lookup has onboarding but no resume_parsed', async () => {
    const prevDb = process.env.DATABASE_URL;
    process.env.DATABASE_URL = 'postgres://synthetic-test/db';
    try {
      const url = 'https://ibtcjb.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/careers/job/44354/apply/section/1';
      await expect(main(['--client', 'awl-30979', '--url', url], {
        scanDir,
        answerDirectory,
        loadDataFromDbFn: async () => ({
          rawCandidateData: {
            resumeParsed: null,
            clientOnboarding: { applywizz_id: 'AWL-30979' },
            clientProfile: { applywizz_id: 'AWL-30979' },
            clientAdditionalInfo: { applywizz_id: 'AWL-30979' }
          },
          candidateBankRows: [],
          locationMetadata: {},
          dbClient: { end: async () => {} }
        })
      })).rejects.toThrow('missing_resume_parsed: awl-30979');
    } finally {
      if (prevDb === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDb;
    }
  });

  it('throws usage_url_or_job_key_required in oracle-scan-cli when no target flag is passed', async () => {
    await expect(resolveTarget([])).rejects.toThrow('usage_url_or_job_key_required');
  });

  it('parses batch resolve CLI modes (--range, --all-pending, --client, --job-key)', () => {
    expect(parseResolveCliArgs(['--range', 'job_410..job_415', '--force'])).toEqual({
      mode: 'range',
      clientId: undefined,
      jobKey: undefined,
      range: 'job_410..job_415',
      url: undefined,
      force: true,
      dryRun: false,
      offline: false,
    });

    expect(parseResolveCliArgs(['--all-pending', '--dry-run'])).toEqual({
      mode: 'all_pending',
      clientId: undefined,
      jobKey: undefined,
      range: undefined,
      url: undefined,
      force: false,
      dryRun: true,
      offline: false,
    });

    expect(parseResolveCliArgs(['--client', 'AWL-123', '--job-key', 'job_413'])).toEqual({
      mode: 'job_key',
      clientId: 'AWL-123',
      jobKey: 'job_413',
      range: undefined,
      url: undefined,
      force: false,
      dryRun: false,
      offline: false,
    });
  });
});

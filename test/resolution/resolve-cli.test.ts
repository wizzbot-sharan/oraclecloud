import { describe, it, expect, vi } from 'vitest';
import { main } from '../../scripts/resolve-cli.mjs';
import { resolveTarget } from '../../scripts/oracle-scan-cli.mjs';

describe('Resolve CLI', () => {
  it('runs CLI in offline mode and outputs valid answerSetId', async () => {
    const url = 'https://ibtcjb.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/careers/job/44354/apply/section/1';
    const output = await main(['--client', 'AWL-TEST-001', '--url', url, '--offline']);

    expect(output.answerSetId).toBeDefined();
    expect(output.answerSetId.length).toBe(36); // UUID
    expect(output.result.breakdown.tier1Count).toBeGreaterThan(20);
    expect(output.result.answers.length).toBeGreaterThan(20);
  });

  it('defaults ANTHROPIC_MODEL to claude-haiku-5-5 when unset', async () => {
    const prevModel = process.env.ANTHROPIC_MODEL;
    const prevKey = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_MODEL;
    process.env.ANTHROPIC_API_KEY = 'synthetic-test-key';
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const url = 'https://ibtcjb.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/careers/job/44354/apply/section/1';
      await main(['--client', 'AWL-TEST-001', '--url', url, '--offline']);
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
      await expect(main(['--client', 'AWL-30979', '--url', url])).rejects.toThrow('missing_database_url');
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
});

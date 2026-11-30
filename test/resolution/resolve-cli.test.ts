import { describe, it, expect, vi } from 'vitest';
import { main } from '../../scripts/resolve-cli.mjs';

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
});

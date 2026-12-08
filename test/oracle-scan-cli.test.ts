import { describe, it, expect } from 'vitest';
import { join } from 'node:path';
import { parseScanCliArgs, loadScanAccounts, scanProfileDirForWorker } from '../scripts/oracle-scan-cli.mjs';

describe('oracle-scan-cli', () => {
  it('parses single url and job-key modes with default workers = 1', () => {
    expect(parseScanCliArgs(['--url', 'https://a.fa.ocs.oraclecloud.com/job/1'])).toEqual({
      mode: 'url',
      url: 'https://a.fa.ocs.oraclecloud.com/job/1',
      jobKey: undefined,
      range: undefined,
      limit: undefined,
      skipFailed: false,
      force: false,
      workers: 1,
      headed: false,
      dryRun: false,
      resolve: false,
    });

    expect(parseScanCliArgs(['--job-key', 'job_413', '--headed'])).toEqual({
      mode: 'job_key',
      url: undefined,
      jobKey: 'job_413',
      range: undefined,
      limit: undefined,
      skipFailed: false,
      force: false,
      workers: 1,
      headed: true,
      dryRun: false,
      resolve: false,
    });
  });

  it('parses range and unscanned modes with default workers = 3', () => {
    expect(parseScanCliArgs(['--range', 'job_100..job_150', '--force', '--resolve'])).toEqual({
      mode: 'range',
      url: undefined,
      jobKey: undefined,
      range: 'job_100..job_150',
      limit: undefined,
      skipFailed: false,
      force: true,
      workers: 3,
      headed: false,
      dryRun: false,
      resolve: true,
    });

    expect(parseScanCliArgs(['--unscanned', '--limit', '15', '--skip-failed', '--workers', '2', '--dry-run'])).toEqual({
      mode: 'unscanned',
      url: undefined,
      jobKey: undefined,
      range: undefined,
      limit: 15,
      skipFailed: true,
      force: false,
      workers: 2,
      headed: false,
      dryRun: true,
      resolve: false,
    });
  });

  it('throws usage_scan_target_required when no mode flag is provided', () => {
    expect(() => parseScanCliArgs(['--headed'])).toThrow('usage_scan_target_required');
  });

  it('loads 3 distinct accounts from TEST_EMAIL_1..3 and falls back for 1 worker', () => {
    const accounts3 = loadScanAccounts({
      TEST_EMAIL_1: 'a1@example.test',
      TEST_EMAIL_2: 'a2@example.test',
      TEST_EMAIL_3: 'a3@example.test',
      ORACLE_TEST_SURNAME: 'FallbackSurname',
      ORACLE_TEST_SURNAME_2: 'CustomTwo',
    }, 3);

    expect(accounts3).toEqual([
      { index: 0, email: 'a1@example.test', surname: 'FallbackSurname' },
      { index: 1, email: 'a2@example.test', surname: 'CustomTwo' },
      { index: 2, email: 'a3@example.test', surname: 'FallbackSurname' },
    ]);

    const accounts1 = loadScanAccounts({
      TEST_EMAIL: 'single@example.test',
      ORACLE_TEST_SURNAME: 'Single',
    }, 1);
    expect(accounts1).toEqual([
      { index: 0, email: 'single@example.test', surname: 'Single' },
    ]);

    expect(() => loadScanAccounts({ TEST_EMAIL_1: 'onlyone@example.test' }, 3)).toThrow('missing_scan_accounts');
  });

  it('maps each worker index to an isolated persistent scan profile directory', () => {
    expect(scanProfileDirForWorker(0, '/repo')).toBe(join('/repo', '.diagnostics', 'profiles', 'scan-1'));
    expect(scanProfileDirForWorker(1, '/repo')).toBe(join('/repo', '.diagnostics', 'profiles', 'scan-2'));
    expect(scanProfileDirForWorker(2, '/repo')).toBe(join('/repo', '.diagnostics', 'profiles', 'scan-3'));
  });
});

// Status: DRAFT
import { describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { commandArgs, previewCommand, recoverStaleDashboardRuns, startDashboardRun, validateCommandScope } from '../src/dashboard/commands.mjs';
import { computeAnswersDigest, computeScanDigest } from '../src/resolution/resolved-answers-store.mjs';

describe('owner dashboard commands', () => {
  it('accepts only fixed command and scope combinations', () => {
    expect(() => validateCommandScope('fill', { mode: 'all' })).toThrow('invalid_command_scope');
    expect(() => validateCommandScope('scan', { mode: 'job_key', value: 'x; echo secret' })).toThrow('invalid_job_key');
    expect(commandArgs('fill', { mode: 'pair', clientId: 'CLIENT-1', value: 'job_410' })).toEqual([
      'scripts/oracle-fill-cli.mjs', '--client', 'CLIENT-1', '--job-key', 'job_410',
    ]);
  });

  it('requires the live gate for a single-pair submit command', () => {
    const previous = process.env.DRY_FILL;
    process.env.DRY_FILL = 'true';
    expect(() => validateCommandScope('submit', { mode: 'pair', clientId: 'CLIENT-1', value: 'job_410' })).toThrow('submission_disabled_by_dry_fill');
    process.env.DRY_FILL = 'false';
    expect(validateCommandScope('submit', { mode: 'pair', clientId: 'CLIENT-1', value: 'job_410' })).toMatchObject({ mode: 'pair', clientId: 'CLIENT-1', value: 'job_410' });
    expect(commandArgs('submit', { mode: 'pair', clientId: 'CLIENT-1', value: 'job_410' })).toEqual([
      'scripts/oracle-fill-cli.mjs', '--client', 'CLIENT-1', '--job-key', 'job_410', '--submit',
    ]);
    if (previous === undefined) delete process.env.DRY_FILL;
    else process.env.DRY_FILL = previous;
  });

  it('refuses to preview a pair with a prior submission attempt', async () => {
    const previous = process.env.DRY_FILL;
    process.env.DRY_FILL = 'false';
    const scanMap = { sections: [] };
    const answers: unknown[] = [];
    const db = { query: vi.fn()
      .mockResolvedValueOnce({ rows: [{
        id: 'answer-1', job_key: 'job_410', applywizz_id: 'CLIENT-1',
        scan_digest: computeScanDigest(scanMap), answers, status: 'ready', unresolved_questions: [],
        reviewed_at: '2026-12-03T00:00:00Z', reviewed_scan_digest: computeScanDigest(scanMap),
        reviewed_answers_digest: computeAnswersDigest(answers), scan_metadata: scanMap,
        job_url: 'https://tenant.example/job/410', company_email: 'client@example.test',
      }] })
      .mockResolvedValueOnce({ rows: [{ '?column?': 1 }] }) };
    try {
      await expect(previewCommand(db, 'submit', { mode: 'pair', clientId: 'CLIENT-1', value: 'job_410' })).rejects.toThrow('submission_attempt_exists');
    } finally {
      if (previous === undefined) delete process.env.DRY_FILL;
      else process.env.DRY_FILL = previous;
    }
  });

  it('allows previewing an unresolved=0 pair for submit without prior reviewed_at', async () => {
    const previous = process.env.DRY_FILL;
    process.env.DRY_FILL = 'false';
    const scanMap = { sections: [] };
    const db = { query: vi.fn()
      .mockResolvedValueOnce({ rows: [{
        id: 'answer-1', job_key: 'job_410', applywizz_id: 'CLIENT-1',
        scan_digest: computeScanDigest(scanMap), answers: [], status: 'ready', unresolved_questions: [],
        reviewed_at: null, scan_metadata: scanMap,
        job_url: 'https://tenant.example/job/410', company_email: 'client@example.test',
      }] })
      .mockResolvedValueOnce({ rows: [] }) };
    try {
      const preview = await previewCommand(db, 'submit', { mode: 'pair', clientId: 'CLIENT-1', value: 'job_410' });
      expect(preview.targets).toEqual([{ jobKey: 'job_410', applywizzId: 'CLIENT-1' }]);
    } finally {
      if (previous === undefined) delete process.env.DRY_FILL;
      else process.env.DRY_FILL = previous;
    }
  });

  it('previews the exact unmapped job rows before sync', async () => {
    const db = { query: vi.fn().mockResolvedValue({ rows: [{ job_url: 'https://jobs.example.test/job/1' }, { job_url: 'https://jobs.example.test/job/2' }] }) };
    const preview = await previewCommand(db, 'sync_jobs', { mode: 'limit', limit: 1 });
    expect(preview.count).toBe(1);
    expect(preview.targets).toEqual([{ jobUrl: 'https://jobs.example.test/job/1' }]);
  });

  it('starts one fixed child command and persists safe item results after exit', async () => {
    const child = new EventEmitter();
    const spawnImpl = vi.fn((...args: [string, string[], unknown]) => { void args; return child; });
    const db = { query: vi.fn(async (sql: string, params?: unknown[]) => { void params; return { rows: sql.includes('SELECT job_key FROM public.oracle_jobs') ? [{ job_key: 'job_1' }] : sql.includes('SELECT id FROM public.dashboard_run_items') ? [{ id: 1 }] : [] }; }) };
    const preview = { command: 'sync_jobs', scope: { mode: 'limit', limit: 1 }, targets: [{ jobUrl: 'https://jobs.example.test/job/1?token=hidden' }], count: 1 };
    const run = await startDashboardRun(db, preview, { spawnImpl });
    expect(run.status).toBe('running');
    expect(spawnImpl.mock.calls[0]?.[1]).toEqual(['scripts/sync-jobs.mjs', '--limit', '1']);
    child.emit('exit', 0);
    await vi.waitFor(() => expect(db.query).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE public.dashboard_runs SET status'),
      [run.id, 'completed', null],
    ));
    const itemInsert = db.query.mock.calls.find(call => String(call[0]).includes('INSERT INTO public.dashboard_run_items'));
    expect((itemInsert?.[1] as unknown[])?.[3]).toBe('jobs.example.test/job/1');
  });

  it('shows a safe CLI failure code in dashboard history', async () => {
    const child = Object.assign(new EventEmitter(), { stderr: new EventEmitter() });
    const db = { query: vi.fn(async (sql: string) => ({ rows: sql.includes('SELECT id FROM public.dashboard_run_items') ? [{ id: 1 }] : [] })) };
    const preview = { command: 'sync_clients', scope: { mode: 'limit', limit: 1 }, targets: [{ applywizzId: 'CLIENT-1' }], count: 1 };
    const run = await startDashboardRun(db, preview, { spawnImpl: () => child });
    child.stderr.emit('data', 'Sync clients failed: missing_active_clients_api_url');
    child.emit('exit', 1);
    await vi.waitFor(() => expect(db.query).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE public.dashboard_runs SET status'),
      [run.id, 'failed', 'missing_active_clients_api_url'],
    ));
  });

  it('shows the durable submission outcome and safe capture reference in dashboard history', async () => {
    const previous = process.env.DRY_FILL;
    process.env.DRY_FILL = 'false';
    try {
      const child = new EventEmitter();
      const report = '00000000-0000-0000-0000-000000000001.json';
      const db = { query: vi.fn(async (sql: string, params?: unknown[]) => {
        void params;
        if (sql.includes('SELECT id FROM public.dashboard_run_items')) return { rows: [{ id: 17 }] };
        if (sql.includes('SELECT sa.submission_outcome')) return { rows: [{ submission_outcome: 'success', result_url: 'https://tenant.example/confirmation', reason_code: null, fill_run_id: 'fill-1', pre_submit_capture_ref: 'before.png', result_capture_ref: 'after.png', report_path: `/private/reports/${report}` }] };
        return { rows: [] };
      }) };
      const preview = { command: 'submit', scope: { mode: 'pair', clientId: 'CLIENT-1', value: 'job_410' }, targets: [{ jobKey: 'job_410', applywizzId: 'CLIENT-1' }], count: 1 };
      await startDashboardRun(db, preview, { spawnImpl: () => child });
      child.emit('exit', 0);
      await vi.waitFor(() => expect(db.query.mock.calls.some(call =>
        String(call[0]).includes('submission_outcome=$5') &&
        JSON.stringify(call[1]) === JSON.stringify([17, 'submitted_confirmed', null, report, 'success', 'https://tenant.example/confirmation', null, 'before.png', 'after.png'])
      )).toBe(true));
    } finally {
      if (previous === undefined) delete process.env.DRY_FILL;
      else process.env.DRY_FILL = previous;
    }
  });

  it('rejects another run while the database has an active run', async () => {
    const db = { query: vi.fn().mockResolvedValueOnce({ rows: [] }).mockRejectedValueOnce(Object.assign(new Error('unique'), { code: '23505' })).mockResolvedValueOnce({ rows: [] }) };
    const preview = { command: 'scan', scope: { mode: 'job_key', value: 'job_410' }, targets: [{ jobKey: 'job_410' }], count: 1 };
    await expect(startDashboardRun(db, preview)).rejects.toThrow('run_already_active');
  });

  it('recovers stale running dashboard runs and queued/running items on startup', async () => {
    const runId = '00000000-0000-0000-0000-000000000099';
    const db = {
      query: vi.fn()
        .mockResolvedValueOnce({ rows: [{ id: runId }] })
        .mockResolvedValueOnce({ rows: [] }),
    };
    const count = await recoverStaleDashboardRuns(db);
    expect(count).toBe(1);
    expect(db.query).toHaveBeenNthCalledWith(1, expect.stringContaining("status='failed', error_code='server_restarted'"));
    expect(db.query).toHaveBeenNthCalledWith(2, expect.stringContaining("status IN ('queued', 'running')"), [[runId]]);
  });
});

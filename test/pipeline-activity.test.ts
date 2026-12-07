// Status: DRAFT
import { describe, expect, it, vi } from 'vitest';
import { appendPipelineEvent, failPipelineRunIfRunning, finishPipelineRun, getPipelineRunEvents, listPipelineRuns, startPipelineRun } from '../src/dashboard/pipeline-activity.mjs';

describe('pipeline activity', () => {
  it('links a dashboard run to the same durable timeline as a CLI run', async () => {
    const db = { query: vi.fn().mockResolvedValue({ rows: [] }) };
    await startPipelineRun(db, { id: 'run-1', operation: 'scan', dashboardRunId: 'dashboard-1', scope: 'job_key' });
    await startPipelineRun(db, { id: 'run-2', operation: 'fill', scope: 'client_job' });
    expect(db.query.mock.calls[0]?.[1]).toEqual(['run-1', 'scan', 'dashboard', 'dashboard-1', 'job_key']);
    expect(db.query.mock.calls[1]?.[1]).toEqual(['run-2', 'fill', 'cli', null, 'client_job']);
    await appendPipelineEvent(db, { runId: 'run-1', jobKey: 'job_1', stage: 'login', status: 'failed', errorCode: 'otp_timeout' });
    expect(db.query.mock.calls[2]?.[1]).toEqual(['run-1', 'job_1', null, 'login', 'failed', 'otp_timeout', '{}']);
    await finishPipelineRun(db, 'run-1', 'completed_with_errors');
    expect(db.query.mock.calls[3]?.[1]).toEqual(['run-1', 'completed_with_errors']);
    await failPipelineRunIfRunning(db, 'run-1');
    expect(db.query.mock.calls[4]?.[0]).toContain("status='running'");
  });

  it('queries a date-filtered run and its own ordered events', async () => {
    const db = { query: vi.fn().mockResolvedValue({ rows: [{ id: 'run-1' }] }) };
    expect(await listPipelineRuns(db, { from: '2026-12-04', to: '2026-12-04' })).toEqual([{ id: 'run-1' }]);
    expect(db.query.mock.calls[0]?.[1]).toEqual(['2026-12-04', '2026-12-04', null, null]);
    await getPipelineRunEvents(db, 'run-1');
    expect(db.query.mock.calls[1]?.[1]).toEqual(['run-1']);
    expect(db.query.mock.calls[1]?.[0]).toContain('ORDER BY id ASC');
  });
});

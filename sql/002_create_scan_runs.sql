-- Status: DRAFT
-- Creates public.scan_runs and public.scan_run_items to track multi-worker
-- Oracle form scan batches and per-job/URL outcomes (applied manually by owner).

CREATE TABLE IF NOT EXISTS public.scan_runs (
  run_id UUID PRIMARY KEY,
  mode TEXT NOT NULL,
  args_summary TEXT,
  workers_count INTEGER NOT NULL,
  total_jobs INTEGER NOT NULL DEFAULT 0,
  succeeded_count INTEGER NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0,
  paused_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.scan_run_items (
  id BIGSERIAL PRIMARY KEY,
  run_id UUID NOT NULL REFERENCES public.scan_runs(run_id) ON DELETE CASCADE,
  job_key TEXT,
  job_url TEXT NOT NULL,
  tenant_host TEXT NOT NULL,
  worker_index INTEGER NOT NULL,
  status TEXT NOT NULL,
  error_code TEXT,
  error_message TEXT,
  duration_ms INTEGER,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_scan_run_items_run_id
  ON public.scan_run_items (run_id);

CREATE INDEX IF NOT EXISTS idx_scan_run_items_job_key_finished_at
  ON public.scan_run_items (job_key, finished_at DESC);

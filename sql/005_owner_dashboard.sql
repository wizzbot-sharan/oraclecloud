-- Status: DRAFT
-- Owner applies this reviewed, additive migration manually.
ALTER TABLE public.resolved_answers
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reviewed_scan_digest TEXT,
  ADD COLUMN IF NOT EXISTS reviewed_answers_digest TEXT;

CREATE TABLE IF NOT EXISTS public.dashboard_runs (
  id UUID PRIMARY KEY,
  command TEXT NOT NULL,
  scope JSONB NOT NULL,
  status TEXT NOT NULL,
  total_items INTEGER NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  error_code TEXT
);
CREATE TABLE IF NOT EXISTS public.dashboard_run_items (
  id BIGSERIAL PRIMARY KEY,
  run_id UUID NOT NULL REFERENCES public.dashboard_runs(id) ON DELETE CASCADE,
  job_key TEXT,
  applywizz_id TEXT,
  target_ref TEXT,
  status TEXT NOT NULL,
  error_code TEXT,
  capture_ref TEXT,
  finished_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_dashboard_runs_started ON public.dashboard_runs(started_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_dashboard_one_running ON public.dashboard_runs ((status)) WHERE status = 'running';
CREATE INDEX IF NOT EXISTS idx_dashboard_run_items_run ON public.dashboard_run_items(run_id);

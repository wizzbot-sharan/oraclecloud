-- Status: DRAFT
-- Owner applies manually after review.
CREATE TABLE IF NOT EXISTS public.pipeline_runs (
  id UUID PRIMARY KEY,
  operation TEXT NOT NULL CHECK (operation IN ('scan', 'resolve', 'fill')),
  source TEXT NOT NULL CHECK (source IN ('dashboard', 'cli')),
  dashboard_run_id UUID REFERENCES public.dashboard_runs(id) ON DELETE SET NULL,
  scope TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'running',
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.pipeline_events (
  id BIGSERIAL PRIMARY KEY,
  run_id UUID NOT NULL REFERENCES public.pipeline_runs(id) ON DELETE CASCADE,
  job_key TEXT,
  applywizz_id TEXT,
  stage TEXT NOT NULL,
  status TEXT NOT NULL,
  error_code TEXT,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pipeline_runs_started ON public.pipeline_runs(started_at DESC);
CREATE INDEX IF NOT EXISTS idx_pipeline_events_run ON public.pipeline_events(run_id, id);

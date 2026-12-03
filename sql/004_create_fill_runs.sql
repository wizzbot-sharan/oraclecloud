-- Status: DRAFT
-- Creates public.fill_runs and public.fill_run_items to track multi-worker
-- dry-run form fill batches and per-(job_key, applywizz_id) outcomes
-- (applied manually by owner per ADR-047).

CREATE TABLE IF NOT EXISTS public.fill_runs (
  run_id UUID PRIMARY KEY,
  mode TEXT NOT NULL,
  args_summary TEXT,
  workers_count INTEGER NOT NULL,
  total_jobs INTEGER NOT NULL DEFAULT 0,
  succeeded_count INTEGER NOT NULL DEFAULT 0,
  blocked_count INTEGER NOT NULL DEFAULT 0,
  timed_out_count INTEGER NOT NULL DEFAULT 0,
  paused_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.fill_run_items (
  id BIGSERIAL PRIMARY KEY,
  run_id UUID NOT NULL REFERENCES public.fill_runs(run_id) ON DELETE CASCADE,
  resolved_answer_id UUID,
  job_key TEXT,
  applywizz_id TEXT NOT NULL,
  job_url TEXT NOT NULL,
  tenant_host TEXT NOT NULL,
  worker_index INTEGER NOT NULL,
  status TEXT NOT NULL,
  filled_count INTEGER NOT NULL DEFAULT 0,
  prefilled_count INTEGER NOT NULL DEFAULT 0,
  skipped_count INTEGER NOT NULL DEFAULT 0,
  unmapped_count INTEGER NOT NULL DEFAULT 0,
  failing_question_key TEXT,
  failing_stage TEXT,
  error_code TEXT,
  error_message TEXT,
  report_path TEXT,
  captures_dir TEXT,
  duration_ms INTEGER,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_fill_run_items_run_id
  ON public.fill_run_items (run_id);

CREATE INDEX IF NOT EXISTS idx_fill_run_items_job_client_finished
  ON public.fill_run_items (job_key, applywizz_id, finished_at DESC);

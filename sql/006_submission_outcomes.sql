-- Status: DRAFT
-- Owner applies manually after review; never run on viewer startup.
ALTER TABLE public.fill_runs
  ADD COLUMN IF NOT EXISTS dashboard_run_id UUID REFERENCES public.dashboard_runs(id) ON DELETE SET NULL;

ALTER TABLE public.fill_run_items
  ADD COLUMN IF NOT EXISTS submission_outcome TEXT,
  ADD COLUMN IF NOT EXISTS submission_url TEXT,
  ADD COLUMN IF NOT EXISTS submission_reason TEXT;

CREATE TABLE IF NOT EXISTS public.submission_attempts (
  id UUID PRIMARY KEY,
  fill_run_id UUID NOT NULL REFERENCES public.fill_runs(run_id) ON DELETE RESTRICT,
  job_key TEXT NOT NULL,
  applywizz_id TEXT NOT NULL,
  posting_url TEXT NOT NULL,
  submission_outcome TEXT NOT NULL CHECK (submission_outcome IN ('submitting','submitted','success','failed','unknown')),
  reason_code TEXT,
  pre_submit_capture_ref TEXT,
  result_capture_ref TEXT,
  result_url TEXT,
  retry_authorized_at TIMESTAMPTZ,
  retry_reason TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  clicked_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  CHECK ((retry_authorized_at IS NULL) = (retry_reason IS NULL)),
  CHECK (retry_authorized_at IS NULL OR submission_outcome IN ('failed','unknown'))
);

CREATE INDEX IF NOT EXISTS idx_submission_attempts_run
  ON public.submission_attempts(fill_run_id, started_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS uq_submission_attempts_pair
  ON public.submission_attempts(job_key, LOWER(applywizz_id))
  WHERE retry_authorized_at IS NULL;

ALTER TABLE public.dashboard_run_items
  ADD COLUMN IF NOT EXISTS submission_outcome TEXT,
  ADD COLUMN IF NOT EXISTS submission_url TEXT,
  ADD COLUMN IF NOT EXISTS submission_reason TEXT,
  ADD COLUMN IF NOT EXISTS submission_pre_capture_ref TEXT,
  ADD COLUMN IF NOT EXISTS submission_result_capture_ref TEXT;

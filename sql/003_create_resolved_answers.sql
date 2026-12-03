-- Status: DRAFT
-- Creates public.resolved_answers to store per-(job_key, applywizz_id)
-- resolved answer sets, unresolved questions, and readiness status
-- (applied manually by owner per ADR-047).

CREATE TABLE IF NOT EXISTS public.resolved_answers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_key TEXT NOT NULL,
  applywizz_id TEXT NOT NULL,
  template_id TEXT,
  scan_digest TEXT NOT NULL,
  answers JSONB NOT NULL DEFAULT '[]'::jsonb,
  unresolved_questions JSONB NOT NULL DEFAULT '[]'::jsonb,
  tier_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_resolved_answers_job_client UNIQUE (job_key, applywizz_id)
);

CREATE INDEX IF NOT EXISTS idx_resolved_answers_status_updated
  ON public.resolved_answers (status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_resolved_answers_applywizz_id
  ON public.resolved_answers (applywizz_id);

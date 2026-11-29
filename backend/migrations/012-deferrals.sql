-- 012-deferrals.sql
-- Receiver "Later": the approver picks a date and Yesdrop re-asks on that date.
-- A deferral reuses the existing `scheduled` status + scheduled_send_at, so the
-- existing send-scheduled-requests cron performs the re-ask with no new job.

ALTER TABLE public.approval_requests
  ADD COLUMN IF NOT EXISTS max_deferral_days INTEGER NOT NULL DEFAULT 90,
  ADD COLUMN IF NOT EXISTS deferral_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS deferred_to TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deferred_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS first_sent_at TIMESTAMPTZ;

ALTER TABLE public.approval_requests
  DROP CONSTRAINT IF EXISTS approval_requests_max_deferral_days_check;
ALTER TABLE public.approval_requests
  ADD CONSTRAINT approval_requests_max_deferral_days_check
  CHECK (max_deferral_days BETWEEN 1 AND 365);

-- Only backfill rows that were actually sent. Drafts get first_sent_at when sent.
UPDATE public.approval_requests
SET first_sent_at = sent_at
WHERE first_sent_at IS NULL AND sent_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_approval_requests_deferred
  ON public.approval_requests(status, scheduled_send_at)
  WHERE status = 'scheduled' AND deferral_count > 0;

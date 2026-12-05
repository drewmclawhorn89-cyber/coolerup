CREATE TABLE public.subscription_trials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  plan_id TEXT NOT NULL CHECK (plan_id IN ('plus', 'pro', 'vip')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, plan_id)
);
GRANT SELECT ON public.subscription_trials TO authenticated;
GRANT ALL ON public.subscription_trials TO service_role;
ALTER TABLE public.subscription_trials ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owners can read their subscription trials"
ON public.subscription_trials FOR SELECT TO authenticated
USING (auth.uid() = user_id);

ALTER TABLE public.moderation_media_queue
ADD COLUMN IF NOT EXISTS priority BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX IF NOT EXISTS moderation_media_queue_priority_created_idx
ON public.moderation_media_queue (priority DESC, created_at ASC)
WHERE status = 'pending';

CREATE OR REPLACE FUNCTION public.profile_plan_badge(_handle TEXT)
RETURNS TEXT
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH target AS (
    SELECT id FROM public.profiles WHERE lower(handle) = lower(trim(_handle)) LIMIT 1
  ), available_plans AS (
    SELECT us.plan_id
    FROM public.user_subscriptions us
    JOIN target ON target.id = us.user_id
    WHERE us.status IN ('active', 'trialing')
      AND (us.expires_at IS NULL OR us.expires_at > NOW())
    UNION ALL
    SELECT st.plan_id
    FROM public.subscription_trials st
    JOIN target ON target.id = st.user_id
    WHERE st.expires_at > NOW()
    UNION ALL
    SELECT s.plan AS plan_id
    FROM public.subscriptions s
    JOIN target ON target.id = s.user_id
    WHERE s.is_lifetime = TRUE AND s.status = 'active'
  )
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM available_plans WHERE plan_id IN ('all', 'vip')) THEN 'vip'
    WHEN EXISTS (SELECT 1 FROM available_plans WHERE plan_id = 'pro') THEN 'pro'
    WHEN EXISTS (SELECT 1 FROM available_plans WHERE plan_id = 'plus') THEN 'plus'
    ELSE NULL
  END;
$$;
REVOKE ALL ON FUNCTION public.profile_plan_badge(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.profile_plan_badge(TEXT) TO anon, authenticated, service_role;
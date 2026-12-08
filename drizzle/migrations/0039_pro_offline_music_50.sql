CREATE OR REPLACE FUNCTION public.my_offline_entitlement() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
WITH plans AS (
 SELECT plan_id AS plan FROM public.user_subscriptions WHERE user_id=auth.uid() AND status IN ('active','trialing') AND (expires_at IS NULL OR expires_at>now())
 UNION SELECT plan_id FROM public.subscription_trials WHERE user_id=auth.uid() AND expires_at>now()
 UNION SELECT c.plan FROM public.redeemed_codes r JOIN public.subscription_codes c ON c.code=r.code WHERE r.user_id=auth.uid() AND r.cancelled_at IS NULL AND r.redeemed_at+(c.months || ' months')::interval>now()
 UNION SELECT plan FROM public.subscriptions WHERE user_id=auth.uid() AND status='active' AND is_lifetime=true
), ranked AS (SELECT plan FROM plans ORDER BY CASE plan WHEN 'all' THEN 4 WHEN 'vip' THEN 3 WHEN 'pro' THEN 2 WHEN 'plus' THEN 1 ELSE 0 END DESC LIMIT 1)
SELECT jsonb_build_object('video',public.has_role(auth.uid(),'admin') OR EXISTS(SELECT 1 FROM ranked WHERE plan IN ('plus','pro','vip','all')),'music',public.has_role(auth.uid(),'admin') OR EXISTS(SELECT 1 FROM ranked WHERE plan IN ('plus','pro','vip','all')),'video_limit',CASE WHEN EXISTS(SELECT 1 FROM ranked WHERE plan='plus') THEN 20 ELSE 50 END,'music_limit',CASE WHEN EXISTS(SELECT 1 FROM ranked WHERE plan='plus') THEN 20 WHEN EXISTS(SELECT 1 FROM ranked WHERE plan='pro') THEN 50 ELSE 2147483647 END);
$$; REVOKE ALL ON FUNCTION public.my_offline_entitlement() FROM PUBLIC, anon; GRANT EXECUTE ON FUNCTION public.my_offline_entitlement() TO authenticated, service_role;
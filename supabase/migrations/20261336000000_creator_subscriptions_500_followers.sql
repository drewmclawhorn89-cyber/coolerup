-- Lower Creator subscriptions follower requirement from 10,000 to 500 followers
-- while keeping account verification at 10,000 followers.

CREATE OR REPLACE FUNCTION public.guard_creator_offer_followers()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.enabled AND (TG_OP = 'INSERT' OR NOT OLD.enabled)
     AND NOT public.is_admin() AND public.follower_count(NEW.creator_id) < 500 THEN
    RAISE EXCEPTION 'You need at least 500 followers to turn on creator subscriptions.';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS guard_creator_offer_followers ON public.creator_subscription_settings;
CREATE TRIGGER guard_creator_offer_followers
BEFORE INSERT OR UPDATE ON public.creator_subscription_settings
FOR EACH ROW EXECUTE FUNCTION public.guard_creator_offer_followers();

UPDATE public.creator_subscription_settings s
SET enabled = false, updated_at = now()
WHERE s.enabled
  AND public.follower_count(s.creator_id) < 500
  AND NOT EXISTS (
    SELECT 1 FROM public.user_roles r WHERE r.user_id = s.creator_id AND r.role = 'admin'
  );

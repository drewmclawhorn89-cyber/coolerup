CREATE INDEX IF NOT EXISTS follows_following_lower_idx ON public.follows (lower(following_username));

CREATE OR REPLACE FUNCTION public.follower_count(_user_id uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT count(*)::int FROM public.follows f
  JOIN public.profiles p ON lower(f.following_username) = lower(p.handle)
  WHERE p.id = _user_id
$$;
REVOKE EXECUTE ON FUNCTION public.follower_count(uuid) FROM public;
GRANT EXECUTE ON FUNCTION public.follower_count(uuid) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.guard_verification_followers()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status = 'pending' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'pending')
     AND NOT public.is_admin() AND public.follower_count(NEW.user_id) < 10000 THEN
    RAISE EXCEPTION 'You need at least 10,000 followers to request verification.';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_verification_followers BEFORE INSERT OR UPDATE ON public.account_verification_requests
FOR EACH ROW EXECUTE FUNCTION public.guard_verification_followers();

CREATE OR REPLACE FUNCTION public.guard_creator_offer_followers()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.enabled AND (TG_OP = 'INSERT' OR NOT OLD.enabled)
     AND NOT public.is_admin() AND public.follower_count(NEW.creator_id) < 10000 THEN
    RAISE EXCEPTION 'You need at least 10,000 followers to turn on creator subscriptions.';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_creator_offer_followers BEFORE INSERT OR UPDATE ON public.creator_subscription_settings
FOR EACH ROW EXECUTE FUNCTION public.guard_creator_offer_followers();

UPDATE public.creator_subscription_settings s SET enabled = false, updated_at = now()
WHERE s.enabled AND public.follower_count(s.creator_id) < 10000
  AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = s.creator_id AND r.role = 'admin');
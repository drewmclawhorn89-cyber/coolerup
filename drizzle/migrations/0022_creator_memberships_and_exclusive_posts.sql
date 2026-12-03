CREATE TABLE public.creator_memberships (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 creator_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
 subscriber_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
 environment text NOT NULL CHECK(environment IN ('sandbox','live')),
 stripe_subscription_id text NOT NULL UNIQUE,
 stripe_customer_id text NOT NULL,
 status text NOT NULL,
 paid_until timestamptz,
 cancel_at_period_end boolean NOT NULL DEFAULT false,
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(creator_id <> subscriber_id)
);
GRANT SELECT ON public.creator_memberships TO authenticated;
GRANT ALL ON public.creator_memberships TO service_role;
ALTER TABLE public.creator_memberships ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members read own subscriptions" ON public.creator_memberships FOR SELECT TO authenticated USING(subscriber_id=auth.uid());
CREATE INDEX creator_membership_access_idx ON public.creator_memberships(creator_id,subscriber_id,environment,paid_until);
CREATE FUNCTION public.has_creator_membership(_creator uuid,_environment text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT NOT public.is_banned_uid(auth.uid()) AND NOT public.is_banned_uid(_creator) AND EXISTS(SELECT 1 FROM public.creator_memberships WHERE creator_id=_creator AND subscriber_id=auth.uid() AND environment=_environment AND paid_until>now() AND status IN ('active','past_due','canceled'))
$$;
REVOKE ALL ON FUNCTION public.has_creator_membership(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.has_creator_membership(uuid,text) TO authenticated,service_role;
CREATE TABLE public.creator_member_posts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 creator_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
 environment text NOT NULL CHECK(environment IN ('sandbox','live')),
 caption text NOT NULL DEFAULT '' CHECK(length(caption)<=1800),
 media_path text NOT NULL UNIQUE,
 media_type text NOT NULL CHECK(media_type IN ('video','image')),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(media_path LIKE creator_id::text || '/' || environment || '/%')
);
GRANT SELECT,INSERT,DELETE ON public.creator_member_posts TO authenticated;
GRANT ALL ON public.creator_member_posts TO service_role;
ALTER TABLE public.creator_member_posts ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Creators read own member posts" ON public.creator_member_posts FOR SELECT TO authenticated USING(creator_id=auth.uid());
CREATE POLICY "Paid members read member posts" ON public.creator_member_posts FOR SELECT TO authenticated USING(public.has_creator_membership(creator_id,environment));
CREATE POLICY "Creators publish own member posts" ON public.creator_member_posts FOR INSERT TO authenticated WITH CHECK(creator_id=auth.uid() AND NOT public.is_banned_uid(auth.uid()) AND EXISTS(SELECT 1 FROM public.creator_subscription_settings WHERE creator_id=auth.uid() AND enabled));
CREATE POLICY "Creators delete own member posts" ON public.creator_member_posts FOR DELETE TO authenticated USING(creator_id=auth.uid());
CREATE FUNCTION public.validate_creator_member_post() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF public.am_classify(NEW.caption,'post') IS NOT NULL THEN RAISE EXCEPTION 'This post contains content that is not allowed on Coolerup.'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.validate_creator_member_post() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER creator_member_posts_safety BEFORE INSERT ON public.creator_member_posts FOR EACH ROW EXECUTE FUNCTION public.validate_creator_member_post();
CREATE TRIGGER creator_member_posts_mute_guard BEFORE INSERT ON public.creator_member_posts FOR EACH ROW EXECUTE FUNCTION public.am_mute_guard();
CREATE INDEX creator_member_posts_page_idx ON public.creator_member_posts(creator_id,environment,created_at DESC);
CREATE POLICY "Creators upload private member media" ON storage.objects FOR INSERT TO authenticated WITH CHECK(bucket_id='members-only' AND (storage.foldername(name))[1]=auth.uid()::text AND (storage.foldername(name))[2] IN ('sandbox','live') AND NOT public.is_banned_uid(auth.uid()));
CREATE POLICY "Creators read private member media" ON storage.objects FOR SELECT TO authenticated USING(bucket_id='members-only' AND (storage.foldername(name))[1]=auth.uid()::text);
CREATE POLICY "Paid members read private member media" ON storage.objects FOR SELECT TO authenticated USING(bucket_id='members-only' AND EXISTS(SELECT 1 FROM public.creator_member_posts p WHERE p.media_path=name AND public.has_creator_membership(p.creator_id,p.environment)));
CREATE POLICY "Creators delete private member media" ON storage.objects FOR DELETE TO authenticated USING(bucket_id='members-only' AND (storage.foldername(name))[1]=auth.uid()::text);
CREATE TABLE public.account_verification_requests (
 user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
 category text NOT NULL CHECK (category IN ('creator','business','public_figure')),
 evidence_url text NOT NULL CHECK (length(evidence_url) <= 500 AND evidence_url ~ '^https://[^/@[:space:]]+([/?#]|$)'),
 explanation text NOT NULL CHECK (length(explanation) BETWEEN 20 AND 2000),
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
 submitted_at timestamptz NOT NULL DEFAULT now(),
 reviewed_at timestamptz,
 reviewed_by uuid,
 review_reason text CHECK (length(review_reason) <= 1000)
);
GRANT SELECT ON public.account_verification_requests TO authenticated;
GRANT ALL ON public.account_verification_requests TO service_role;
ALTER TABLE public.account_verification_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Own verification requests" ON public.account_verification_requests FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY "Admin verification queue" ON public.account_verification_requests FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));

CREATE TABLE public.account_verification_badges (
 user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
 verified_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.account_verification_badges TO anon, authenticated;
GRANT ALL ON public.account_verification_badges TO service_role;
ALTER TABLE public.account_verification_badges ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Public approved badges" ON public.account_verification_badges FOR SELECT TO anon, authenticated USING (true);

CREATE FUNCTION public.submit_account_verification(_category text, _evidence_url text, _explanation text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _uid uuid := auth.uid(); _old_status text;
BEGIN
 IF _uid IS NULL THEN RAISE EXCEPTION 'Sign in to request verification'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _uid AND NOT coalesce(is_banned,false) AND NOT coalesce(hidden,false)) OR public.is_banned_uid(_uid) THEN RAISE EXCEPTION 'This account cannot request verification'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(_uid::text, 41));
 SELECT status INTO _old_status FROM public.account_verification_requests WHERE user_id = _uid FOR UPDATE;
 IF _old_status IN ('pending','approved') THEN RAISE EXCEPTION 'Your account is already verified or has a request in review'; END IF;
 IF _category IS NULL OR _evidence_url IS NULL OR _explanation IS NULL THEN RAISE EXCEPTION 'Complete all verification fields'; END IF;
 INSERT INTO public.account_verification_requests(user_id,category,evidence_url,explanation)
 VALUES (_uid,_category,btrim(_evidence_url),btrim(_explanation))
 ON CONFLICT (user_id) DO UPDATE SET category=excluded.category,evidence_url=excluded.evidence_url,explanation=excluded.explanation,status='pending',submitted_at=now(),reviewed_at=NULL,reviewed_by=NULL,review_reason=NULL;
END $$;
REVOKE ALL ON FUNCTION public.submit_account_verification(text,text,text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.submit_account_verification(text,text,text) TO authenticated;

CREATE FUNCTION public.review_account_verification(_user_id uuid, _approve boolean, _reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _status text;
BEGIN
 IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(),'admin') THEN RAISE EXCEPTION 'Admin access required'; END IF;
 IF _approve IS NULL THEN RAISE EXCEPTION 'Choose an approval decision'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(_user_id::text, 41));
 SELECT status INTO _status FROM public.account_verification_requests WHERE user_id = _user_id FOR UPDATE;
 IF _status IS NULL OR (_approve AND _status <> 'pending') OR (NOT _approve AND _status NOT IN ('pending','approved')) THEN RAISE EXCEPTION 'This request has already been reviewed'; END IF;
 IF NOT _approve AND coalesce(length(btrim(_reason)),0) = 0 THEN RAISE EXCEPTION 'Give a reason for declining or removing verification'; END IF;
 IF _approve AND (public.is_banned_uid(_user_id) OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=_user_id AND NOT coalesce(is_banned,false) AND NOT coalesce(hidden,false))) THEN RAISE EXCEPTION 'This account cannot be verified'; END IF;
 UPDATE public.account_verification_requests SET status=CASE WHEN _approve THEN 'approved' ELSE 'rejected' END,reviewed_at=now(),reviewed_by=auth.uid(),review_reason=CASE WHEN _approve THEN NULL ELSE btrim(_reason) END WHERE user_id=_user_id;
 IF _approve THEN
 INSERT INTO public.account_verification_badges(user_id) VALUES (_user_id) ON CONFLICT(user_id) DO UPDATE SET verified_at=now();
 ELSE DELETE FROM public.account_verification_badges WHERE user_id=_user_id;
 END IF;
END $$;
REVOKE ALL ON FUNCTION public.review_account_verification(uuid,boolean,text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.review_account_verification(uuid,boolean,text) TO authenticated;

CREATE FUNCTION public.public_verified_accounts()
RETURNS TABLE(user_id uuid, handle text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
 SELECT b.user_id,p.handle FROM public.account_verification_badges b JOIN public.profiles p ON p.id=b.user_id
 WHERE p.handle IS NOT NULL AND NOT coalesce(p.hidden,false) AND NOT coalesce(p.is_banned,false) AND NOT public.is_banned_uid(p.id)
$$;
REVOKE ALL ON FUNCTION public.public_verified_accounts() FROM public;
GRANT EXECUTE ON FUNCTION public.public_verified_accounts() TO anon,authenticated;
COMMENT ON TABLE public.account_verification_badges IS 'Public account badges, awarded only through admin-reviewed account requests; unrelated to age verification or permissions.';
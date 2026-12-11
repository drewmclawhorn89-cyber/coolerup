CREATE TABLE public.account_access_regions (
 user_id uuid PRIMARY KEY,
 country_code text NOT NULL CHECK (country_code ~ '^[A-Z]{2}$'),
 checked_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.account_access_regions TO authenticated;
GRANT ALL ON public.account_access_regions TO service_role;
ALTER TABLE public.account_access_regions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Read own access region" ON public.account_access_regions FOR SELECT TO authenticated USING ((select auth.uid()) = user_id);
CREATE OR REPLACE FUNCTION public.account_id_required(_uid uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
 SELECT NOT EXISTS (SELECT 1 FROM public.account_access_regions r WHERE r.user_id = _uid AND r.country_code <> 'GB');
$$;
REVOKE EXECUTE ON FUNCTION public.account_id_required(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.account_id_required(uuid) TO authenticated, service_role;
CREATE OR REPLACE FUNCTION public.account_id_approved(_uid uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
 SELECT _uid IS NOT NULL AND (
 NOT public.account_id_required(_uid)
 OR public.has_role(_uid, 'admin')
 OR EXISTS (SELECT 1 FROM public.bot_accounts b WHERE b.user_id = _uid)
 OR EXISTS (SELECT 1 FROM public.age_verifications v WHERE v.user_id = _uid AND v.status = 'approved' AND v.id_date_of_birth IS NOT NULL AND v.submitted_at >= public.id_check_started_at())
 );
$$;
REVOKE EXECUTE ON FUNCTION public.account_id_approved(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.account_id_approved(uuid) TO authenticated, service_role;
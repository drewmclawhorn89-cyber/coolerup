CREATE OR REPLACE FUNCTION public.account_id_required(_uid uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
 SELECT EXISTS (SELECT 1 FROM public.account_access_regions r WHERE r.user_id = _uid AND r.country_code = 'GB');
$$;
REVOKE EXECUTE ON FUNCTION public.account_id_required(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.account_id_required(uuid) TO authenticated, service_role;
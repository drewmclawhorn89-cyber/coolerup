GRANT SELECT (profile_visibility) ON public.profiles TO anon, authenticated;
GRANT UPDATE (profile_visibility) ON public.profiles TO authenticated;
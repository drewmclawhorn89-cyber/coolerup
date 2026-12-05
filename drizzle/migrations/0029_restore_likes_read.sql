GRANT SELECT ON public.likes TO anon, authenticated;
CREATE POLICY "likes are readable" ON public.likes FOR SELECT TO anon, authenticated USING (true);
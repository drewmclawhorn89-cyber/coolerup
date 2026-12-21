DROP POLICY IF EXISTS "listings from non-banned sellers" ON public.marketplace_items;
CREATE POLICY "marketplace access requires 100 followers"
  ON public.marketplace_items FOR SELECT TO anon, authenticated
  USING (
    auth.uid() IS NOT NULL
    AND (NOT public.is_banned_uid(user_id) OR auth.uid() = user_id)
    AND ((SELECT public.is_admin()) OR (SELECT public.follower_count((SELECT auth.uid()))) >= 100)
  );

DROP POLICY IF EXISTS "Users create own listings" ON public.marketplace_items;
CREATE POLICY "marketplace listing creation requires 100 followers"
  ON public.marketplace_items FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND ((SELECT public.is_admin()) OR (SELECT public.follower_count((SELECT auth.uid()))) >= 100)
  );

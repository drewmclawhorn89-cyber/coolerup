DROP POLICY IF EXISTS "dm send as self" ON public.direct_messages;
CREATE POLICY "dm send as self" ON public.direct_messages
FOR INSERT TO authenticated
WITH CHECK (
  from_id = (SELECT auth.uid())
  AND length(message) <= 2000
  AND (
    length(btrim(message)) >= 1
    OR NULLIF(btrim(gif_url), '') IS NOT NULL
    OR NULLIF(btrim(media_url), '') IS NOT NULL
  )
  AND EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = (SELECT auth.uid()) AND p.handle = direct_messages.from_username
  )
  AND EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = direct_messages.to_id AND p.handle = direct_messages.to_username
  )
);
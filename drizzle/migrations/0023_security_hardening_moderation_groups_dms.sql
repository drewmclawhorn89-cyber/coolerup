-- 1. Privileged moderation functions: server/trigger only
REVOKE EXECUTE ON FUNCTION public.safety_takedown(text, uuid, text, text, uuid, jsonb, text, boolean, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.safety_restore(text, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.am_hide(text, uuid, text, text, uuid, jsonb, text, boolean, integer) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.am_restore(text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.safety_sweep(integer) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.safety_apply_media_verdict(text, uuid, jsonb, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.safety_takedown(text, uuid, text, text, uuid, jsonb, text, boolean, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.safety_restore(text, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.am_hide(text, uuid, text, text, uuid, jsonb, text, boolean, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.am_restore(text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.safety_sweep(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.safety_apply_media_verdict(text, uuid, jsonb, text, text) TO service_role;

-- 2. Drop always-true moderation policies (moderation runs as SECURITY DEFINER)
DROP POLICY IF EXISTS "Auto Ban can update hidden" ON public.comments;
DROP POLICY IF EXISTS "auto moderation can hide" ON public.comments;
DROP POLICY IF EXISTS "auto moderation can hide" ON public.dating_messages;
DROP POLICY IF EXISTS "auto moderation can hide" ON public.dating_profiles;
DROP POLICY IF EXISTS "Auto Ban can update hidden" ON public.direct_messages;
DROP POLICY IF EXISTS "auto moderation can hide" ON public.direct_messages;
DROP POLICY IF EXISTS "Auto Ban can update hidden" ON public.full_video_comments;
DROP POLICY IF EXISTS "auto moderation can hide" ON public.full_video_comments;
DROP POLICY IF EXISTS "Auto Ban can update hidden" ON public.full_videos;
DROP POLICY IF EXISTS "auto moderation can hide" ON public.full_videos;
DROP POLICY IF EXISTS "auto moderation can hide" ON public.gifs;
DROP POLICY IF EXISTS "auto moderation can hide" ON public.group_post_comments;
DROP POLICY IF EXISTS "auto moderation can hide" ON public.group_posts;
DROP POLICY IF EXISTS "Auto Ban can insert hidden" ON public.hidden_content;
DROP POLICY IF EXISTS "Auto Ban can update hidden" ON public.hidden_content;
DROP POLICY IF EXISTS "auto moderation can log" ON public.hidden_content;
DROP POLICY IF EXISTS "auto moderation can update log" ON public.hidden_content;
DROP POLICY IF EXISTS "auto moderation can hide" ON public.marketplace_items;
DROP POLICY IF EXISTS "Auto Ban can update hidden" ON public.messages;
DROP POLICY IF EXISTS "auto moderation can hide" ON public.messages;
DROP POLICY IF EXISTS "Auto Ban can update hidden" ON public.profiles;
DROP POLICY IF EXISTS "auto moderation can hide" ON public.profiles;
DROP POLICY IF EXISTS "auto moderation can queue" ON public.review_queue;
DROP POLICY IF EXISTS "auto moderation can hide" ON public.sounds;
DROP POLICY IF EXISTS "auto moderation can hide" ON public.stories;
DROP POLICY IF EXISTS "Auto Ban can update hidden" ON public.videos;
DROP POLICY IF EXISTS "auto moderation can hide" ON public.videos;
DROP POLICY IF EXISTS "auto moderation can warn" ON public.warnings;

-- 3. DMs: only sender deletes
DROP POLICY IF EXISTS "Anyone can delete DM" ON public.direct_messages;
CREATE POLICY "dm delete own sent" ON public.direct_messages FOR DELETE TO authenticated USING (from_id = auth.uid());

-- 4. App plans: users can't self-activate
DROP POLICY IF EXISTS user_subscriptions_insert_own ON public.user_subscriptions;
DROP POLICY IF EXISTS user_subscriptions_update_own ON public.user_subscriptions;
CREATE POLICY user_subscriptions_insert_own ON public.user_subscriptions FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id AND status <> 'active');
CREATE POLICY user_subscriptions_update_own ON public.user_subscriptions FOR UPDATE TO authenticated
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id AND status <> 'active');

-- 5. Groups
DROP POLICY IF EXISTS "users join groups" ON public.group_members;
CREATE POLICY "users join groups" ON public.group_members FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = user_id AND (
      role = 'pending'
      OR (role = 'member' AND EXISTS (SELECT 1 FROM public.groups g WHERE g.id = group_id AND g.privacy = 'public'))
      OR public.is_group_admin(group_id)
    )
  );

CREATE OR REPLACE FUNCTION public.is_group_member(gid uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  select exists (
    select 1 from public.group_members m
    where m.group_id = gid and m.user_id = auth.uid()
      and m.role in ('member','moderator','admin','owner')
  );
$$;

DROP POLICY IF EXISTS "Group posts visible in public groups or to members" ON public.group_posts;
CREATE POLICY "Group posts visible in public groups or to members" ON public.group_posts FOR SELECT TO anon, authenticated
  USING (
    public.is_group_member(group_id)
    OR EXISTS (SELECT 1 FROM public.groups g WHERE g.id = group_posts.group_id AND g.privacy = 'public')
  );

-- 6. Sounds: uses_count is server-maintained
CREATE OR REPLACE FUNCTION public.protect_sound_uses_count()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public'
AS $$
begin
  if current_user in ('authenticated','anon') and new.uses_count is distinct from old.uses_count then
    new.uses_count := old.uses_count;
  end if;
  return new;
end;
$$;
DROP TRIGGER IF EXISTS protect_sound_uses_count ON public.sounds;
CREATE TRIGGER protect_sound_uses_count BEFORE UPDATE ON public.sounds
  FOR EACH ROW EXECUTE FUNCTION public.protect_sound_uses_count();

-- 7. DM media storage bound to uploader
DROP POLICY IF EXISTS "Upload DM media" ON storage.objects;
DROP POLICY IF EXISTS "Update DM media" ON storage.objects;
DROP POLICY IF EXISTS "Delete DM media" ON storage.objects;
CREATE POLICY "Upload DM media" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'direct-messages' AND owner_id = auth.uid()::text);
CREATE POLICY "Update DM media" ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'direct-messages' AND owner_id = auth.uid()::text)
  WITH CHECK (bucket_id = 'direct-messages' AND owner_id = auth.uid()::text);
CREATE POLICY "Delete DM media" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'direct-messages' AND owner_id = auth.uid()::text);
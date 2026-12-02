-- ============================================================================
-- REMOVE AUTO BAN  ·  20261315000000_remove_auto_ban.sql
-- ----------------------------------------------------------------------------
-- Takes Auto Ban completely off the database. Run once in the Supabase SQL
-- Editor (supabase.com -> SQL Editor -> New query -> paste -> Run).
--
-- WHAT THIS DOES
--   * Drops every Auto Ban trigger (the things that automatically hid content).
--   * Drops every Auto Ban function (safety_*, admin_hidden_content, ...).
--   * Drops the Auto Ban tables (hidden_content, moderation_allowlist,
--     moderation_media_queue).
--   * Drops the Auto Ban visibility policies so nothing is hidden by them.
--   * Puts back anything Auto Ban had taken down (hidden_reason 'Auto Ban%'),
--     with the same likes and views, because nothing was ever hard-deleted.
--
-- WHAT THIS DOES NOT TOUCH
--   * The separate "author is banned" feature (banned_users / user_strikes /
--     the "banned authors are hidden" policies) keeps working.
--   * No videos, comments, likes, follows or DMs are deleted.
--   * Reports and manual bans are untouched.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Drop the Auto Ban triggers on every surface.
-- ----------------------------------------------------------------------------
do $$
declare
  r record;
begin
  for r in
    select tgname, c.relname
      from pg_trigger t
      join pg_class c on c.oid = t.tgrelid
      join pg_namespace n on n.oid = c.relnamespace
     where not t.tgisinternal
       and n.nspname = 'public'
       and (
         t.tgname like '%_safety_guard'
         or t.tgname like '%_safety_enforce'
         or t.tgname like '%_safety_media'
         or t.tgname like 'safety_%'
         or t.tgname like '%_safety_guard_insert'
         or t.tgname like '%_safety_guard_update'
       )
  loop
    execute format('drop trigger if exists %I on public.%I', r.tgname, r.relname);
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- 2. Put back anything Auto Ban took down. Nothing was hard-deleted, so the
--    original rows are still there and come back with the same likes/views.
-- ----------------------------------------------------------------------------
do $$
declare
  t text;
  n bigint;
  has_reason boolean;
begin
  foreach t in array array[
    'videos','full_videos','comments','full_video_comments',
    'direct_messages','messages','profiles','stories',
    'group_posts','group_post_comments','gifs','marketplace_items',
    'sounds','live_chat_messages','dating_profiles','dating_messages'
  ]
  loop
    if to_regclass('public.' || t) is null then continue; end if;

    select exists (
      select 1 from information_schema.columns
       where table_schema = 'public' and table_name = t
         and column_name = 'hidden_reason'
    ) into has_reason;

    if not has_reason then continue; end if;

    execute format(
      'update public.%I
          set hidden_at = null,
              hidden = false,
              hidden_reason = null,
              hidden_by = null
        where hidden_reason ilike ''Auto Ban%%''', t);
    get diagnostics n = row_count;
    if n > 0 then
      raise notice 'Restored % row(s) in % that Auto Ban had taken down.', n, t;
    end if;
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- 3. Drop the Auto Ban visibility policies. The ban feature keeps its own
--    "banned authors are hidden" policies, so those are left alone.
-- ----------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'videos','full_videos','comments','full_video_comments',
    'direct_messages','messages','profiles','stories',
    'group_posts','group_post_comments','gifs','marketplace_items',
    'sounds','live_chat_messages','dating_profiles','dating_messages'
  ]
  loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('drop policy if exists %I on public.%I', t || '_visibility_guard', t);
    execute format('drop policy if exists %I on public.%I', t || '_public_read', t);
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- 4. Drop the Auto Ban functions. Shared helpers (norm_handle, is_admin_uid,
--    is_owner_uid) are left in place because other features use them.
-- ----------------------------------------------------------------------------
do $$
declare
  fn text;
  fns text[] := array[
    'safety_takedown','safety_restore','safety_sweep','safety_check',
    'safety_classify','safety_reason','safety_normalize','safety_has_word',
    'safety_guard_generic','safety_enforce_after_insert','safety_media_rescan',
    'safety_enqueue_media','safety_apply_media_verdict','safety_media_failed',
    'safety_is_allowlisted','safety_is_owner_handle','safety_bot_uid',
    'safety_table_for','safety_owner_id_for','safety_text_for',
    'safety_preview_for','safety_media_for','safety_mirror_hidden',
    'safety_log','safety_bot_sweep',
    'safety_guard_video','safety_guard_comment','safety_guard_dm',
    'safety_guard_message','safety_guard_profile','safety_guard_full_video',
    'admin_hidden_content','admin_restore_hidden','admin_keep_hidden',
    'admin_restore_all_auto_banned','admin_hide_content',
    'admin_unhide_video','auto_moderate','moderation_media_pending',
    'purge_hidden_videos','restore_all_taken_down_content'
  ];
  sig record;
begin
  foreach fn in array fns
  loop
    for sig in
      select p.oid::regprocedure as ident
        from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = fn
    loop
      execute format('drop function if exists %s cascade', sig.ident);
    end loop;
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- 5. Drop the Auto Ban tables.
-- ----------------------------------------------------------------------------
drop table if exists public.hidden_content cascade;
drop table if exists public.moderation_allowlist cascade;
drop table if exists public.moderation_media_queue cascade;

-- ----------------------------------------------------------------------------
-- 6. Make sure the feed is not left filtered by a stale hidden flag.
-- ----------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['videos','full_videos','comments','direct_messages','profiles']
  loop
    if to_regclass('public.' || t) is null then continue; end if;
    if exists (select 1 from information_schema.columns
                where table_schema='public' and table_name=t and column_name='hidden') then
      execute format('update public.%I set hidden = false where hidden is true
                        and (hidden_reason is null or hidden_reason ilike ''Auto Ban%%'')', t);
    end if;
  end loop;
end $$;

do $$
begin
  raise notice 'Auto Ban removed. Content it took down has been restored.';
end $$;

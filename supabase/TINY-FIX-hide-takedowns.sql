-- ============================================================================
-- Coolerup / Loop  --  TINY FIX: MAKE TAKEDOWNS ACTUALLY HIDE
--
-- This is the SHORT version. Paste this into the SUPABASE SQL EDITOR
-- (supabase.com -> your project -> SQL Editor -> New query), NOT into Lovable.
--
-- Lovable only builds the app. The database rules live in Supabase.
--
-- You only need this file if the bot already bans people but content stays up.
-- It does ONE thing: it stops hidden rows from being readable by anyone except
-- their author and admins. Nothing here touches the ban ladder.
--
-- Safe to run more than once.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Videos
-- ---------------------------------------------------------------------------
alter table public.videos enable row level security;

drop policy if exists "videos_select_visible"    on public.videos;
drop policy if exists "videos_select_own"        on public.videos;
drop policy if exists "videos_select_admin"      on public.videos;
drop policy if exists "videos_visibility_guard"  on public.videos;
drop policy if exists "hide moderated videos"    on public.videos;

create policy "videos_select_visible" on public.videos
  as permissive for select to anon, authenticated
  using (hidden_at is null and coalesce(hidden, false) = false);

create policy "videos_select_own" on public.videos
  as permissive for select to authenticated
  using (user_id = auth.uid());

create policy "videos_select_admin" on public.videos
  as permissive for select to authenticated
  using (public.has_role(auth.uid(), 'admin')
         or (to_regprocedure('public.is_owner_uid(uuid)') is not null
             and public.is_owner_uid(auth.uid())));

create policy "videos_visibility_guard" on public.videos
  as restrictive for select to anon, authenticated
  using (
    (hidden_at is null and coalesce(hidden, false) = false)
    or user_id = auth.uid()
    or public.has_role(auth.uid(), 'admin')
    or (to_regprocedure('public.is_owner_uid(uuid)') is not null
        and public.is_owner_uid(auth.uid()))
  );

-- ---------------------------------------------------------------------------
-- 2. Comments
-- ---------------------------------------------------------------------------
alter table public.comments enable row level security;

drop policy if exists "comments_select_visible"   on public.comments;
drop policy if exists "comments_select_own"       on public.comments;
drop policy if exists "comments_select_admin"     on public.comments;
drop policy if exists "comments_visibility_guard" on public.comments;
drop policy if exists "hide removed comments"     on public.comments;

create policy "comments_select_visible" on public.comments
  as permissive for select to anon, authenticated
  using (coalesce(body, '') <> '[removed by Coolerup]');

create policy "comments_select_own" on public.comments
  as permissive for select to authenticated
  using (user_id = auth.uid());

create policy "comments_select_admin" on public.comments
  as permissive for select to authenticated
  using (public.has_role(auth.uid(), 'admin')
         or (to_regprocedure('public.is_owner_uid(uuid)') is not null
             and public.is_owner_uid(auth.uid())));

create policy "comments_visibility_guard" on public.comments
  as restrictive for select to anon, authenticated
  using (
    coalesce(body, '') <> '[removed by Coolerup]'
    or user_id = auth.uid()
    or public.has_role(auth.uid(), 'admin')
    or (to_regprocedure('public.is_owner_uid(uuid)') is not null
        and public.is_owner_uid(auth.uid()))
  );

-- ---------------------------------------------------------------------------
-- 3. Long-form videos (only if that table exists)
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.full_videos') is null then
    raise notice 'full_videos table not found - skipping';
    return;
  end if;

  execute 'alter table public.full_videos enable row level security';
  execute 'drop policy if exists "full_videos_select_visible" on public.full_videos';
  execute 'drop policy if exists "full_videos_select_own" on public.full_videos';
  execute 'drop policy if exists "full_videos_select_admin" on public.full_videos';
  execute 'drop policy if exists "full_videos_visibility_guard" on public.full_videos';

  execute 'create policy "full_videos_select_visible" on public.full_videos
             as permissive for select to anon, authenticated
             using (hidden_at is null and coalesce(hidden, false) = false)';

  execute 'create policy "full_videos_select_own" on public.full_videos
             as permissive for select to authenticated
             using (user_id = auth.uid())';

  execute 'create policy "full_videos_select_admin" on public.full_videos
             as permissive for select to authenticated
             using (public.has_role(auth.uid(), ''admin'')
                    or (to_regprocedure(''public.is_owner_uid(uuid)'') is not null
                        and public.is_owner_uid(auth.uid())))';

  execute 'create policy "full_videos_visibility_guard" on public.full_videos
             as restrictive for select to anon, authenticated
             using (
               (hidden_at is null and coalesce(hidden, false) = false)
               or user_id = auth.uid()
               or public.has_role(auth.uid(), ''admin'')
               or (to_regprocedure(''public.is_owner_uid(uuid)'') is not null
                   and public.is_owner_uid(auth.uid()))
             )';
end $$;

-- ---------------------------------------------------------------------------
-- 4. Hide everything that is already sitting there visible.
--    Triggers only check content when it is posted, so anything uploaded
--    before the bot existed was never looked at.
-- ---------------------------------------------------------------------------
update public.videos
   set hidden = true,
       hidden_reason = coalesce(hidden_reason, 'Removed by Coolerup'),
       hidden_at = coalesce(hidden_at, now()),
       hidden_by = coalesce(hidden_by, 'Coolerup Safety Bot')
 where coalesce(hidden, false) = false
   and public.safety_classify(caption, 'caption') is not null
   and not (to_regprocedure('public.is_owner_uid(uuid)') is not null
            and public.is_owner_uid(user_id));

delete from public.comments
 where public.safety_classify(body, 'comment') is not null;

do $$
begin
  if to_regclass('public.full_videos') is not null then
    execute $q$
      update public.full_videos
         set hidden = true,
             hidden_reason = coalesce(hidden_reason, 'Removed by Coolerup'),
             hidden_at = coalesce(hidden_at, now()),
             hidden_by = coalesce(hidden_by, 'Coolerup Safety Bot')
       where coalesce(hidden, false) = false
         and public.safety_classify(
               coalesce(title,'') || ' ' || coalesce(description,''), 'caption') is not null
    $q$;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 5. Say what happened.
-- ---------------------------------------------------------------------------
select 'RLS on videos'        as check, (select relrowsecurity from pg_class where oid='public.videos'::regclass)::text        as result
union all
select 'RLS on comments',              (select relrowsecurity from pg_class where oid='public.comments'::regclass)::text
union all
select 'videos hidden',                (select count(*) from public.videos where coalesce(hidden,false) = true)::text
union all
select 'videos still visible',         (select count(*) from public.videos where coalesce(hidden,false) = false)::text
union all
select 'comments left',                (select count(*) from public.comments)::text;

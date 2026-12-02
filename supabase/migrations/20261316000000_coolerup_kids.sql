-- ===========================================================================
-- 20261316000000 · COOLERUP KIDS MODE & PARENT CONTROLS
--
-- Strictly additive. Zero deletions of existing videos, likes, follows, or
-- comments. Nothing is kid-safe by default (`kid_safe` defaults to false).
-- ===========================================================================

alter table public.videos
  add column if not exists kid_safe boolean not null default false;

alter table public.videos
  add column if not exists kid_age_group text not null default 'all';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'videos_kid_age_group_check'
      and conrelid = 'public.videos'::regclass
  ) then
    alter table public.videos
      add constraint videos_kid_age_group_check
      check (kid_age_group in ('all', 'younger', 'older', 'tween'));
  end if;
end $$;

create index if not exists idx_videos_kid_safe_feed
  on public.videos (kid_safe, hidden, created_at desc)
  where kid_safe = true and hidden = false;

-- ---------------------------------------------------------------------------
-- Parent Controls (owner-only RLS; stores hashed 4-digit PIN, age group,
-- daily/session time limit, and parent-blocked videos/creators).
-- ---------------------------------------------------------------------------
create table if not exists public.parent_controls (
  user_id uuid primary key references auth.users(id) on delete cascade,
  pin_hash text,
  age_group text not null default 'older'
    check (age_group in ('younger', 'older', 'tween')),
  time_limit_minutes integer
    check (time_limit_minutes is null or (time_limit_minutes >= 5 and time_limit_minutes <= 240)),
  blocked_video_ids text[] not null default '{}',
  blocked_creators text[] not null default '{}',
  updated_at timestamptz not null default now()
);

alter table public.parent_controls enable row level security;

drop policy if exists "parent_controls select own" on public.parent_controls;
create policy "parent_controls select own"
  on public.parent_controls for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "parent_controls insert own" on public.parent_controls;
create policy "parent_controls insert own"
  on public.parent_controls for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "parent_controls update own" on public.parent_controls;
create policy "parent_controls update own"
  on public.parent_controls for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "parent_controls delete own" on public.parent_controls;
create policy "parent_controls delete own"
  on public.parent_controls for delete
  to authenticated
  using (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- Kids Watch History (completely separate from adult watch_history).
-- ---------------------------------------------------------------------------
create table if not exists public.kid_watch_history (
  id uuid primary key default gen_random_uuid(),
  parent_user_id uuid not null references auth.users(id) on delete cascade,
  video_id text not null,
  creator_username text not null default '',
  caption text not null default '',
  watched_at timestamptz not null default now(),
  unique (parent_user_id, video_id)
);

create index if not exists idx_kid_watch_history_parent_recent
  on public.kid_watch_history (parent_user_id, watched_at desc);

alter table public.kid_watch_history enable row level security;

drop policy if exists "kid_watch_history select own" on public.kid_watch_history;
create policy "kid_watch_history select own"
  on public.kid_watch_history for select
  to authenticated
  using (auth.uid() = parent_user_id);

drop policy if exists "kid_watch_history insert own" on public.kid_watch_history;
create policy "kid_watch_history insert own"
  on public.kid_watch_history for insert
  to authenticated
  with check (auth.uid() = parent_user_id);

drop policy if exists "kid_watch_history update own" on public.kid_watch_history;
create policy "kid_watch_history update own"
  on public.kid_watch_history for update
  to authenticated
  using (auth.uid() = parent_user_id)
  with check (auth.uid() = parent_user_id);

drop policy if exists "kid_watch_history delete own" on public.kid_watch_history;
create policy "kid_watch_history delete own"
  on public.kid_watch_history for delete
  to authenticated
  using (auth.uid() = parent_user_id);

-- ---------------------------------------------------------------------------
-- Admin check & RPCs for approving/removing Kid-Safe status on videos.
-- ---------------------------------------------------------------------------
create or replace function public.is_kids_admin(_uid uuid default auth.uid())
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  ok boolean := false;
begin
  if _uid is null then
    return false;
  end if;

  if to_regclass('public.user_roles') is not null then
    begin
      execute 'select exists (
        select 1 from public.user_roles
         where user_id = $1
           and role::text in (''admin'', ''owner'', ''moderator'')
      )'
        into ok
        using _uid;
    exception when others then
      ok := false;
    end;
  end if;

  if coalesce(ok, false) then
    return true;
  end if;

  if to_regprocedure('public.is_owner_uid(uuid)') is not null then
    return public.is_owner_uid(_uid);
  end if;

  return false;
end;
$$;

revoke all on function public.is_kids_admin(uuid) from public;
grant execute on function public.is_kids_admin(uuid) to authenticated;

create or replace function public.admin_set_video_kid_safe(
  _video_id uuid,
  _kid_safe boolean,
  _age_group text default 'all'
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_age text := coalesce(nullif(btrim(_age_group), ''), 'all');
begin
  if v_uid is null or not public.is_kids_admin(v_uid) then
    return jsonb_build_object('ok', false, 'error', 'Admin access required.');
  end if;

  if v_age not in ('all', 'younger', 'older', 'tween') then
    return jsonb_build_object('ok', false, 'error', 'Invalid kid age group.');
  end if;

  update public.videos
     set kid_safe = coalesce(_kid_safe, false),
         kid_age_group = v_age
   where id = _video_id;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Video not found.');
  end if;

  return jsonb_build_object(
    'ok', true,
    'video_id', _video_id,
    'kid_safe', coalesce(_kid_safe, false),
    'kid_age_group', v_age
  );
end;
$$;

revoke all on function public.admin_set_video_kid_safe(uuid, boolean, text) from public;
grant execute on function public.admin_set_video_kid_safe(uuid, boolean, text) to authenticated;

create or replace function public.admin_list_videos_for_kids(
  _limit integer default 100,
  _filter text default 'all',
  _search text default ''
)
returns table (
  id uuid,
  username text,
  caption text,
  video_url text,
  created_at timestamptz,
  kid_safe boolean,
  kid_age_group text,
  is_mature boolean,
  is_paid boolean,
  is_tiktok boolean,
  hidden boolean
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_cap integer := greatest(1, least(coalesce(_limit, 100), 250));
  v_q text := btrim(coalesce(_search, ''));
begin
  if v_uid is null or not public.is_kids_admin(v_uid) then
    return;
  end if;

  return query
  select
    v.id,
    v.username,
    v.caption,
    v.video_url,
    v.created_at,
    coalesce(v.kid_safe, false) as kid_safe,
    coalesce(v.kid_age_group, 'all') as kid_age_group,
    coalesce(v.is_mature, false) as is_mature,
    coalesce(v.is_paid, false) as is_paid,
    coalesce(v.is_tiktok, false) as is_tiktok,
    coalesce(v.hidden, false) as hidden
  from public.videos v
  where coalesce(v.hidden, false) = false
    and (
      _filter = 'all'
      or (_filter = 'kid_safe' and coalesce(v.kid_safe, false) = true)
      or (_filter = 'pending' and coalesce(v.kid_safe, false) = false)
    )
    and (
      v_q = ''
      or v.caption ilike '%' || v_q || '%'
      or v.username ilike '%' || v_q || '%'
    )
  order by v.created_at desc
  limit v_cap;
end;
$$;

revoke all on function public.admin_list_videos_for_kids(integer, text, text) from public;
grant execute on function public.admin_list_videos_for_kids(integer, text, text) to authenticated;

notify pgrst, 'reload schema';

-- Story views: track who watched each story (TikTok-style viewers list for the story owner only).
create table if not exists public.story_views (
  id uuid primary key default gen_random_uuid(),
  story_id uuid not null references public.stories(id) on delete cascade,
  viewer_id uuid not null references auth.users(id) on delete cascade,
  viewed_at timestamptz not null default now(),
  constraint story_views_story_id_viewer_id_key unique (story_id, viewer_id)
);

create index if not exists story_views_story_viewed_idx
  on public.story_views (story_id, viewed_at desc);

create index if not exists story_views_viewer_idx
  on public.story_views (viewer_id, viewed_at desc);

alter table public.story_views enable row level security;

revoke all on public.story_views from public, anon;
grant select, insert, update on public.story_views to authenticated;
grant all on public.story_views to service_role;

drop policy if exists "story views own or story owner" on public.story_views;
create policy "story views own or story owner"
  on public.story_views
  for select
  to authenticated
  using (
    (select auth.uid()) = viewer_id
    or exists (
      select 1
      from public.stories s
      where s.id = story_views.story_id
        and s.user_id = (select auth.uid())
    )
  );

drop policy if exists "Users record their own story views" on public.story_views;
create policy "Users record their own story views"
  on public.story_views
  for insert
  to authenticated
  with check (
    (select auth.uid()) = viewer_id
    and exists (
      select 1
      from public.stories s
      where s.id = story_views.story_id
        and s.expires_at > now()
        and s.user_id <> (select auth.uid())
    )
  );

drop policy if exists "Users update their own story view time" on public.story_views;
create policy "Users update their own story view time"
  on public.story_views
  for update
  to authenticated
  using ((select auth.uid()) = viewer_id)
  with check ((select auth.uid()) = viewer_id);

do $$
begin
  if to_regprocedure('public.is_banned_uid(uuid)') is not null then
    drop policy if exists "banned users blocked" on public.story_views;
    create policy "banned users blocked"
      on public.story_views
      as restrictive
      for all
      to authenticated
      using (not public.is_banned_uid((select auth.uid())))
      with check (not public.is_banned_uid((select auth.uid())));
  end if;

  if to_regprocedure('public.account_id_approved(uuid)') is not null then
    drop policy if exists "id approved accounts only" on public.story_views;
    create policy "id approved accounts only"
      on public.story_views
      as restrictive
      for insert
      to authenticated
      with check ((select public.account_id_approved((select auth.uid()))));
  end if;
end;
$$;

-- Denormalized counter so the story owner immediately sees view counts.
alter table public.stories
  add column if not exists views_count integer not null default 0;

create or replace function public.bump_story_view_count()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    update public.stories
       set views_count = views_count + 1
     where id = new.story_id;
  elsif tg_op = 'DELETE' then
    update public.stories
       set views_count = greatest(views_count - 1, 0)
     where id = old.story_id;
  end if;
  return null;
end;
$$;

drop trigger if exists story_views_count_trigger on public.story_views;
create trigger story_views_count_trigger
  after insert or delete on public.story_views
  for each row execute function public.bump_story_view_count();

-- Record a view for an unexpired story (no self-views; deduplicated per viewer).
create or replace function public.record_story_view(_story_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  _uid uuid := auth.uid();
begin
  if _uid is null or _story_id is null then
    return;
  end if;

  if to_regprocedure('public.is_banned_uid(uuid)') is not null
     and public.is_banned_uid(_uid) then
    return;
  end if;

  if to_regprocedure('public.account_id_approved(uuid)') is not null
     and not public.account_id_approved(_uid) then
    return;
  end if;

  if not exists (
    select 1
    from public.stories s
    where s.id = _story_id
      and s.expires_at > now()
      and s.user_id <> _uid
  ) then
    return;
  end if;

  insert into public.story_views (story_id, viewer_id, viewed_at)
  values (_story_id, _uid, now())
  on conflict (story_id, viewer_id) do update
    set viewed_at = excluded.viewed_at;
end;
$$;

revoke all on function public.record_story_view(uuid) from public, anon;
grant execute on function public.record_story_view(uuid) to authenticated, service_role;

-- Return the viewers list (newest first, with liked status) ONLY to the story owner.
create or replace function public.get_story_viewers(_story_id uuid)
returns table (
  viewer_id uuid,
  handle text,
  display_name text,
  avatar_url text,
  viewed_at timestamptz,
  liked boolean,
  verified boolean
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  _uid uuid := auth.uid();
begin
  if _uid is null or _story_id is null then
    return;
  end if;

  if not exists (
    select 1
    from public.stories s
    where s.id = _story_id
      and s.user_id = _uid
  ) then
    return;
  end if;

  return query
  select
    sv.viewer_id,
    coalesce(nullif(btrim(p.handle), ''), nullif(btrim(p.username), ''), '')::text as handle,
    p.display_name::text as display_name,
    p.avatar_url::text as avatar_url,
    sv.viewed_at,
    exists (
      select 1
      from public.story_likes l
      where l.story_id = _story_id
        and l.user_id = sv.viewer_id
    ) as liked,
    exists (
      select 1
      from public.account_verification_badges b
      where b.user_id = sv.viewer_id
    ) as verified
  from public.story_views sv
  join public.profiles p on p.id = sv.viewer_id
  where sv.story_id = _story_id
    and coalesce(nullif(btrim(p.handle), ''), nullif(btrim(p.username), ''), '') <> ''
    and not coalesce(p.is_banned, false)
    and not coalesce(p.hidden, false)
    and (
      to_regprocedure('public.is_banned_uid(uuid)') is null
      or not public.is_banned_uid(sv.viewer_id)
    )
  order by sv.viewed_at desc;
end;
$$;

revoke all on function public.get_story_viewers(uuid) from public, anon;
grant execute on function public.get_story_viewers(uuid) to authenticated, service_role;

-- Backfill for re-runs.
update public.stories s
   set views_count = (
     select count(*) from public.story_views v where v.story_id = s.id
   );

notify pgrst, 'reload schema';

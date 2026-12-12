-- Story Highlights: permanent curated story collections shown on user profiles
create table if not exists public.story_highlights (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  username text not null,
  title text not null check (char_length(btrim(title)) between 1 and 40),
  cover_url text
    check (
      cover_url is null
      or (
        length(cover_url) <= 2048
        and cover_url !~* '^(javascript|vbscript|data:text|data:application|data:image/svg)'
      )
    ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists story_highlights_user_idx
  on public.story_highlights (user_id, updated_at desc);

create index if not exists story_highlights_username_idx
  on public.story_highlights (lower(username), updated_at desc);

create table if not exists public.story_highlight_items (
  id uuid primary key default gen_random_uuid(),
  highlight_id uuid not null references public.story_highlights(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  story_id uuid references public.stories(id) on delete set null,
  media_url text not null
    check (
      length(media_url) <= 4096
      and media_url !~* '^(javascript|vbscript|data:text|data:application|data:image/svg)'
    ),
  media_type text not null check (media_type in ('image', 'video')),
  story_created_at timestamptz not null default now(),
  position integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists story_highlight_items_hl_pos_idx
  on public.story_highlight_items (highlight_id, position asc, created_at asc);

create unique index if not exists story_highlight_items_unique_story_idx
  on public.story_highlight_items (highlight_id, story_id)
  where story_id is not null;

alter table public.story_highlights enable row level security;
alter table public.story_highlight_items enable row level security;

revoke all on public.story_highlights from public, anon;
grant select on public.story_highlights to anon, authenticated;
grant insert, update, delete on public.story_highlights to authenticated;
grant all on public.story_highlights to service_role;

revoke all on public.story_highlight_items from public, anon;
grant select on public.story_highlight_items to anon, authenticated;
grant insert, update, delete on public.story_highlight_items to authenticated;
grant all on public.story_highlight_items to service_role;

create or replace function public.can_view_story_highlight(_owner_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  _viewer uuid := auth.uid();
  _is_private boolean := false;
  _is_banned boolean := false;
  _is_hidden boolean := false;
  _is_following boolean := false;
begin
  if _owner_id is null then
    return false;
  end if;

  if _viewer = _owner_id then
    return true;
  end if;

  select
    coalesce(p.is_private, false),
    coalesce(p.is_banned, false),
    coalesce(p.hidden, false)
  into _is_private, _is_banned, _is_hidden
  from public.profiles p
  where p.id = _owner_id
  limit 1;

  if not found or _is_banned or _is_hidden then
    return false;
  end if;

  if to_regprocedure('public.is_banned_uid(uuid)') is not null
     and public.is_banned_uid(_owner_id) then
    return false;
  end if;

  if not _is_private then
    return true;
  end if;

  if _viewer is null then
    return false;
  end if;

  if to_regclass('public.follows') is not null then
    execute 'select exists (
      select 1 from public.follows f
      join public.profiles p on p.id = $1
      where f.follower_id = $2
        and lower(f.following_username) = lower(coalesce(p.handle, p.username, ''''))
    )' into _is_following using _owner_id, _viewer;
    if coalesce(_is_following, false) then
      return true;
    end if;
  end if;

  return false;
end;
$$;

revoke execute on function public.can_view_story_highlight(uuid) from public;
grant execute on function public.can_view_story_highlight(uuid) to anon, authenticated, service_role;

drop policy if exists "story_highlights readable" on public.story_highlights;
create policy "story_highlights readable"
  on public.story_highlights
  for select
  to anon, authenticated
  using (public.can_view_story_highlight(user_id));

drop policy if exists "story_highlights owner insert" on public.story_highlights;
create policy "story_highlights owner insert"
  on public.story_highlights
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "story_highlights owner update" on public.story_highlights;
create policy "story_highlights owner update"
  on public.story_highlights
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "story_highlights owner delete" on public.story_highlights;
create policy "story_highlights owner delete"
  on public.story_highlights
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "story_highlight_items readable" on public.story_highlight_items;
create policy "story_highlight_items readable"
  on public.story_highlight_items
  for select
  to anon, authenticated
  using (
    exists (
      select 1
      from public.story_highlights h
      where h.id = story_highlight_items.highlight_id
        and public.can_view_story_highlight(h.user_id)
    )
  );

drop policy if exists "story_highlight_items owner insert" on public.story_highlight_items;
create policy "story_highlight_items owner insert"
  on public.story_highlight_items
  for insert
  to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1
      from public.story_highlights h
      where h.id = story_highlight_items.highlight_id
        and h.user_id = (select auth.uid())
    )
  );

drop policy if exists "story_highlight_items owner update" on public.story_highlight_items;
create policy "story_highlight_items owner update"
  on public.story_highlight_items
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "story_highlight_items owner delete" on public.story_highlight_items;
create policy "story_highlight_items owner delete"
  on public.story_highlight_items
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);

do $$
begin
  if to_regprocedure('public.is_banned_uid(uuid)') is not null then
    drop policy if exists "banned users blocked" on public.story_highlights;
    create policy "banned users blocked"
      on public.story_highlights
      as restrictive
      for all
      to authenticated
      using (not public.is_banned_uid((select auth.uid())))
      with check (not public.is_banned_uid((select auth.uid())));

    drop policy if exists "banned users blocked" on public.story_highlight_items;
    create policy "banned users blocked"
      on public.story_highlight_items
      as restrictive
      for all
      to authenticated
      using (not public.is_banned_uid((select auth.uid())))
      with check (not public.is_banned_uid((select auth.uid())));
  end if;

  if to_regprocedure('public.account_id_approved(uuid)') is not null then
    drop policy if exists "id approved accounts only" on public.story_highlights;
    create policy "id approved accounts only"
      on public.story_highlights
      as restrictive
      for insert
      to authenticated
      with check ((select public.account_id_approved((select auth.uid()))));

    drop policy if exists "id approved accounts only" on public.story_highlight_items;
    create policy "id approved accounts only"
      on public.story_highlight_items
      as restrictive
      for insert
      to authenticated
      with check ((select public.account_id_approved((select auth.uid()))));
  end if;
end;
$$;

create or replace function public.story_highlights_safety_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  clean_title text := btrim(coalesce(new.title, ''));
  kind text := null;
begin
  new.title := clean_title;
  new.updated_at := now();

  if clean_title = '' then
    raise exception 'Highlight title cannot be empty'
      using errcode = 'check_violation';
  end if;

  if to_regprocedure('public.is_owner_uid(uuid)') is not null
     and public.is_owner_uid(new.user_id) then
    return new;
  end if;

  if to_regprocedure('public.am_classify(text, text)') is not null then
    kind := public.am_classify(clean_title, 'profile');
  elsif to_regprocedure('public.safety_classify(text, text)') is not null then
    kind := public.safety_classify(clean_title, 'profile');
  end if;

  if kind is not null then
    raise exception 'Highlight title violates community guidelines'
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

drop trigger if exists story_highlights_safety_trigger on public.story_highlights;
create trigger story_highlights_safety_trigger
  before insert or update on public.story_highlights
  for each row execute function public.story_highlights_safety_guard();

create or replace function public.sync_story_highlight_cover()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  target_hl uuid := coalesce(new.highlight_id, old.highlight_id);
  next_cover text;
begin
  if target_hl is null then
    return null;
  end if;

  select i.media_url
    into next_cover
    from public.story_highlight_items i
   where i.highlight_id = target_hl
   order by i.position asc, i.created_at asc
   limit 1;

  update public.story_highlights
     set cover_url = case
           when cover_url is null
             or (tg_op = 'DELETE' and cover_url = old.media_url)
           then next_cover
           else cover_url
         end,
         updated_at = now()
   where id = target_hl;

  return null;
end;
$$;

drop trigger if exists story_highlight_items_sync_trigger on public.story_highlight_items;
create trigger story_highlight_items_sync_trigger
  after insert or delete on public.story_highlight_items
  for each row execute function public.sync_story_highlight_cover();

notify pgrst, 'reload schema';

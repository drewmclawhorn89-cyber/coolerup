-- ============================================================================
-- 0053 · MYSAPCE-STYLE CUSTOMIZABLE PROFILES & PROFILE BACKGROUNDS RLS
-- ============================================================================
-- 1. Creates `public.profile_customization` keyed by `user_id` (same database,
--    same users, zero data loss).
-- 2. Creates / fixes `public.profile_backgrounds` and the `profile-backgrounds`
--    storage bucket + RLS policies so image/video backgrounds save cleanly.
-- 3. Enforces safe-only URLs, hex colors, enum choices, Top 8 limit, and
--    auto-moderation bad-word filtering on `profile_song_name`.
-- 4. Adds `public.admin_reset_profile_customization` RPC so moderators can
--    reset any reported profile back to default black with one tap.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Helper: safe admin check (works across live Supabase & PGlite test DBs)
-- ---------------------------------------------------------------------------
create or replace function public.profile_customization_is_admin(_uid uuid default auth.uid())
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

  if _uid = auth.uid() and to_regprocedure('public.am_i_admin()') is not null then
    begin
      if coalesce(public.am_i_admin(), false) then
        return true;
      end if;
    exception when others then
      null;
    end;
  end if;

  if to_regprocedure('public.is_admin_uid(uuid)') is not null then
    begin
      if coalesce(public.is_admin_uid(_uid), false) then
        return true;
      end if;
    exception when others then
      null;
    end;
  end if;

  if to_regprocedure('public.has_role(uuid, text)') is not null then
    begin
      execute 'select public.has_role($1, ''admin'')'
        into ok
        using _uid;
      if coalesce(ok, false) then
        return true;
      end if;
    exception when others then
      ok := false;
    end;
  end if;

  if to_regclass('public.user_roles') is not null then
    begin
      execute 'select exists (
        select 1 from public.user_roles
         where user_id = $1
           and role::text in (''admin'', ''owner'', ''moderator'')
      )' into ok using _uid;
      if coalesce(ok, false) then
        return true;
      end if;
    exception when others then
      ok := false;
    end;
  end if;

  return false;
end
$$;

revoke execute on function public.profile_customization_is_admin(uuid) from public;
grant execute on function public.profile_customization_is_admin(uuid) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. `public.profile_customization` table
-- ---------------------------------------------------------------------------
create table if not exists public.profile_customization (
  user_id uuid primary key references auth.users (id) on delete cascade,
  background_type text not null default 'default'
    check (background_type in ('default', 'color', 'image', 'video')),
  background_value text
    check (
      background_value is null
      or (
        length(background_value) <= 2048
        and background_value !~* '^(javascript|vbscript|data:text|data:application|data:image/svg)'
        and background_value !~* '<\s*script'
      )
    ),
  background_color text not null default '#000000'
    check (background_color ~ '^#[0-9A-Fa-f]{6}$'),
  text_color text not null default '#ffffff'
    check (text_color ~ '^#[0-9A-Fa-f]{6}$'),
  accent_color text not null default '#fe2c55'
    check (accent_color ~ '^#[0-9A-Fa-f]{6}$'),
  banner_image_url text
    check (
      banner_image_url is null
      or (
        length(banner_image_url) <= 2048
        and banner_image_url !~* '^(javascript|vbscript|data:text|data:application|data:image/svg)'
        and banner_image_url !~* '<\s*script'
      )
    ),
  profile_song_url text
    check (
      profile_song_url is null
      or (
        length(profile_song_url) <= 2048
        and profile_song_url ~* '^https?://(www\.|m\.|music\.)?(youtube\.com|youtu\.be|youtube-nocookie\.com)/'
      )
    ),
  profile_song_name text
    check (
      profile_song_name is null
      or (
        length(profile_song_name) <= 140
        and profile_song_name !~* '<\s*script'
      )
    ),
  layout_style text not null default 'classic'
    check (layout_style in ('classic', 'myspace')),
  show_top_friends boolean not null default false,
  top_friends jsonb not null default '[]'::jsonb
    check (jsonb_typeof(top_friends) = 'array' and jsonb_array_length(top_friends) <= 8),
  bio_font text not null default 'normal'
    check (bio_font in ('normal', 'bold', 'cool', 'cute', 'gamer')),
  is_public boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profile_customization add column if not exists background_type text not null default 'default';
alter table public.profile_customization add column if not exists background_value text;
alter table public.profile_customization add column if not exists background_color text not null default '#000000';
alter table public.profile_customization add column if not exists text_color text not null default '#ffffff';
alter table public.profile_customization add column if not exists accent_color text not null default '#fe2c55';
alter table public.profile_customization add column if not exists banner_image_url text;
alter table public.profile_customization add column if not exists profile_song_url text;
alter table public.profile_customization add column if not exists profile_song_name text;
alter table public.profile_customization add column if not exists layout_style text not null default 'classic';
alter table public.profile_customization add column if not exists show_top_friends boolean not null default false;
alter table public.profile_customization add column if not exists top_friends jsonb not null default '[]'::jsonb;
alter table public.profile_customization add column if not exists bio_font text not null default 'normal';
alter table public.profile_customization add column if not exists is_public boolean not null default true;
alter table public.profile_customization add column if not exists created_at timestamptz not null default now();
alter table public.profile_customization add column if not exists updated_at timestamptz not null default now();

grant select on public.profile_customization to anon, authenticated;
grant insert, update, delete on public.profile_customization to authenticated;
grant all on public.profile_customization to service_role;

alter table public.profile_customization enable row level security;

drop policy if exists "profile_customization public read" on public.profile_customization;
create policy "profile_customization public read"
  on public.profile_customization
  for select
  to anon, authenticated
  using (
    is_public = true
    or (select auth.uid()) = user_id
    or public.profile_customization_is_admin((select auth.uid()))
  );

drop policy if exists "profile_customization owner insert" on public.profile_customization;
create policy "profile_customization owner insert"
  on public.profile_customization
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "profile_customization owner update" on public.profile_customization;
create policy "profile_customization owner update"
  on public.profile_customization
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "profile_customization owner delete" on public.profile_customization;
create policy "profile_customization owner delete"
  on public.profile_customization
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "profile_customization admin update" on public.profile_customization;
create policy "profile_customization admin update"
  on public.profile_customization
  for update
  to authenticated
  using (public.profile_customization_is_admin((select auth.uid())))
  with check (public.profile_customization_is_admin((select auth.uid())));

drop policy if exists "profile_customization admin delete" on public.profile_customization;
create policy "profile_customization admin delete"
  on public.profile_customization
  for delete
  to authenticated
  using (public.profile_customization_is_admin((select auth.uid())));

-- ---------------------------------------------------------------------------
-- 3. `public.profile_backgrounds` table + storage bucket & RLS fix
-- ---------------------------------------------------------------------------
create table if not exists public.profile_backgrounds (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  media_type text not null check (media_type in ('image', 'video')),
  media_url text not null
    check (
      length(media_url) <= 2048
      and media_url !~* '^(javascript|vbscript|data:text|data:application|data:image/svg)'
    ),
  created_at timestamptz not null default now()
);

create index if not exists profile_backgrounds_user_idx
  on public.profile_backgrounds (user_id, created_at desc);

grant select on public.profile_backgrounds to anon, authenticated;
grant insert, update, delete on public.profile_backgrounds to authenticated;
grant all on public.profile_backgrounds to service_role;

alter table public.profile_backgrounds enable row level security;

drop policy if exists "profile_backgrounds public read" on public.profile_backgrounds;
create policy "profile_backgrounds public read"
  on public.profile_backgrounds
  for select
  to anon, authenticated
  using (true);

drop policy if exists "profile_backgrounds owner insert" on public.profile_backgrounds;
create policy "profile_backgrounds owner insert"
  on public.profile_backgrounds
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "profile_backgrounds owner update" on public.profile_backgrounds;
create policy "profile_backgrounds owner update"
  on public.profile_backgrounds
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "profile_backgrounds owner delete" on public.profile_backgrounds;
create policy "profile_backgrounds owner delete"
  on public.profile_backgrounds
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);

do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values (
      'profile-backgrounds',
      'profile-backgrounds',
      true,
      52428800,
      array[
        'image/jpeg',
        'image/png',
        'image/webp',
        'image/gif',
        'image/avif',
        'video/mp4',
        'video/webm',
        'video/quicktime',
        'video/x-m4v',
        'video/ogg',
        'video/3gpp'
      ]
    )
    on conflict (id) do update
      set public = true,
          file_size_limit = 52428800,
          allowed_mime_types = excluded.allowed_mime_types;

    drop policy if exists "profile-backgrounds public read" on storage.objects;
    create policy "profile-backgrounds public read"
      on storage.objects for select
      to anon, authenticated
      using (bucket_id = 'profile-backgrounds');

    drop policy if exists "profile-backgrounds owner insert" on storage.objects;
    create policy "profile-backgrounds owner insert"
      on storage.objects for insert
      to authenticated
      with check (
        bucket_id = 'profile-backgrounds'
        and (storage.foldername(name))[1] = (select auth.uid())::text
      );

    drop policy if exists "profile-backgrounds owner update" on storage.objects;
    create policy "profile-backgrounds owner update"
      on storage.objects for update
      to authenticated
      using (
        bucket_id = 'profile-backgrounds'
        and (storage.foldername(name))[1] = (select auth.uid())::text
      )
      with check (
        bucket_id = 'profile-backgrounds'
        and (storage.foldername(name))[1] = (select auth.uid())::text
      );

    drop policy if exists "profile-backgrounds owner delete" on storage.objects;
    create policy "profile-backgrounds owner delete"
      on storage.objects for delete
      to authenticated
      using (
        bucket_id = 'profile-backgrounds'
        and (storage.foldername(name))[1] = (select auth.uid())::text
      );
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 4. Auto-moderation bad-word filter for `profile_song_name` & timestamp sync
-- ---------------------------------------------------------------------------
create or replace function public.profile_customization_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  song_text text := btrim(coalesce(new.profile_song_name, ''));
  kind text := null;
begin
  new.updated_at := now();

  if song_text = '' then
    new.profile_song_name := null;
    return new;
  end if;

  if to_regprocedure('public.is_owner_uid(uuid)') is not null
     and public.is_owner_uid(new.user_id) then
    return new;
  end if;

  if to_regprocedure('public.am_classify(text, text)') is not null then
    kind := public.am_classify(song_text, 'profile');
  elsif to_regprocedure('public.safety_classify(text, text)') is not null then
    kind := public.safety_classify(song_text, 'profile');
  end if;

  if kind is not null then
    raise exception 'Song name violates community guidelines'
      using errcode = 'check_violation';
  end if;

  return new;
end
$$;

drop trigger if exists profile_customization_safety_guard on public.profile_customization;
create trigger profile_customization_safety_guard
  before insert or update on public.profile_customization
  for each row execute function public.profile_customization_guard();

-- ---------------------------------------------------------------------------
-- 5. Admin one-tap reset to default black for reported profiles
-- ---------------------------------------------------------------------------
create or replace function public.admin_reset_profile_customization(
  _target_user_id uuid default null,
  _target_username text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  resolved_uid uuid := _target_user_id;
  clean_handle text := nullif(btrim(regexp_replace(coalesce(_target_username, ''), '^@+', '')), '');
begin
  if not public.profile_customization_is_admin(auth.uid()) then
    return jsonb_build_object('ok', false, 'error', 'Admins only');
  end if;

  if resolved_uid is null and clean_handle is not null and to_regclass('public.profiles') is not null then
    execute 'select id from public.profiles where lower(handle) = lower($1) limit 1'
      into resolved_uid
      using clean_handle;
  end if;

  if resolved_uid is null then
    return jsonb_build_object('ok', false, 'error', 'Profile not found');
  end if;

  insert into public.profile_customization (
    user_id,
    background_type,
    background_value,
    background_color,
    text_color,
    accent_color,
    banner_image_url,
    profile_song_url,
    profile_song_name,
    layout_style,
    show_top_friends,
    top_friends,
    bio_font,
    is_public,
    updated_at
  )
  values (
    resolved_uid,
    'default',
    null,
    '#000000',
    '#ffffff',
    '#fe2c55',
    null,
    null,
    null,
    'classic',
    false,
    '[]'::jsonb,
    'normal',
    true,
    now()
  )
  on conflict (user_id) do update
    set background_type = 'default',
        background_value = null,
        background_color = '#000000',
        text_color = '#ffffff',
        accent_color = '#fe2c55',
        banner_image_url = null,
        profile_song_url = null,
        profile_song_name = null,
        layout_style = 'classic',
        show_top_friends = false,
        top_friends = '[]'::jsonb,
        bio_font = 'normal',
        is_public = true,
        updated_at = now();

  if to_regclass('public.profiles') is not null then
    begin
      execute 'update public.profiles set cover_url = null, cover_hidden = false, cover_deleted_at = null where id = $1'
        using resolved_uid;
    exception when others then
      null;
    end;
  end if;

  return jsonb_build_object('ok', true, 'user_id', resolved_uid);
end
$$;

revoke execute on function public.admin_reset_profile_customization(uuid, text) from public;
grant execute on function public.admin_reset_profile_customization(uuid, text) to authenticated, service_role;

notify pgrst, 'reload schema';

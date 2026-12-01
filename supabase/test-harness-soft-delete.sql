-- Harness for verifying 20261308000000_soft_delete_auto_ban.sql locally.
-- Run after supabase/test-harness-0030.sql and drizzle/migrations/0030_instant_takedown.sql.
drop schema if exists public cascade;
drop schema if exists auth cascade;
create schema auth;
create schema public;

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
end $$;

create table auth.users (id uuid primary key, email text, phone text);
create or replace function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;

create table public.user_roles (user_id uuid, role text);
create or replace function public.has_role(_uid uuid, _role text) returns boolean
language sql stable as $$ select exists (select 1 from public.user_roles where user_id = _uid and role = _role) $$;
create or replace function public.is_owner_uid(_uid uuid) returns boolean
language sql stable as $$ select _uid = '11111111-1111-4111-8111-111111111111'::uuid $$;
create or replace function public.norm_handle(_h text) returns text
language sql immutable as $$ select lower(btrim(replace(coalesce(_h,''), '@', ''))) $$;
create or replace function public.safety_bot_uid() returns uuid
language sql immutable as $$ select '00000000-0000-4000-8000-0000000005af'::uuid $$;

create table public.profiles (
  id uuid primary key,
  handle text,
  display_name text,
  bio text,
  avatar_url text,
  is_banned boolean default false,
  is_muted boolean default false,
  warning_count integer default 0,
  ban_reason text,
  mute_until timestamptz,
  created_at timestamptz default now()
);

create table public.videos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid,
  username text,
  caption text,
  video_url text,
  hidden boolean not null default false,
  hidden_reason text,
  hidden_at timestamptz,
  hidden_by text,
  source_id uuid,
  source_url text,
  is_tiktok boolean default false,
  likes_count integer default 0,
  views_count integer default 0,
  created_at timestamptz default now()
);

create table public.full_videos (
  id uuid primary key,
  thumbnail_url text
);

create table public.comments (
  id uuid primary key default gen_random_uuid(),
  video_id uuid,
  username text,
  body text,
  created_at timestamptz default now()
);

create table public.direct_messages (
  id uuid primary key default gen_random_uuid(),
  from_id uuid,
  from_username text,
  to_id uuid,
  to_username text,
  message text,
  created_at timestamptz default now()
);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid,
  receiver_id uuid,
  message text
);

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  video_id uuid,
  comment_id uuid,
  reporter_id uuid,
  reporter_username text,
  reported_username text,
  reported_user_id uuid,
  target_type text default 'video',
  target_text text,
  details text,
  reason text,
  status text default 'pending',
  action_taken text,
  created_at timestamptz default now()
);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  target_user_id uuid,
  actor_user_id uuid,
  type text,
  text text default '',
  video_id uuid,
  read boolean default false,
  created_at timestamptz default now()
);

create table public.banned_users (
  id uuid primary key default gen_random_uuid(),
  username text unique not null,
  user_id uuid,
  reason text,
  kind text default 'ban',
  is_permanent boolean default false,
  auto boolean default false,
  banned_by text,
  banned_at timestamptz default now(),
  expires_at timestamptz,
  created_at timestamptz default now()
);

create table public.user_strikes (
  user_id uuid primary key,
  username text,
  strike_count integer default 0,
  last_reason text,
  last_kind text,
  last_content_type text,
  last_content_id uuid,
  muted_until timestamptz,
  banned_at timestamptz,
  is_permanent boolean default false,
  updated_at timestamptz default now()
);

create table public.user_devices (
  user_id uuid,
  device_id text
);

create table public.identity_bans (
  id uuid primary key default gen_random_uuid(),
  kind text,
  value_hash text,
  value_hint text,
  reason text,
  banned_user_id uuid,
  banned_username text
);

create table public.deleted_content (
  id uuid primary key default gen_random_uuid(),
  table_name text,
  row_id uuid,
  row_data jsonb,
  deleted_at timestamptz default now(),
  deleted_by text,
  reason text
);

create table public.moderation_log (
  id uuid primary key default gen_random_uuid(),
  action text,
  actor text,
  actor_id uuid,
  auto boolean,
  reason text,
  username text,
  user_id uuid,
  kind text,
  content_type text,
  content_id uuid,
  content_excerpt text,
  strike_count integer,
  is_permanent boolean,
  expires_at timestamptz,
  window_hours integer,
  created_at timestamptz default now()
);

create or replace function public.ban_identity(_kind text, _value text, _reason text, _uid uuid, _user text)
returns void language sql as $$ select null::void $$;

alter table public.videos enable row level security;
alter table public.comments enable row level security;
alter table public.direct_messages enable row level security;
alter table public.profiles enable row level security;
create policy "read videos" on public.videos for select to anon, authenticated using (true);
create policy "read comments" on public.comments for select to anon, authenticated using (true);
create policy "read dms" on public.direct_messages for select to authenticated using (true);
create policy "read profiles" on public.profiles for select to anon, authenticated using (true);

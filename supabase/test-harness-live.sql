-- Minimal "live-like" schema: what a real CoolerUp DB looks like AFTER
-- 20261227000000_remove_auto_bans.sql has run.
-- Deliberately OMITS: full_videos, safety_* functions, auto_moderate,
-- safety_guard_*, user_strikes, banned_users, identity_bans, user_devices.
-- Deliberately KEEPS: the app_role enum + has_role (as Supabase has them).

create extension if not exists pgcrypto;

do $$ begin
  create type public.app_role as enum ('admin','moderator','user','owner');
exception when duplicate_object then null; end $$;

create table if not exists public.profiles (
  id uuid primary key default gen_random_uuid(),
  handle text,
  display_name text,
  bio text,
  avatar_url text,
  is_verified boolean default false,
  is_banned boolean default false,
  is_muted boolean default false,
  warning_count integer default 0,
  ban_reason text,
  mute_until timestamptz,
  created_at timestamptz default now()
);

create table if not exists public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  role public.app_role not null default 'user',
  unique (user_id, role)
);

create table if not exists public.videos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete cascade,
  video_url text,
  thumbnail_url text,
  caption text,
  likes_count integer default 0,
  views_count integer default 0,
  comments_count integer default 0,
  is_repost boolean default false,
  created_at timestamptz default now()
);

create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  video_id uuid references public.videos(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete cascade,
  username text,
  body text,
  gif_url text,
  gif_credit text,
  parent_id uuid,
  created_at timestamptz default now()
);

create table if not exists public.direct_messages (
  id uuid primary key default gen_random_uuid(),
  from_id uuid references public.profiles(id) on delete cascade,
  from_username text,
  to_id uuid references public.profiles(id) on delete cascade,
  text text,
  created_at timestamptz default now()
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid references public.profiles(id) on delete cascade,
  conversation_id uuid,
  text text,
  created_at timestamptz default now()
);

create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid references public.profiles(id) on delete set null,
  video_id uuid references public.videos(id) on delete cascade,
  comment_id uuid,
  reported_user_id uuid,
  reason text,
  details text,
  status text default 'pending',
  action_taken text,
  created_at timestamptz default now()
);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  target_user_id uuid references public.profiles(id) on delete cascade,
  actor_user_id uuid,
  type text,
  text text,
  video_id uuid,
  read boolean default false,
  created_at timestamptz default now()
);

create table if not exists public.deleted_content (
  id uuid primary key default gen_random_uuid(),
  table_name text,
  row_data jsonb,
  deleted_at timestamptz default now(),
  restored boolean default false
);

create table if not exists public.moderation_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid,
  content_type text,
  content_id uuid,
  reason text,
  action text,
  created_at timestamptz default now()
);

create table if not exists public.likes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete cascade,
  video_id uuid references public.videos(id) on delete cascade
);

create table if not exists public.follows (
  id uuid primary key default gen_random_uuid(),
  follower_id uuid references public.profiles(id) on delete cascade,
  following_id uuid references public.profiles(id) on delete cascade
);

-- has_role exists on live (it survived remove_auto_bans)
create or replace function public.has_role(_user_id uuid, _role public.app_role)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_roles where user_id = _user_id and role = _role);
$$;

-- auth.uid() shim
create schema if not exists auth;
create or replace function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;

-- RLS on so policies can be created
alter table public.videos enable row level security;
alter table public.comments enable row level security;
alter table public.direct_messages enable row level security;
alter table public.messages enable row level security;
alter table public.profiles enable row level security;
alter table public.notifications enable row level security;
alter table public.reports enable row level security;

-- permissive baseline policies (live has these)
do $$
declare t text;
begin
  foreach t in array array['videos','comments','direct_messages','messages','profiles','notifications','reports']
  loop
    execute format('drop policy if exists "public read %s" on public.%I', t, t);
    execute format('create policy "public read %s" on public.%I for select using (true)', t, t);
  end loop;
end $$;

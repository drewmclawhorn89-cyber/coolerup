-- ===========================================================================
-- 20261303000000 · COOLERUP DATING (Facebook Dating style)
--
-- Dedicated Dating space separate from the main friends/video profile:
--  1. `public.dating_profiles` (18+ gate, gender/interest preferences,
--     looking_for, prompts, interests, photos, pause toggle).
--  2. `public.dating_swipes` (like, pass, secret_crush + optional note on
--     a photo or prompt).
--  3. `public.dating_matches` & `public.dating_messages` (mutual matches +
--     dedicated Dating conversations).
--  4. `public.dating_blocks` (block inside Dating so blocked people never
--     appear in Discovery, Likes You, Secret Crush, or Matches).
--  5. `dating-photos` storage bucket (10MB images, owner-scoped uploads).
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 0. Real-ID Adult Verification Helper (same check as 18+ videos)
-- ---------------------------------------------------------------------------
create or replace function public.is_age_verified_adult(_user_id uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    _user_id is not null
    and exists (
      select 1
      from public.profiles p
      where p.id = _user_id
        and p.birthday is not null
        and p.birthday <= (current_date - interval '18 years')::date
    )
    and exists (
      select 1
      from public.age_verifications v
      where v.user_id = _user_id
        and v.status = 'approved'
    );
$$;

revoke all on function public.is_age_verified_adult(uuid) from public, anon;
grant execute on function public.is_age_verified_adult(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 1. Dating Profiles (18+ strictly enforced)
-- ---------------------------------------------------------------------------
create table if not exists public.dating_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  handle text not null,
  display_name text not null,
  age integer not null check (age >= 18 and age <= 120),
  gender text not null default 'Prefer not to say',
  interested_in text not null default 'Everyone' check (interested_in in ('Men', 'Women', 'Everyone')),
  city text not null default '',
  bio text not null default '',
  looking_for text not null default 'Long-term partner',
  height text not null default '',
  job_title text not null default '',
  school text not null default '',
  interests text[] not null default '{}',
  prompts jsonb not null default '[]'::jsonb,
  photos text[] not null default '{}',
  paused boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists dating_profiles_active_idx
  on public.dating_profiles (paused, updated_at desc);

alter table public.dating_profiles enable row level security;

revoke all on public.dating_profiles from anon;
grant select, insert, update, delete on public.dating_profiles to authenticated;

drop policy if exists "dating_profiles read active or own" on public.dating_profiles;
create policy "dating_profiles read active or own"
  on public.dating_profiles for select
  to authenticated
  using ((paused = false or auth.uid() = user_id) and public.is_age_verified_adult(auth.uid()));

drop policy if exists "dating_profiles insert own" on public.dating_profiles;
create policy "dating_profiles insert own"
  on public.dating_profiles for insert
  to authenticated
  with check (auth.uid() = user_id and public.is_age_verified_adult(auth.uid()));

drop policy if exists "dating_profiles update own" on public.dating_profiles;
create policy "dating_profiles update own"
  on public.dating_profiles for update
  to authenticated
  using (auth.uid() = user_id and public.is_age_verified_adult(auth.uid()))
  with check (auth.uid() = user_id and public.is_age_verified_adult(auth.uid()));

drop policy if exists "dating_profiles delete own" on public.dating_profiles;
create policy "dating_profiles delete own"
  on public.dating_profiles for delete
  to authenticated
  using (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- 2. Dating Swipes (Like, Pass, Secret Crush + optional note)
-- ---------------------------------------------------------------------------
create table if not exists public.dating_swipes (
  id uuid primary key default gen_random_uuid(),
  from_user_id uuid not null references auth.users(id) on delete cascade,
  to_user_id uuid not null references auth.users(id) on delete cascade,
  action text not null check (action in ('like', 'pass', 'secret_crush')),
  note text,
  created_at timestamptz not null default now(),
  unique (from_user_id, to_user_id),
  check (from_user_id <> to_user_id)
);

create index if not exists dating_swipes_to_action_idx
  on public.dating_swipes (to_user_id, action, created_at desc);

create index if not exists dating_swipes_from_idx
  on public.dating_swipes (from_user_id, action);

alter table public.dating_swipes enable row level security;

revoke all on public.dating_swipes from anon;
grant select, insert, update, delete on public.dating_swipes to authenticated;

drop policy if exists "dating_swipes read own or incoming likes" on public.dating_swipes;
create policy "dating_swipes read own or incoming likes"
  on public.dating_swipes for select
  to authenticated
  using (
    (auth.uid() = from_user_id or (auth.uid() = to_user_id and action = 'like'))
    and public.is_age_verified_adult(auth.uid())
  );

drop policy if exists "dating_swipes insert own" on public.dating_swipes;
create policy "dating_swipes insert own"
  on public.dating_swipes for insert
  to authenticated
  with check (
    auth.uid() = from_user_id
    and from_user_id <> to_user_id
    and public.is_age_verified_adult(auth.uid())
  );

drop policy if exists "dating_swipes update own" on public.dating_swipes;
create policy "dating_swipes update own"
  on public.dating_swipes for update
  to authenticated
  using (auth.uid() = from_user_id)
  with check (auth.uid() = from_user_id);

drop policy if exists "dating_swipes delete own" on public.dating_swipes;
create policy "dating_swipes delete own"
  on public.dating_swipes for delete
  to authenticated
  using (auth.uid() = from_user_id);

-- ---------------------------------------------------------------------------
-- 3. Dating Matches & Messages
-- ---------------------------------------------------------------------------
create table if not exists public.dating_matches (
  id uuid primary key default gen_random_uuid(),
  user_a uuid not null references auth.users(id) on delete cascade,
  user_b uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (user_a, user_b),
  check (user_a < user_b)
);

create index if not exists dating_matches_user_a_idx on public.dating_matches (user_a, created_at desc);
create index if not exists dating_matches_user_b_idx on public.dating_matches (user_b, created_at desc);

alter table public.dating_matches enable row level security;

revoke all on public.dating_matches from anon;
grant select, delete on public.dating_matches to authenticated;

drop policy if exists "dating_matches read participants" on public.dating_matches;
create policy "dating_matches read participants"
  on public.dating_matches for select
  to authenticated
  using ((auth.uid() = user_a or auth.uid() = user_b) and public.is_age_verified_adult(auth.uid()));

drop policy if exists "dating_matches delete participants" on public.dating_matches;
create policy "dating_matches delete participants"
  on public.dating_matches for delete
  to authenticated
  using (auth.uid() = user_a or auth.uid() = user_b);

create table if not exists public.dating_messages (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public.dating_matches(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 1000),
  created_at timestamptz not null default now()
);

create index if not exists dating_messages_match_idx
  on public.dating_messages (match_id, created_at asc);

alter table public.dating_messages enable row level security;

revoke all on public.dating_messages from anon;
grant select, insert on public.dating_messages to authenticated;

drop policy if exists "dating_messages read match participants" on public.dating_messages;
create policy "dating_messages read match participants"
  on public.dating_messages for select
  to authenticated
  using (
    public.is_age_verified_adult(auth.uid())
    and exists (
      select 1
      from public.dating_matches m
      where m.id = dating_messages.match_id
        and (m.user_a = auth.uid() or m.user_b = auth.uid())
    )
  );

drop policy if exists "dating_messages insert match participants" on public.dating_messages;
create policy "dating_messages insert match participants"
  on public.dating_messages for insert
  to authenticated
  with check (
    auth.uid() = sender_id
    and public.is_age_verified_adult(auth.uid())
    and exists (
      select 1
      from public.dating_matches m
      where m.id = dating_messages.match_id
        and (m.user_a = auth.uid() or m.user_b = auth.uid())
    )
  );

-- ---------------------------------------------------------------------------
-- 4. Dating Blocks
-- ---------------------------------------------------------------------------
create table if not exists public.dating_blocks (
  id uuid primary key default gen_random_uuid(),
  blocker_id uuid not null references auth.users(id) on delete cascade,
  blocked_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);

alter table public.dating_blocks enable row level security;

revoke all on public.dating_blocks from anon;
grant select, insert, delete on public.dating_blocks to authenticated;

drop policy if exists "dating_blocks read own" on public.dating_blocks;
create policy "dating_blocks read own"
  on public.dating_blocks for select
  to authenticated
  using (auth.uid() = blocker_id or auth.uid() = blocked_id);

drop policy if exists "dating_blocks insert own" on public.dating_blocks;
create policy "dating_blocks insert own"
  on public.dating_blocks for insert
  to authenticated
  with check (auth.uid() = blocker_id and blocker_id <> blocked_id);

drop policy if exists "dating_blocks delete own" on public.dating_blocks;
create policy "dating_blocks delete own"
  on public.dating_blocks for delete
  to authenticated
  using (auth.uid() = blocker_id);

-- ---------------------------------------------------------------------------
-- 5. Atomic Swipe + Mutual Match RPC
-- ---------------------------------------------------------------------------
create or replace function public.record_dating_swipe(
  _to_user_id uuid,
  _action text,
  _note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_low uuid;
  v_high uuid;
  v_match_id uuid;
  v_reciprocal boolean := false;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'Sign in to use Dating.');
  end if;

  if not public.is_age_verified_adult(v_uid) then
    return jsonb_build_object('ok', false, 'error', 'Verify your ID (18+) to use Coolerup Dating.');
  end if;

  if _to_user_id is null or _to_user_id = v_uid then
    return jsonb_build_object('ok', false, 'error', 'Invalid profile target.');
  end if;

  if _action not in ('like', 'pass', 'secret_crush') then
    return jsonb_build_object('ok', false, 'error', 'Invalid swipe action.');
  end if;

  insert into public.dating_swipes (from_user_id, to_user_id, action, note)
  values (v_uid, _to_user_id, _action, nullif(btrim(coalesce(_note, '')), ''))
  on conflict (from_user_id, to_user_id)
  do update set
    action = excluded.action,
    note = coalesce(excluded.note, public.dating_swipes.note),
    created_at = now();

  if _action in ('like', 'secret_crush') then
    select exists (
      select 1
      from public.dating_swipes s
      where s.from_user_id = _to_user_id
        and s.to_user_id = v_uid
        and s.action in ('like', 'secret_crush')
    ) into v_reciprocal;

    if v_reciprocal then
      v_low := least(v_uid, _to_user_id);
      v_high := greatest(v_uid, _to_user_id);
      insert into public.dating_matches (user_a, user_b)
      values (v_low, v_high)
      on conflict (user_a, user_b) do nothing
      returning id into v_match_id;

      if v_match_id is null then
        select m.id into v_match_id
        from public.dating_matches m
        where m.user_a = v_low and m.user_b = v_high
        limit 1;
      end if;

      return jsonb_build_object('ok', true, 'matched', true, 'match_id', v_match_id);
    end if;
  end if;

  return jsonb_build_object('ok', true, 'matched', false, 'match_id', null);
end;
$$;

revoke all on function public.record_dating_swipe(uuid, text, text) from public;
grant execute on function public.record_dating_swipe(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Storage bucket `dating-photos`
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'dating-photos',
  'dating-photos',
  true,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']
)
on conflict (id) do update
  set public = true,
      file_size_limit = 10485760;

drop policy if exists "dating-photos read authenticated" on storage.objects;
create policy "dating-photos read authenticated"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id = 'dating-photos');

drop policy if exists "dating-photos owner insert" on storage.objects;
create policy "dating-photos owner insert"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'dating-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "dating-photos owner update" on storage.objects;
create policy "dating-photos owner update"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'dating-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'dating-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "dating-photos owner delete" on storage.objects;
create policy "dating-photos owner delete"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'dating-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.dating_messages;
    exception when duplicate_object then
      null;
    end;
  end if;
end $$;

notify pgrst, 'reload schema';

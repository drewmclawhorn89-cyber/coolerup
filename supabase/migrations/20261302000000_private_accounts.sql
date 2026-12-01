-- ===========================================================================
-- 20261302000000 · PRIVATE ACCOUNTS & FOLLOW REQUESTS
--
-- 1. Adds `profiles.is_private` (default false = Public for all accounts).
--    Grants column-level select/update for `is_private` and
--    `allow_messages_from_everyone`.
-- 2. Adds `public.follow_requests` with owner-scoped RLS.
-- 3. Restricts `videos`, `full_videos`, `likes`, `reposts`, `follows` lists,
--    and comments ON private accounts' videos to owner + approved followers
--    (private users' comments on OTHER people's public videos stay visible).
-- 4. Adds atomic RPCs: `request_follow`, `respond_follow_request`,
--    `remove_follower`, `can_view_account`, `profile_public_counts`, and
--    `can_send_dm`.
-- 5. Auto-approves all pending Follow Requests when switching Private -> Public.
--    Never deletes existing followers when switching Public -> Private.
-- 6. Updates `can_notify` so `@user wants to follow you` notifications work.
-- 7. Enforces Private Account DM gate (followers only unless
--    `allow_messages_from_everyone = true`).
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. Profile `is_private` flag + column grants
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists is_private boolean not null default false,
  add column if not exists allow_messages_from_everyone boolean not null default false;

do $$
begin
  if to_regclass('public.profiles') is not null then
    execute 'grant select (is_private, allow_messages_from_everyone) on public.profiles to anon, authenticated';
    execute 'grant update (is_private, allow_messages_from_everyone) on public.profiles to authenticated';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Follow requests table & RLS
-- ---------------------------------------------------------------------------
create table if not exists public.follow_requests (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references auth.users(id) on delete cascade,
  requester_username text not null,
  target_id uuid not null references public.profiles(id) on delete cascade,
  target_username text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (requester_id, target_id)
);

create index if not exists follow_requests_target_status_idx
  on public.follow_requests (target_id, status, created_at desc);

create index if not exists follow_requests_requester_status_idx
  on public.follow_requests (requester_id, status);

alter table public.follow_requests enable row level security;

revoke all on public.follow_requests from anon;
grant select, insert, update, delete on public.follow_requests to authenticated;

drop policy if exists "follow_requests read own" on public.follow_requests;
create policy "follow_requests read own"
  on public.follow_requests for select
  to authenticated
  using (auth.uid() = requester_id or auth.uid() = target_id);

drop policy if exists "follow_requests insert as requester" on public.follow_requests;
create policy "follow_requests insert as requester"
  on public.follow_requests for insert
  to authenticated
  with check (auth.uid() = requester_id and requester_id <> target_id);

drop policy if exists "follow_requests update target or requester" on public.follow_requests;
create policy "follow_requests update target or requester"
  on public.follow_requests for update
  to authenticated
  using (auth.uid() = target_id or auth.uid() = requester_id)
  with check (auth.uid() = target_id or auth.uid() = requester_id);

drop policy if exists "follow_requests delete own" on public.follow_requests;
create policy "follow_requests delete own"
  on public.follow_requests for delete
  to authenticated
  using (auth.uid() = requester_id or auth.uid() = target_id);

-- ---------------------------------------------------------------------------
-- 3. Privacy visibility helpers
-- ---------------------------------------------------------------------------
create or replace function public.is_approved_follower(
  _owner_id uuid,
  _owner_handle text,
  _viewer_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    case
      when _viewer_id is null then false
      when _owner_id is not null and _viewer_id = _owner_id then true
      else exists (
        select 1
        from public.follows f
        where f.follower_id = _viewer_id
          and (
            (
              coalesce(btrim(_owner_handle), '') <> ''
              and lower(f.following_username) = regexp_replace(lower(btrim(_owner_handle)), '^@+', '')
            )
            or (
              _owner_id is not null
              and exists (
                select 1
                from public.profiles p
                where p.id = _owner_id
                  and lower(f.following_username) = lower(p.handle)
              )
            )
          )
      )
    end;
$$;

revoke all on function public.is_approved_follower(uuid, text, uuid) from public;
grant execute on function public.is_approved_follower(uuid, text, uuid) to anon, authenticated;

create or replace function public.can_view_account(
  _owner_id uuid,
  _owner_handle text,
  _viewer_id uuid
)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner_id uuid;
  v_handle text;
  v_is_private boolean := false;
begin
  if _owner_id is not null then
    select p.id, p.handle, coalesce(p.is_private, false)
      into v_owner_id, v_handle, v_is_private
      from public.profiles p
     where p.id = _owner_id
     limit 1;
  elsif coalesce(btrim(_owner_handle), '') <> '' then
    select p.id, p.handle, coalesce(p.is_private, false)
      into v_owner_id, v_handle, v_is_private
      from public.profiles p
     where lower(p.handle) = regexp_replace(lower(btrim(_owner_handle)), '^@+', '')
     limit 1;
  end if;

  if not coalesce(v_is_private, false) then
    return true;
  end if;

  if _viewer_id is null then
    return false;
  end if;

  if v_owner_id is not null and _viewer_id = v_owner_id then
    return true;
  end if;

  if public.is_admin() then
    return true;
  end if;

  return public.is_approved_follower(v_owner_id, coalesce(v_handle, _owner_handle), _viewer_id);
end;
$$;

revoke all on function public.can_view_account(uuid, text, uuid) from public;
grant execute on function public.can_view_account(uuid, text, uuid) to anon, authenticated;

-- Exposes follower count publicly (number only) for profile headers, while
-- gating video/likes/reposts/following details when locked.
create or replace function public.profile_public_counts(_username text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile_id uuid;
  v_handle text;
  v_is_private boolean := false;
  v_can_view boolean := true;
  v_followers bigint := 0;
  v_following bigint := 0;
  v_videos bigint := 0;
  v_likes bigint := 0;
  v_reposts bigint := 0;
  v_likes_received bigint := 0;
begin
  select p.id, p.handle, coalesce(p.is_private, false)
    into v_profile_id, v_handle, v_is_private
    from public.profiles p
   where lower(p.handle) = regexp_replace(lower(btrim(coalesce(_username, ''))), '^@+', '')
   limit 1;

  if v_profile_id is null then
    return jsonb_build_object(
      'is_private', false,
      'can_view', true,
      'followers', 0,
      'following', 0,
      'videos', 0,
      'likes', 0,
      'reposts', 0,
      'likes_received', 0
    );
  end if;

  v_can_view := public.can_view_account(v_profile_id, v_handle, auth.uid());

  select count(*)
    into v_followers
    from public.follows f
   where lower(f.following_username) = lower(v_handle);

  if v_can_view then
    select count(*) into v_following from public.follows f where f.follower_id = v_profile_id;
    select count(*), coalesce(sum(coalesce(v.likes_count, 0)), 0)
      into v_videos, v_likes_received
      from public.videos v
     where (v.user_id = v_profile_id or lower(v.username) = lower(v_handle))
       and coalesce(v.hidden, false) = false;
    select count(*) into v_likes from public.likes l where l.user_id = v_profile_id;
    select count(*) into v_reposts from public.reposts r where r.user_id = v_profile_id;
  end if;

  return jsonb_build_object(
    'is_private', v_is_private,
    'can_view', v_can_view,
    'followers', v_followers,
    'following', v_following,
    'videos', v_videos,
    'likes', v_likes,
    'reposts', v_reposts,
    'likes_received', v_likes_received
  );
end;
$$;

revoke all on function public.profile_public_counts(text) from public;
grant execute on function public.profile_public_counts(text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. RESTRICTIVE RLS policies for Private Accounts
-- ---------------------------------------------------------------------------
drop policy if exists "private account videos hidden" on public.videos;
create policy "private account videos hidden"
  on public.videos
  as restrictive
  for select
  to anon, authenticated
  using (public.can_view_account(user_id, username, auth.uid()));

drop policy if exists "private account full_videos hidden" on public.full_videos;
create policy "private account full_videos hidden"
  on public.full_videos
  as restrictive
  for select
  to anon, authenticated
  using (public.can_view_account(user_id, username, auth.uid()));

drop policy if exists "private account likes hidden" on public.likes;
create policy "private account likes hidden"
  on public.likes
  as restrictive
  for select
  to anon, authenticated
  using (public.can_view_account(user_id, null, auth.uid()));

drop policy if exists "private account reposts hidden" on public.reposts;
create policy "private account reposts hidden"
  on public.reposts
  as restrictive
  for select
  to anon, authenticated
  using (public.can_view_account(user_id, null, auth.uid()));

drop policy if exists "private account follow lists hidden" on public.follows;
create policy "private account follow lists hidden"
  on public.follows
  as restrictive
  for select
  to anon, authenticated
  using (
    (auth.uid() is not null and follower_id = auth.uid())
    or (
      auth.uid() is not null
      and lower(following_username) = coalesce(
        (select lower(p.handle) from public.profiles p where p.id = auth.uid()),
        ''
      )
    )
    or (
      public.can_view_account(null, following_username, auth.uid())
      and public.can_view_account(follower_id, follower_username, auth.uid())
    )
  );

-- Comments ON a private account's video are hidden from non-followers, while
-- comments left by a private account on OTHER people's PUBLIC videos stay visible.
drop policy if exists "private account video comments hidden" on public.comments;
create policy "private account video comments hidden"
  on public.comments
  as restrictive
  for select
  to anon, authenticated
  using (
    not exists (
      select 1
      from public.videos v
      where v.id = comments.video_id
        and not public.can_view_account(v.user_id, v.username, auth.uid())
    )
  );

drop policy if exists "private account full video comments hidden" on public.full_video_comments;
create policy "private account full video comments hidden"
  on public.full_video_comments
  as restrictive
  for select
  to anon, authenticated
  using (
    not exists (
      select 1
      from public.full_videos v
      where v.id = full_video_comments.video_id
        and not public.can_view_account(v.user_id, v.username, auth.uid())
    )
  );

-- Guard direct inserts into `follows` when the target is private so clients
-- cannot bypass Follow Requests. Authorized server RPCs set
-- `coolerup.allow_follow_insert = '1'` inside their transaction.
create or replace function public.enforce_private_follow_request()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_private boolean := false;
begin
  if current_setting('coolerup.allow_follow_insert', true) = '1' then
    return new;
  end if;

  if auth.uid() is null then
    return new;
  end if;

  select coalesce(p.is_private, false)
    into v_private
    from public.profiles p
   where lower(p.handle) = regexp_replace(lower(btrim(coalesce(new.following_username, ''))), '^@+', '')
   limit 1;

  if coalesce(v_private, false) and not public.is_admin() then
    raise exception 'Follow request required for private accounts.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists follows_private_request_guard on public.follows;
create trigger follows_private_request_guard
  before insert on public.follows
  for each row
  execute function public.enforce_private_follow_request();

-- ---------------------------------------------------------------------------
-- 5. Notification authorization update for Follow Requests
-- ---------------------------------------------------------------------------
create or replace function public.can_notify(_target uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_me text;
  v_them text;
begin
  if _target is null or auth.uid() is null then
    return false;
  end if;

  if _target = auth.uid() then
    return true;
  end if;

  if public.is_admin() then
    return true;
  end if;

  if to_regclass('public.follow_requests') is not null then
    if exists (
      select 1
      from public.follow_requests fr
      where fr.status = 'pending'
        and (
          (fr.requester_id = auth.uid() and fr.target_id = _target)
          or (fr.target_id = auth.uid() and fr.requester_id = _target)
        )
    ) then
      return true;
    end if;
  end if;

  select lower(coalesce(handle, username, ''))
    into v_me
    from public.profiles
   where id = auth.uid();

  select lower(coalesce(handle, username, ''))
    into v_them
    from public.profiles
   where id = _target;

  if coalesce(v_me, '') = '' or coalesce(v_them, '') = '' then
    return false;
  end if;

  return exists (
    select 1
      from public.follows f
     where (lower(f.follower_username) = v_me and lower(f.following_username) = v_them)
        or (lower(f.follower_username) = v_them and lower(f.following_username) = v_me)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Follow Request RPCs + Public transition auto-approve + Remove follower
-- ---------------------------------------------------------------------------
create or replace function public.request_follow(_target_username text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  _uid uuid := auth.uid();
  _me public.profiles%rowtype;
  _target public.profiles%rowtype;
  _clean_target text;
  _req_id uuid;
begin
  if _uid is null then
    return jsonb_build_object('ok', false, 'error', 'Sign in to follow');
  end if;

  select * into _me from public.profiles where id = _uid;
  if not found or coalesce(_me.handle, '') = '' then
    return jsonb_build_object('ok', false, 'error', 'Complete your profile before following');
  end if;

  _clean_target := regexp_replace(lower(btrim(coalesce(_target_username, ''))), '^@+', '');
  if _clean_target = '' then
    return jsonb_build_object('ok', false, 'error', 'Invalid username');
  end if;

  select * into _target
    from public.profiles
   where lower(handle) = _clean_target
   limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Account not found');
  end if;

  if _target.id = _uid or lower(_me.handle) = lower(_target.handle) then
    return jsonb_build_object('ok', false, 'error', 'You can''t follow yourself');
  end if;

  -- Already following?
  if exists (
    select 1
      from public.follows f
     where f.follower_id = _uid
       and lower(f.following_username) = lower(_target.handle)
  ) then
    return jsonb_build_object('ok', true, 'status', 'following');
  end if;

  -- Public account: follow immediately.
  if not coalesce(_target.is_private, false) then
    perform set_config('coolerup.allow_follow_insert', '1', true);
    insert into public.follows (follower_id, follower_username, following_username)
    values (_uid, _me.handle, _target.handle)
    on conflict do nothing;

    return jsonb_build_object('ok', true, 'status', 'following');
  end if;

  -- Private account: create/refresh pending Follow Request and notify target.
  insert into public.follow_requests (
    requester_id,
    requester_username,
    target_id,
    target_username,
    status,
    updated_at
  )
  values (
    _uid,
    _me.handle,
    _target.id,
    _target.handle,
    'pending',
    now()
  )
  on conflict (requester_id, target_id) do update
    set requester_username = excluded.requester_username,
        target_username = excluded.target_username,
        status = 'pending',
        updated_at = now()
  returning id into _req_id;

  if not exists (
    select 1
      from public.notifications n
     where n.target_user_id = _target.id
       and n.actor_user_id = _uid
       and n.type = 'follow_request'
       and coalesce(n.read, false) = false
  ) then
    insert into public.notifications (target_user_id, actor_user_id, type, text, read)
    values (_target.id, _uid, 'follow_request', '@' || _me.handle || ' wants to follow you', false);
  end if;

  return jsonb_build_object(
    'ok', true,
    'status', 'requested',
    'request_id', _req_id,
    'target_id', _target.id
  );
end;
$$;

revoke all on function public.request_follow(text) from public;
grant execute on function public.request_follow(text) to authenticated;

create or replace function public.respond_follow_request(
  _request_id uuid,
  _accept boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  _uid uuid := auth.uid();
  _req public.follow_requests%rowtype;
  _target_handle text;
  _req_handle text;
begin
  if _uid is null then
    return jsonb_build_object('ok', false, 'error', 'Not authenticated');
  end if;

  select * into _req
    from public.follow_requests
   where id = _request_id
   for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Follow request not found');
  end if;

  if _req.target_id <> _uid then
    return jsonb_build_object('ok', false, 'error', 'Forbidden');
  end if;

  select handle into _target_handle from public.profiles where id = _req.target_id;
  select handle into _req_handle from public.profiles where id = _req.requester_id;

  _target_handle := coalesce(_target_handle, _req.target_username);
  _req_handle := coalesce(_req_handle, _req.requester_username);

  if _accept then
    perform set_config('coolerup.allow_follow_insert', '1', true);
    if not exists (
      select 1
        from public.follows f
       where f.follower_id = _req.requester_id
         and lower(f.following_username) = lower(_target_handle)
    ) then
      insert into public.follows (follower_id, follower_username, following_username)
      values (_req.requester_id, _req_handle, _target_handle);
    end if;

    update public.follow_requests
       set status = 'approved',
           updated_at = now()
     where id = _req.id;
  else
    -- Decline silently: never notify the requester.
    update public.follow_requests
       set status = 'declined',
           updated_at = now()
     where id = _req.id;
  end if;

  update public.notifications
     set read = true
   where target_user_id = _uid
     and actor_user_id = _req.requester_id
     and type = 'follow_request';

  return jsonb_build_object(
    'ok', true,
    'status', case when _accept then 'approved' else 'declined' end,
    'requester_username', _req_handle
  );
end;
$$;

revoke all on function public.respond_follow_request(uuid, boolean) from public;
grant execute on function public.respond_follow_request(uuid, boolean) to authenticated;

create or replace function public.remove_follower(_follower_username text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  _uid uuid := auth.uid();
  _my_handle text;
  _clean_follower text;
begin
  if _uid is null then
    return jsonb_build_object('ok', false, 'error', 'Not authenticated');
  end if;

  select handle into _my_handle from public.profiles where id = _uid;
  _clean_follower := regexp_replace(lower(btrim(coalesce(_follower_username, ''))), '^@+', '');

  if coalesce(_my_handle, '') = '' or _clean_follower = '' then
    return jsonb_build_object('ok', false, 'error', 'Invalid follower');
  end if;

  delete from public.follows
   where lower(following_username) = lower(_my_handle)
     and lower(follower_username) = _clean_follower;

  delete from public.follow_requests
   where target_id = _uid
     and lower(requester_username) = _clean_follower;

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.remove_follower(text) from public;
grant execute on function public.remove_follower(text) to authenticated;

-- Switching from Private (true) -> Public (false) auto-approves all pending requests.
-- Switching Public -> Private NEVER removes existing followers.
create or replace function public.auto_approve_follow_requests_on_public()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  _req record;
  _target_handle text;
  _req_handle text;
begin
  if coalesce(old.is_private, false) = true and coalesce(new.is_private, false) = false then
    _target_handle := coalesce(new.handle, '');
    if _target_handle <> '' then
      perform set_config('coolerup.allow_follow_insert', '1', true);
      for _req in
        select fr.id, fr.requester_id, fr.requester_username
          from public.follow_requests fr
         where fr.target_id = new.id
           and fr.status = 'pending'
      loop
        select handle into _req_handle from public.profiles where id = _req.requester_id;
        _req_handle := coalesce(_req_handle, _req.requester_username);

        if not exists (
          select 1
            from public.follows f
           where f.follower_id = _req.requester_id
             and lower(f.following_username) = lower(_target_handle)
        ) then
          insert into public.follows (follower_id, follower_username, following_username)
          values (_req.requester_id, _req_handle, _target_handle);
        end if;
      end loop;

      update public.follow_requests
         set status = 'approved',
             updated_at = now()
       where target_id = new.id
         and status = 'pending';

      update public.notifications
         set read = true
       where target_user_id = new.id
         and type = 'follow_request';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_private_to_public_auto_approve on public.profiles;
create trigger profiles_private_to_public_auto_approve
  after update of is_private on public.profiles
  for each row
  execute function public.auto_approve_follow_requests_on_public();

-- ---------------------------------------------------------------------------
-- 7. Private Account DM Gate
-- ---------------------------------------------------------------------------
create or replace function public.can_send_dm(
  _sender_id uuid,
  _recipient_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    case
      when _sender_id is null or _recipient_id is null then false
      when _sender_id = _recipient_id then true
      else (
        not coalesce(
          (select p.is_private from public.profiles p where p.id = _recipient_id),
          false
        )
        or coalesce(
          (select p.allow_messages_from_everyone from public.profiles p where p.id = _recipient_id),
          false
        )
        or exists (
          select 1
            from public.follows f
            join public.profiles rp on rp.id = _recipient_id
           where f.follower_id = _sender_id
             and lower(f.following_username) = lower(rp.handle)
        )
      )
    end;
$$;

revoke all on function public.can_send_dm(uuid, uuid) from public;
grant execute on function public.can_send_dm(uuid, uuid) to authenticated, service_role;

create or replace function public.enforce_private_account_dm()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.can_send_dm(new.from_id, new.to_id) then
    raise exception 'This account is private. Only followers can DM unless they turn on Allow everyone to DM.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists direct_messages_private_account_guard on public.direct_messages;
create trigger direct_messages_private_account_guard
  before insert on public.direct_messages
  for each row
  execute function public.enforce_private_account_dm();

notify pgrst, 'reload schema';

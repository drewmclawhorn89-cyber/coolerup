-- ===========================================================================
-- 20261308000000 · AUTO BAN → SOFT-DELETE + RESTORE
--
-- Adds Auto Ban back, but it never hard-deletes anything. Every takedown is a
-- soft delete: the row stays in the database, the content just stops being
-- visible. Admin > Hidden / Taken Down lists everything, and Restore puts it
-- straight back with its likes / views / comments intact.
--
-- Rules implemented here:
--   * videos / comments / direct_messages / profiles get hidden_at,
--     hidden_reason and banned_by columns (hidden boolean where missing).
--   * Auto Ban sets hidden_at = now(), hidden_reason = 'Auto Ban: <reason>',
--     banned_by = 'Auto Ban'. It NEVER deletes a row.
--   * 3 warnings = auto-ban account: 24 hours first time, 7 days second time.
--     @drewmclawhorn3 can never be auto-banned.
--   * Restored content is added to moderation_allowlist so Auto Ban will not
--     re-ban it for the same reason.
--   * No hard-delete function survives: purge_hidden_videos() is neutralised
--     and admin_delete_reported_post() now hides instead of deleting.
--   * restore_all_taken_down_content() no longer wipes soft-deletes / strikes;
--     it only restores rows from the legacy deleted_content archive.
--
-- Idempotent: safe to run more than once.
-- ===========================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. Soft-delete columns
-- ---------------------------------------------------------------------------

do $$
begin
  if to_regclass('public.videos') is not null then
    alter table public.videos add column if not exists hidden boolean not null default false;
    alter table public.videos add column if not exists hidden_at timestamptz;
    alter table public.videos add column if not exists hidden_reason text;
    alter table public.videos add column if not exists hidden_by text;
    alter table public.videos add column if not exists banned_by text;
  end if;

  if to_regclass('public.comments') is not null then
    alter table public.comments add column if not exists hidden boolean not null default false;
    alter table public.comments add column if not exists hidden_at timestamptz;
    alter table public.comments add column if not exists hidden_reason text;
    alter table public.comments add column if not exists banned_by text;
  end if;

  if to_regclass('public.direct_messages') is not null then
    alter table public.direct_messages add column if not exists hidden boolean not null default false;
    alter table public.direct_messages add column if not exists hidden_at timestamptz;
    alter table public.direct_messages add column if not exists hidden_reason text;
    alter table public.direct_messages add column if not exists banned_by text;
  end if;

  if to_regclass('public.messages') is not null then
    alter table public.messages add column if not exists hidden boolean not null default false;
    alter table public.messages add column if not exists hidden_at timestamptz;
    alter table public.messages add column if not exists hidden_reason text;
    alter table public.messages add column if not exists banned_by text;
  end if;

  if to_regclass('public.profiles') is not null then
    alter table public.profiles add column if not exists hidden boolean not null default false;
    alter table public.profiles add column if not exists hidden_at timestamptz;
    alter table public.profiles add column if not exists hidden_reason text;
    alter table public.profiles add column if not exists banned_by text;
  end if;

  if to_regclass('public.user_strikes') is not null then
    alter table public.user_strikes add column if not exists ban_count integer not null default 0;
    alter table public.user_strikes add column if not exists ban_until timestamptz;
  end if;
end $$;

create index if not exists videos_hidden_at_idx on public.videos (hidden_at desc);
create index if not exists comments_hidden_at_idx on public.comments (hidden_at desc);

-- ---------------------------------------------------------------------------
-- 2. Allow-list: restored content is never re-banned for the same reason
-- ---------------------------------------------------------------------------

create table if not exists public.moderation_allowlist (
  id uuid primary key default gen_random_uuid(),
  content_type text not null,
  content_id uuid not null,
  reason text,
  allowed_by text not null default 'Admin',
  created_at timestamptz not null default now(),
  unique (content_type, content_id)
);

alter table public.moderation_allowlist enable row level security;

drop policy if exists "admins read allowlist" on public.moderation_allowlist;
create policy "admins read allowlist" on public.moderation_allowlist
  for select to authenticated
  using (public.has_role(auth.uid(), 'admin'));

revoke all on public.moderation_allowlist from public, anon, authenticated;
grant select on public.moderation_allowlist to authenticated;
grant all on public.moderation_allowlist to service_role;

create or replace function public.safety_is_allowlisted(_content_type text, _content_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.moderation_allowlist a
     where a.content_type = _content_type
       and a.content_id = _content_id
  );
$$;

grant execute on function public.safety_is_allowlisted(text, uuid) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Videos: hide on write (soft-delete)
-- ---------------------------------------------------------------------------

create or replace function public.safety_guard_video()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  kind text;
  owner_uid uuid := new.user_id;
begin
  -- Reposts are other people's videos. They are never flagged.
  if new.source_id is not null
     or coalesce(new.source_url, '') <> ''
     or coalesce(new.is_tiktok, false) then
    return new;
  end if;

  if owner_uid is null then
    select p.id into owner_uid
      from public.profiles p
     where lower(btrim(p.handle)) = lower(btrim(coalesce(new.username, '')))
     limit 1;
  end if;

  -- Never touch the owner's own posts.
  if to_regprocedure('public.is_owner_uid(uuid)') is not null
     and public.is_owner_uid(owner_uid) then
    return new;
  end if;

  -- A restored video is allow-listed; do not take it down again.
  if public.safety_is_allowlisted('video', new.id) then
    return new;
  end if;

  kind := public.safety_classify(new.caption, 'caption');
  if kind is null then
    return new;
  end if;

  -- SOFT DELETE: keep the row, hide it from every feed / grid / search.
  new.hidden := true;
  new.hidden_reason := 'Auto Ban: ' || public.safety_reason(kind);
  new.hidden_at := now();
  new.hidden_by := 'Auto Ban';
  new.banned_by := 'Auto Ban';

  perform public.safety_log(
    owner_uid, new.username, 'video_hidden', kind, 'video', new.id, new.caption
  );

  return new;
end
$$;

drop trigger if exists videos_safety_guard on public.videos;
create trigger videos_safety_guard
  before insert on public.videos
  for each row execute function public.safety_guard_video();

drop trigger if exists videos_safety_guard_update on public.videos;
create trigger videos_safety_guard_update
  before update of caption on public.videos
  for each row execute function public.safety_guard_video();

-- ---------------------------------------------------------------------------
-- 4. Comments: insert but hidden (soft-delete)
-- ---------------------------------------------------------------------------

create or replace function public.safety_guard_comment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  kind text;
  owner_uid uuid;
  video_owner uuid;
begin
  if public.safety_is_allowlisted('comment', new.id) then
    return new;
  end if;

  kind := public.safety_classify(new.body, 'comment');
  if kind is null then
    return new;
  end if;

  select v.user_id into video_owner from public.videos v where v.id = new.video_id;

  select p.id into owner_uid
    from public.profiles p
   where lower(btrim(p.handle)) = lower(btrim(coalesce(new.username, '')))
   limit 1;

  -- The owner and the video's own author may speak freely.
  if to_regprocedure('public.is_owner_uid(uuid)') is not null
     and (public.is_owner_uid(owner_uid) or public.is_owner_uid(video_owner)) then
    return new;
  end if;

  perform public.safety_log(
    owner_uid, new.username, 'comment_hidden', kind, 'comment', new.id, new.body
  );

  -- SOFT DELETE: keep the comment, hide it. Likes and replies survive.
  new.hidden := true;
  new.hidden_reason := 'Auto Ban: ' || public.safety_reason(kind);
  new.hidden_at := now();
  new.banned_by := 'Auto Ban';

  return new;
end
$$;

drop trigger if exists comments_safety_guard on public.comments;
create trigger comments_safety_guard
  before insert on public.comments
  for each row execute function public.safety_guard_comment();

-- ---------------------------------------------------------------------------
-- 5. Direct messages: insert but hidden (soft-delete)
-- ---------------------------------------------------------------------------

create or replace function public.safety_guard_dm()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  kind text;
begin
  if public.safety_is_allowlisted('message', new.id) then
    return new;
  end if;

  kind := public.safety_classify(new.message, 'any');
  if kind is null then
    return new;
  end if;

  if to_regprocedure('public.is_owner_uid(uuid)') is not null
     and public.is_owner_uid(new.from_id) then
    return new;
  end if;

  perform public.safety_log(
    new.from_id, new.from_username, 'message_hidden', kind, 'message', new.id, new.message
  );

  new.hidden := true;
  new.hidden_reason := 'Auto Ban: ' || public.safety_reason(kind);
  new.hidden_at := now();
  new.banned_by := 'Auto Ban';

  return new;
end
$$;

do $$
begin
  if to_regclass('public.direct_messages') is not null then
    drop trigger if exists direct_messages_safety_guard on public.direct_messages;
    create trigger direct_messages_safety_guard
      before insert on public.direct_messages
      for each row execute function public.safety_guard_dm();
  end if;
end $$;

-- Keep the legacy messages trigger soft too (some code paths still use it).
create or replace function public.safety_guard_message()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  kind text;
begin
  if public.safety_is_allowlisted('message', new.id) then
    return new;
  end if;

  kind := public.safety_classify(new.message, 'any');
  if kind is null then
    return new;
  end if;

  if to_regprocedure('public.is_owner_uid(uuid)') is not null
     and public.is_owner_uid(new.sender_id) then
    return new;
  end if;

  perform public.safety_log(
    new.sender_id, null, 'message_hidden', kind, 'message', new.id, new.message
  );

  new.hidden := true;
  new.hidden_reason := 'Auto Ban: ' || public.safety_reason(kind);
  new.hidden_at := now();
  new.banned_by := 'Auto Ban';

  return new;
end
$$;

do $$
begin
  if to_regclass('public.messages') is not null then
    drop trigger if exists messages_safety_guard on public.messages;
    create trigger messages_safety_guard
      before insert on public.messages
      for each row execute function public.safety_guard_message();
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 6. Profiles: flag, never blank or delete
-- ---------------------------------------------------------------------------

create or replace function public.safety_guard_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  kind text;
  offending text;
begin
  if to_regprocedure('public.is_owner_uid(uuid)') is not null
     and public.is_owner_uid(new.id) then
    return new;
  end if;

  if public.safety_is_allowlisted('profile', new.id) then
    return new;
  end if;

  offending := coalesce(new.display_name, '') || ' ' || coalesce(new.bio, '');

  kind := public.safety_classify(offending, 'profile');
  if kind is null then
    return new;
  end if;

  perform public.safety_log(
    new.id, new.handle, 'profile_hidden', kind, 'profile', new.id, offending
  );

  -- SOFT DELETE: keep the original text so Restore can bring it back.
  new.hidden := true;
  new.hidden_reason := 'Auto Ban: ' || public.safety_reason(kind);
  new.hidden_at := now();
  new.banned_by := 'Auto Ban';

  return new;
end
$$;

drop trigger if exists profiles_safety_guard on public.profiles;
create trigger profiles_safety_guard
  before update of bio, display_name on public.profiles
  for each row execute function public.safety_guard_profile();

drop trigger if exists profiles_safety_guard_insert on public.profiles;
create trigger profiles_safety_guard_insert
  before insert on public.profiles
  for each row execute function public.safety_guard_profile();

-- ---------------------------------------------------------------------------
-- 7. Sweep: soft-delete what is already published
-- ---------------------------------------------------------------------------

create or replace function public.safety_bot_sweep()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_videos integer := 0;
  v_comments integer := 0;
  v_profiles integer := 0;
  r record;
  kind text;
begin
  if auth.uid() is not null
     and not public.has_role(auth.uid(), 'admin')
     and not (to_regprocedure('public.is_owner_uid(uuid)') is not null
              and public.is_owner_uid(auth.uid())) then
    return jsonb_build_object('ok', false, 'error', 'not_authorized');
  end if;

  -- Videos.
  for r in
    select id, username, user_id, caption
      from public.videos
     where hidden = false
       and source_id is null
       and coalesce(source_url, '') = ''
       and coalesce(is_tiktok, false) = false
  loop
    if to_regprocedure('public.is_owner_uid(uuid)') is not null
       and public.is_owner_uid(r.user_id) then
      continue;
    end if;
    if public.safety_is_allowlisted('video', r.id) then
      continue;
    end if;
    kind := public.safety_classify(r.caption, 'caption');
    if kind is null then
      continue;
    end if;
    update public.videos
       set hidden = true,
           hidden_reason = 'Auto Ban: ' || public.safety_reason(kind),
           hidden_at = now(),
           hidden_by = 'Auto Ban',
           banned_by = 'Auto Ban'
     where id = r.id;
    perform public.safety_log(r.user_id, r.username, 'video_hidden', kind, 'video', r.id, r.caption);
    v_videos := v_videos + 1;
  end loop;

  -- Comments: soft-delete, never delete.
  for r in
    select c.id, c.username, c.body
      from public.comments c
     where coalesce(c.hidden, false) = false
  loop
    if public.safety_is_allowlisted('comment', r.id) then
      continue;
    end if;
    kind := public.safety_classify(r.body, 'comment');
    if kind is null then
      continue;
    end if;
    perform public.safety_log(null, r.username, 'comment_hidden', kind, 'comment', r.id, r.body);
    update public.comments
       set hidden = true,
           hidden_reason = 'Auto Ban: ' || public.safety_reason(kind),
           hidden_at = now(),
           banned_by = 'Auto Ban'
     where id = r.id;
    v_comments := v_comments + 1;
  end loop;

  -- Profiles: flag, keep text.
  for r in
    select id, handle, display_name, bio from public.profiles
  loop
    if to_regprocedure('public.is_owner_uid(uuid)') is not null
       and public.is_owner_uid(r.id) then
      continue;
    end if;
    if public.safety_is_allowlisted('profile', r.id) then
      continue;
    end if;
    kind := public.safety_classify(
      coalesce(r.display_name, '') || ' ' || coalesce(r.bio, ''), 'profile'
    );
    if kind is null then
      continue;
    end if;
    perform public.safety_log(r.id, r.handle, 'profile_hidden', kind, 'profile', r.id,
                              coalesce(r.display_name, '') || ' ' || coalesce(r.bio, ''));
    update public.profiles
       set hidden = true,
           hidden_reason = 'Auto Ban: ' || public.safety_reason(kind),
           hidden_at = now(),
           banned_by = 'Auto Ban'
     where id = r.id;
    v_profiles := v_profiles + 1;
  end loop;

  return jsonb_build_object(
    'ok', true,
    'videos_hidden', v_videos,
    'comments_hidden', v_comments,
    'profiles_hidden', v_profiles
  );
end
$$;

revoke all on function public.safety_bot_sweep() from public;
grant execute on function public.safety_bot_sweep() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8. Purge is gone: hiding is the strongest action we take
-- ---------------------------------------------------------------------------

create or replace function public.purge_hidden_videos()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Hard delete is disabled by design. Hidden videos stay in the database so
  -- Admin > Hidden / Taken Down can always restore them.
  return jsonb_build_object('ok', true, 'deleted', 0, 'note', 'soft-delete only');
end
$$;

revoke all on function public.purge_hidden_videos() from public;
grant execute on function public.purge_hidden_videos() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 9. Warning ladder: 3 strikes = 24h ban, next = 7 days. Owner immune.
-- ---------------------------------------------------------------------------

create or replace function public.auto_moderate(
  p_user_id uuid,
  p_username text,
  p_kind text,
  p_reason text,
  p_content_type text default null,
  p_content_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  row_strike public.user_strikes%rowtype;
  new_count integer;
  new_ban_count integer;
  action text;
  ban_until timestamptz;
  message text;
  excerpt text;
  target_email text;
  target_phone text;
  dev record;
begin
  if p_user_id is null then
    return jsonb_build_object('ok', false, 'error', 'no_user');
  end if;

  -- A signed-in client may only moderate itself. service_role / admins exempt.
  if auth.uid() is not null
     and p_user_id <> auth.uid()
     and not public.has_role(auth.uid(), 'admin') then
    return jsonb_build_object('ok', false, 'error', 'not_authorized');
  end if;

  -- The owner can NEVER be auto-banned. Also protect admins.
  if public.is_owner_uid(p_user_id) then
    return jsonb_build_object('ok', false, 'error', 'target_is_owner', 'strike', 0);
  end if;
  if public.has_role(p_user_id, 'admin') then
    return jsonb_build_object('ok', false, 'error', 'target_is_admin', 'strike', 0);
  end if;

  select * into row_strike from public.user_strikes where user_id = p_user_id;

  -- Capture an excerpt before hiding.
  if p_content_id is not null then
    if p_content_type = 'comment' then
      begin
        select left(coalesce(body, ''), 280) into excerpt
          from public.comments where id = p_content_id;
      exception when others then excerpt := null;
      end;
    elsif p_content_type = 'video' then
      begin
        select left(coalesce(caption, ''), 280) into excerpt
          from public.videos where id = p_content_id;
      exception when others then excerpt := null;
      end;
    end if;
  end if;

  -- SOFT DELETE the offending content on every strike.
  if p_content_id is not null then
    if p_content_type = 'comment' then
      begin
        update public.comments
           set hidden = true,
               hidden_reason = 'Auto Ban: ' || coalesce(p_reason, 'Breaks Coolerup rules'),
               hidden_at = now(),
               banned_by = 'Auto Ban'
         where id = p_content_id;
      exception when others then null;
      end;
    elsif p_content_type = 'video' then
      begin
        update public.videos
           set hidden = true,
               hidden_reason = 'Auto Ban: ' || coalesce(p_reason, 'Breaks Coolerup rules'),
               hidden_at = now(),
               hidden_by = 'Auto Ban',
               banned_by = 'Auto Ban'
         where id = p_content_id;
      exception when others then null;
      end;
    end if;
  end if;

  new_count := coalesce(row_strike.strike_count, 0) + 1;

  if new_count <= 2 then
    action := 'warn';
    message := 'Warning ' || new_count || '/3 — This breaks Coolerup rules';
  else
    -- 3rd strike = first auto-ban (24h). Every ban after that = 7 days.
    new_ban_count := coalesce(row_strike.ban_count, 0) + 1;
    if new_ban_count <= 1 then
      ban_until := now() + interval '24 hours';
      message := 'Warning 3/3 — Your account is banned for 24 hours.';
    else
      ban_until := now() + interval '7 days';
      message := 'Your account is banned for 7 days.';
    end if;
    action := 'ban';
  end if;

  insert into public.user_strikes as us (
    user_id, username, strike_count, last_reason, last_kind,
    last_content_type, last_content_id, muted_until, banned_at,
    is_permanent, ban_count, ban_until, updated_at
  )
  values (
    p_user_id, coalesce(p_username, 'unknown'), new_count, p_reason, p_kind,
    p_content_type, p_content_id, ban_until,
    case when action = 'ban' then now() else null end,
    false,
    case when action = 'ban' then new_ban_count else coalesce(row_strike.ban_count, 0) end,
    ban_until,
    now()
  )
  on conflict (user_id) do update
    set username = excluded.username,
        strike_count = excluded.strike_count,
        last_reason = excluded.last_reason,
        last_kind = excluded.last_kind,
        last_content_type = excluded.last_content_type,
        last_content_id = excluded.last_content_id,
        muted_until = coalesce(excluded.muted_until, us.muted_until),
        banned_at = coalesce(excluded.banned_at, us.banned_at),
        is_permanent = false,
        ban_count = excluded.ban_count,
        ban_until = excluded.ban_until,
        updated_at = now();

  insert into public.moderation_log (
    action, actor, auto, reason, username, user_id,
    is_permanent, expires_at, window_hours,
    kind, content_type, content_id, content_excerpt, strike_count
  )
  values (
    action, 'Coolerup Safety Bot', true, p_reason, coalesce(p_username, 'unknown'), p_user_id,
    false, ban_until,
    case when action = 'ban' then
      case when coalesce(row_strike.ban_count, 0) = 0 then 24 else 168 end
    else null end,
    p_kind, p_content_type, p_content_id, excerpt, new_count
  );

  if action = 'ban' then
    insert into public.banned_users (
      username, user_id, reason, kind, is_permanent, auto, banned_by, expires_at
    )
    values (
      coalesce(p_username, 'unknown'), p_user_id, p_reason, 'ban', false, true,
      'Auto Ban', ban_until
    )
    on conflict (username) do update
      set user_id = excluded.user_id,
          reason = excluded.reason,
          is_permanent = false,
          auto = true,
          banned_by = 'Auto Ban',
          expires_at = excluded.expires_at;

    begin
      select u.email, u.phone into target_email, target_phone
      from auth.users u where u.id = p_user_id;
    exception when others then
      target_email := null;
      target_phone := null;
    end;

    perform public.ban_identity('email', target_email, p_reason, p_user_id, p_username);
    perform public.ban_identity('phone', target_phone, p_reason, p_user_id, p_username);

    for dev in select device_id from public.user_devices where user_id = p_user_id loop
      perform public.ban_identity('device', dev.device_id, p_reason, p_user_id, p_username);
    end loop;
  end if;

  return jsonb_build_object(
    'ok', true,
    'strike', new_count,
    'action', action,
    'permanent', false,
    'muted_until', ban_until,
    'deleted', false,
    'hidden', p_content_id is not null,
    'message', message
  );
end
$$;

revoke all on function public.auto_moderate(uuid, text, text, text, text, uuid) from public;
grant execute on function public.auto_moderate(uuid, text, text, text, text, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 10. Admin RPCs: list / restore / keep hidden / restore all / manual hide
-- ---------------------------------------------------------------------------

create or replace function public.admin_hidden_content(_limit integer default 500)
returns table (
  content_type text,
  content_id uuid,
  username text,
  user_id uuid,
  thumbnail_url text,
  media_url text,
  preview text,
  reason text,
  hidden_at timestamptz,
  banned_by text,
  reported_by text,
  report_reason text,
  likes integer,
  views integer,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  with hidden_videos as (
    select
      'video'::text as content_type,
      v.id as content_id,
      v.username,
      v.user_id,
      coalesce(fv.thumbnail_url, v.video_url) as thumbnail_url,
      v.video_url as media_url,
      left(coalesce(v.caption, ''), 280) as preview,
      v.hidden_reason as reason,
      v.hidden_at,
      coalesce(v.banned_by, v.hidden_by, 'Auto Ban') as banned_by,
      (select r.reporter_username from public.reports r
        where r.video_id = v.id order by r.created_at desc limit 1) as reported_by,
      (select r.reason from public.reports r
        where r.video_id = v.id order by r.created_at desc limit 1) as report_reason,
      coalesce(v.likes_count, 0) as likes,
      coalesce(v.views_count, 0) as views,
      v.created_at
    from public.videos v
    left join public.full_videos fv on fv.id = v.id
    where v.hidden = true or v.hidden_at is not null
  ),
  hidden_comments as (
    select
      'comment'::text,
      c.id,
      c.username,
      (select p.id from public.profiles p
        where lower(btrim(p.handle)) = lower(btrim(coalesce(c.username, ''))) limit 1),
      null::text,
      null::text,
      left(coalesce(c.body, ''), 280),
      c.hidden_reason,
      c.hidden_at,
      coalesce(c.banned_by, 'Auto Ban'),
      (select r.reporter_username from public.reports r
        where r.comment_id = c.id order by r.created_at desc limit 1),
      (select r.reason from public.reports r
        where r.comment_id = c.id order by r.created_at desc limit 1),
      0,
      0,
      c.created_at
    from public.comments c
    where c.hidden = true or c.hidden_at is not null
  ),
  hidden_profiles as (
    select
      'profile'::text,
      p.id,
      p.handle,
      p.id,
      p.avatar_url,
      null::text,
      left(coalesce(p.display_name, '') || ' ' || coalesce(p.bio, ''), 280),
      p.hidden_reason,
      p.hidden_at,
      coalesce(p.banned_by, 'Auto Ban'),
      null::text,
      null::text,
      0,
      0,
      p.created_at
    from public.profiles p
    where p.hidden = true or p.hidden_at is not null
  )
  select * from (
    select * from hidden_videos
    union all
    select * from hidden_comments
    union all
    select * from hidden_profiles
  ) x
  where public.has_role(auth.uid(), 'admin')
  order by hidden_at desc nulls last
  limit coalesce(_limit, 500);
$$;

revoke all on function public.admin_hidden_content(integer) from public, anon;
grant execute on function public.admin_hidden_content(integer) to authenticated, service_role;

create or replace function public.admin_restore_hidden(_content_type text, _content_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_actor text;
  v_username text;
  v_user_id uuid;
  v_reason text;
  v_video_id uuid;
begin
  if not public.has_role(v_me, 'admin') then
    return jsonb_build_object('ok', false, 'error', 'Admins only');
  end if;

  select public.norm_handle(p.handle) into v_actor
    from public.profiles p where p.id = v_me limit 1;

  if _content_type = 'video' then
    select username, user_id, hidden_reason into v_username, v_user_id, v_reason
      from public.videos where id = _content_id;
    update public.videos
       set hidden = false, hidden_at = null, hidden_reason = null,
           hidden_by = null, banned_by = null
     where id = _content_id;
    v_video_id := _content_id;
  elsif _content_type = 'comment' then
    select username, hidden_reason into v_username, v_reason
      from public.comments where id = _content_id;
    select p.id into v_user_id from public.profiles p
      where lower(btrim(p.handle)) = lower(btrim(coalesce(v_username, ''))) limit 1;
    update public.comments
       set hidden = false, hidden_at = null, hidden_reason = null, banned_by = null
     where id = _content_id;
  elsif _content_type = 'profile' then
    select handle, id, hidden_reason into v_username, v_user_id, v_reason
      from public.profiles where id = _content_id;
    update public.profiles
       set hidden = false, hidden_at = null, hidden_reason = null, banned_by = null
     where id = _content_id;
  elsif _content_type = 'message' then
    select from_username, from_id, hidden_reason into v_username, v_user_id, v_reason
      from public.direct_messages where id = _content_id;
    update public.direct_messages
       set hidden = false, hidden_at = null, hidden_reason = null, banned_by = null
     where id = _content_id;
  else
    return jsonb_build_object('ok', false, 'error', 'Unknown content type');
  end if;

  -- Never auto-ban this item for the same reason again.
  insert into public.moderation_allowlist (content_type, content_id, reason, allowed_by)
  values (_content_type, _content_id, v_reason, coalesce(v_actor, 'Admin'))
  on conflict (content_type, content_id) do update
    set reason = excluded.reason, allowed_by = excluded.allowed_by;

  -- In-app alert to the owner of the content.
  if v_user_id is not null then
    begin
      insert into public.notifications (target_user_id, actor_user_id, type, text, video_id)
      values (
        v_user_id, v_me, 'content_restored',
        case when _content_type = 'video'
             then 'Your video was restored — sorry, it didn''t need to be taken down.'
             else 'Your content was restored — sorry, it didn''t need to be taken down.'
        end,
        v_video_id
      );
    exception when others then null;
    end;
  end if;

  insert into public.moderation_log (
    user_id, username, action, reason, auto, actor, actor_id,
    content_type, content_id, content_excerpt
  )
  values (
    v_user_id, coalesce(v_username, 'unknown'), 'content_restored',
    coalesce(v_reason, 'Restored by admin'), false, coalesce(v_actor, 'admin'), v_me,
    _content_type, _content_id, null
  );

  return jsonb_build_object('ok', true, 'restored', true);
end
$$;

revoke all on function public.admin_restore_hidden(text, uuid) from public, anon;
grant execute on function public.admin_restore_hidden(text, uuid) to authenticated, service_role;

create or replace function public.admin_keep_hidden(_content_type text, _content_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_actor text;
begin
  if not public.has_role(v_me, 'admin') then
    return jsonb_build_object('ok', false, 'error', 'Admins only');
  end if;

  select public.norm_handle(p.handle) into v_actor
    from public.profiles p where p.id = v_me limit 1;

  insert into public.moderation_log (
    action, reason, auto, actor, actor_id, content_type, content_id
  )
  values ('content_kept_hidden', 'Admin kept content hidden', false,
          coalesce(v_actor, 'admin'), v_me, _content_type, _content_id);

  return jsonb_build_object('ok', true, 'kept_hidden', true);
end
$$;

revoke all on function public.admin_keep_hidden(text, uuid) from public, anon;
grant execute on function public.admin_keep_hidden(text, uuid) to authenticated, service_role;

create or replace function public.admin_restore_all_auto_banned()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_actor text;
  r record;
  n integer := 0;
begin
  if not public.has_role(v_me, 'admin') then
    return jsonb_build_object('ok', false, 'error', 'Admins only');
  end if;

  select public.norm_handle(p.handle) into v_actor
    from public.profiles p where p.id = v_me limit 1;

  for r in
    select id, username, user_id, hidden_reason from public.videos
     where hidden_at is not null
       and coalesce(banned_by, hidden_by, 'Auto Ban') = 'Auto Ban'
  loop
    update public.videos
       set hidden = false, hidden_at = null, hidden_reason = null,
           hidden_by = null, banned_by = null
     where id = r.id;
    insert into public.moderation_allowlist (content_type, content_id, reason, allowed_by)
    values ('video', r.id, r.hidden_reason, coalesce(v_actor, 'Admin'))
    on conflict (content_type, content_id) do update set reason = excluded.reason;
    if r.user_id is not null then
      begin
        insert into public.notifications (target_user_id, actor_user_id, type, text, video_id)
        values (r.user_id, v_me, 'content_restored',
                'Your video was restored — sorry, it didn''t need to be taken down.', r.id);
      exception when others then null;
      end;
    end if;
    n := n + 1;
  end loop;

  for r in
    select id, username, hidden_reason from public.comments
     where hidden_at is not null and coalesce(banned_by, 'Auto Ban') = 'Auto Ban'
  loop
    update public.comments
       set hidden = false, hidden_at = null, hidden_reason = null, banned_by = null
     where id = r.id;
    insert into public.moderation_allowlist (content_type, content_id, reason, allowed_by)
    values ('comment', r.id, r.hidden_reason, coalesce(v_actor, 'Admin'))
    on conflict (content_type, content_id) do update set reason = excluded.reason;
    n := n + 1;
  end loop;

  for r in
    select id, handle, hidden_reason from public.profiles
     where hidden_at is not null and coalesce(banned_by, 'Auto Ban') = 'Auto Ban'
  loop
    update public.profiles
       set hidden = false, hidden_at = null, hidden_reason = null, banned_by = null
     where id = r.id;
    insert into public.moderation_allowlist (content_type, content_id, reason, allowed_by)
    values ('profile', r.id, r.hidden_reason, coalesce(v_actor, 'Admin'))
    on conflict (content_type, content_id) do update set reason = excluded.reason;
    n := n + 1;
  end loop;

  insert into public.moderation_log (action, reason, auto, actor, actor_id)
  values ('restore_all_auto_banned', 'Restored ' || n || ' item(s)', false,
          coalesce(v_actor, 'admin'), v_me);

  return jsonb_build_object('ok', true, 'restored', n);
end
$$;

revoke all on function public.admin_restore_all_auto_banned() from public, anon;
grant execute on function public.admin_restore_all_auto_banned() to authenticated, service_role;

create or replace function public.admin_hide_content(
  _content_type text,
  _content_id uuid,
  _reason text default 'Hidden by admin'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_actor text;
begin
  if not public.has_role(v_me, 'admin') then
    return jsonb_build_object('ok', false, 'error', 'Admins only');
  end if;

  select public.norm_handle(p.handle) into v_actor
    from public.profiles p where p.id = v_me limit 1;

  if _content_type = 'video' then
    update public.videos
       set hidden = true, hidden_at = now(),
           hidden_reason = 'Hidden by admin: ' || coalesce(_reason, 'Reported content'),
           banned_by = 'Admin'
     where id = _content_id;
  elsif _content_type = 'comment' then
    update public.comments
       set hidden = true, hidden_at = now(),
           hidden_reason = 'Hidden by admin: ' || coalesce(_reason, 'Reported content'),
           banned_by = 'Admin'
     where id = _content_id;
  elsif _content_type = 'profile' then
    update public.profiles
       set hidden = true, hidden_at = now(),
           hidden_reason = 'Hidden by admin: ' || coalesce(_reason, 'Reported content'),
           banned_by = 'Admin'
     where id = _content_id;
  else
    return jsonb_build_object('ok', false, 'error', 'Unknown content type');
  end if;

  insert into public.moderation_log (
    action, reason, auto, actor, actor_id, content_type, content_id
  )
  values ('content_hidden_by_admin', coalesce(_reason, 'Hidden by admin'), false,
          coalesce(v_actor, 'admin'), v_me, _content_type, _content_id);

  return jsonb_build_object('ok', true, 'hidden', true);
end
$$;

revoke all on function public.admin_hide_content(text, uuid, text) from public, anon;
grant execute on function public.admin_hide_content(text, uuid, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 11. Admin "Delete Post" becomes "Hide" (soft-delete)
-- ---------------------------------------------------------------------------

create or replace function public.admin_delete_reported_post(_report_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_actor text;
  v_row public.reports%rowtype;
  v_hidden_count integer := 0;
  v_rows integer := 0;
begin
  if not public.has_role(v_me, 'admin') then
    return jsonb_build_object('ok', false, 'error', 'Admins only');
  end if;

  select * into v_row from public.reports where id = _report_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Report not found');
  end if;

  select public.norm_handle(p.handle) into v_actor
    from public.profiles p where p.id = v_me limit 1;

  if v_row.target_type = 'comment' and v_row.comment_id is not null then
    update public.comments
       set hidden = true, hidden_at = now(),
           hidden_reason = 'Hidden by admin: ' || coalesce(v_row.reason, 'Reported content'),
           banned_by = 'Admin'
     where id = v_row.comment_id;
    get diagnostics v_rows = row_count;
    v_hidden_count := v_hidden_count + v_rows;
  elsif v_row.video_id is not null then
    update public.videos
       set hidden = true, hidden_at = now(),
           hidden_reason = 'Hidden by admin: ' || coalesce(v_row.reason, 'Reported content'),
           banned_by = 'Admin'
     where id = v_row.video_id;
    get diagnostics v_rows = row_count;
    v_hidden_count := v_hidden_count + v_rows;
  else
    return jsonb_build_object('ok', false, 'error', 'No post attached to this report');
  end if;

  update public.reports
     set status = 'actioned',
         action_taken = 'post_hidden'
   where id = _report_id
      or (status = 'pending' and (
        (v_row.comment_id is not null and comment_id = v_row.comment_id)
        or (v_row.target_type <> 'comment' and v_row.video_id is not null and video_id = v_row.video_id)
      ));

  insert into public.moderation_log (
    user_id, username, action, reason, auto, actor, actor_id,
    content_type, content_id, content_excerpt
  )
  values (
    v_row.reported_user_id,
    v_row.reported_username,
    'admin_hide_post',
    coalesce(v_row.reason, 'Reported content hidden by admin'),
    false,
    coalesce(v_actor, 'admin'),
    v_me,
    coalesce(v_row.target_type, 'video'),
    coalesce(v_row.comment_id, v_row.video_id),
    left(coalesce(v_row.target_text, v_row.details, ''), 280)
  );

  return jsonb_build_object('ok', true, 'hidden', v_hidden_count > 0, 'deleted', false);
end
$$;

revoke all on function public.admin_delete_reported_post(uuid) from public, anon;
grant execute on function public.admin_delete_reported_post(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 12. restore_all_taken_down_content(): archive only, never wipe Auto Ban
-- ---------------------------------------------------------------------------

create or replace function public.restore_all_taken_down_content()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  rec record;
  restored_rows integer := 0;
  archived_back integer := 0;
begin
  -- Only legacy hard-deleted rows are restored from the archive. Soft-deleted
  -- (Auto Ban) content and strikes are deliberately left alone so an admin's
  -- decision is never silently undone on app load.
  if to_regclass('public.deleted_content') is not null then
    for rec in
      select *
      from public.deleted_content
      where table_name in (
        'videos', 'full_videos', 'comments', 'full_video_comments',
        'group_posts', 'group_post_comments', 'messages', 'direct_messages'
      )
      order by deleted_at asc
    loop
      begin
        if to_regclass('public.' || rec.table_name) is null then
          continue;
        end if;
        execute format(
          'insert into public.%I select * from jsonb_populate_record(null::public.%I, $1) on conflict (id) do nothing',
          rec.table_name, rec.table_name
        ) using rec.row_data;
        get diagnostics restored_rows = row_count;
        archived_back := archived_back + restored_rows;
        delete from public.deleted_content where id = rec.id;
      exception when others then
        null;
      end;
    end loop;
  end if;

  return jsonb_build_object(
    'ok', true,
    'archived_rows_restored', archived_back,
    'soft_deletes_untouched', true
  );
end
$$;

revoke all on function public.restore_all_taken_down_content() from public;
grant execute on function public.restore_all_taken_down_content() to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 13. Visibility: hidden rows are never readable (RESTRICTIVE)
-- ---------------------------------------------------------------------------

do $$
begin
  if to_regclass('public.videos') is not null then
    drop policy if exists "hide moderated videos" on public.videos;
    create policy "hide moderated videos" on public.videos
      as restrictive for select to anon, authenticated
      using (not hidden);
  end if;

  if to_regclass('public.comments') is not null then
    drop policy if exists "hide moderated comments" on public.comments;
    create policy "hide moderated comments" on public.comments
      as restrictive for select to anon, authenticated
      using (not hidden);
  end if;

  if to_regclass('public.direct_messages') is not null then
    drop policy if exists "hide moderated dms" on public.direct_messages;
    create policy "hide moderated dms" on public.direct_messages
      as restrictive for select to authenticated
      using (not hidden);
  end if;

  if to_regclass('public.profiles') is not null then
    -- Owner still sees their own profile; everyone else does not.
    drop policy if exists "hide moderated profiles" on public.profiles;
    create policy "hide moderated profiles" on public.profiles
      as restrictive for select to anon, authenticated
      using (not hidden or auth.uid() = id);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 14. Keep the owner unbannable even if a ban row sneaks in
-- ---------------------------------------------------------------------------

do $$
declare
  owner_handle text := 'drewmclawhorn3';
begin
  if to_regclass('public.banned_users') is not null then
    delete from public.banned_users
     where lower(btrim(replace(username, '@', ''))) = owner_handle;
  end if;

  if to_regclass('public.user_strikes') is not null then
    delete from public.user_strikes us
     using public.profiles p
     where p.id = us.user_id
       and lower(btrim(replace(p.handle, '@', ''))) = owner_handle;
  end if;

  if to_regclass('public.profiles') is not null then
    update public.profiles
       set is_banned = false, is_muted = false, warning_count = 0,
           ban_reason = null, mute_until = null
     where lower(btrim(replace(handle, '@', ''))) = owner_handle;
  end if;
end $$;

notify pgrst, 'reload schema';

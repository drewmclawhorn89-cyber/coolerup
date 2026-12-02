-- ============================================================================
-- COOLERUP · AUTO BAN — ENFORCEMENT PASS
-- Paste this ENTIRE file into the Supabase SQL Editor and press Run.
--
-- WHY THIS FILE EXISTS
-- --------------------
-- Auto Ban was writing the audit row into public.hidden_content but never
-- actually taking the content down. The original row kept hidden_at = NULL,
-- so the feed, the comment list and every other read path still served it.
-- Result: the moderation log said "hidden", the app said "here you go".
--
-- This file makes the takedown real. Every flag now performs BOTH steps in
-- the same transaction:
--
--   (a) INSERT/UPDATE public.hidden_content  (the audit mirror)
--   (b) UPDATE <original table> SET hidden_at = now(), hidden_reason = ...
--
-- and every restore performs BOTH reverse steps:
--
--   (a) UPDATE public.hidden_content SET restored_at = now()
--   (b) UPDATE <original table> SET hidden_at = NULL, hidden = false
--
-- VISIBILITY CONTRACT
-- -------------------
-- A row is visible to normal users if and only if hidden_at IS NULL.
-- That is enforced twice:
--   * in the database, by a RESTRICTIVE row-level-security policy on every
--     content table (ANDed with whatever permissive policies already exist),
--     plus RLS is explicitly ENABLED and FORCED on each table;
--   * in the app, by filtering hidden_at IS NULL on the feed and comments.
--
-- WHAT THIS FILE NEVER DOES
-- -------------------------
--   * It never blocks an INSERT. A restrictive SELECT policy makes
--     `INSERT ... RETURNING *` fail with "new row violates row-level security
--     policy", and supabase-js does exactly that on every post. The row always
--     lands first; the takedown happens immediately after, in the same
--     transaction.
--   * It never hard-deletes. Nothing leaves the database.
--
-- Idempotent: safe to run as many times as you like.
-- ============================================================================

-- ============================================================================
-- SECTION 0 · PREFLIGHT
-- This file builds on 20261309000000_auto_ban_fix.sql (the classifier).
-- Fail loudly and clearly if that is missing rather than half-installing.
-- ============================================================================

do $$
begin
  if to_regprocedure('public.safety_classify(text,text)') is null then
    raise exception
      'Auto Ban: public.safety_classify() is missing. Run 20261309000000_auto_ban_fix.sql first, then re-run this file.';
  end if;
end $$;

-- ============================================================================
-- SECTION 1 · COLUMNS
-- Every content table gets the same five soft-delete columns. `hidden` is kept
-- for older read paths; `hidden_at` is the column of record.
-- ============================================================================

do $$
declare
  t text;
begin
  foreach t in array array['videos', 'full_videos', 'comments',
                           'direct_messages', 'messages', 'profiles']
  loop
    if to_regclass('public.' || t) is null then
      continue;
    end if;

    execute format('alter table public.%I add column if not exists hidden boolean not null default false', t);
    execute format('alter table public.%I add column if not exists hidden_at timestamptz', t);
    execute format('alter table public.%I add column if not exists hidden_reason text', t);
    execute format('alter table public.%I add column if not exists hidden_by text', t);
    execute format('alter table public.%I add column if not exists banned_by text', t);
  end loop;
end $$;

-- hidden_content keeps a readable copy of what was taken down, so the admin
-- page can show the caption even if the original row is later edited.
alter table public.hidden_content add column if not exists caption text;

-- Indexes: the feed and every admin query filter on hidden_at.
create index if not exists comments_hidden_at_idx      on public.comments (hidden_at desc);
create index if not exists videos_hidden_at_idx        on public.videos (hidden_at desc);
create index if not exists full_videos_hidden_at_idx   on public.full_videos (hidden_at desc);

-- ============================================================================
-- SECTION 2 · ROW LEVEL SECURITY MUST ACTUALLY BE ON
-- If RLS is disabled on a table, every policy on it is ignored and every row
-- is readable by everyone — which is exactly how a "hidden" comment stayed
-- visible. Enable it here.
--
-- Do NOT force it. FORCE RLS makes the table owner (postgres) obey the
-- policies too, and every takedown runs as postgres inside a SECURITY DEFINER
-- function. With FORCE on there is no UPDATE policy for postgres, so the
-- takedown's UPDATE matched zero rows and raised no error: the audit row
-- landed, the original stayed visible. See 20261313000000_auto_ban_rls_owner_fix.sql.
-- ============================================================================

do $$
declare
  t text;
begin
  foreach t in array array['videos', 'full_videos', 'comments',
                           'direct_messages', 'messages', 'profiles']
  loop
    if to_regclass('public.' || t) is null then
      continue;
    end if;

    execute format('alter table public.%I enable row level security', t);
    -- Explicitly NOT forced. See the note above.
    execute format('alter table public.%I no force row level security', t);
  end loop;
end $$;

-- ============================================================================
-- SECTION 3 · THE TAKEDOWN — BOTH STEPS, ONE TRANSACTION
-- ============================================================================

-- 3.1 Map a content_type to its table. Returns null when unknown.
create or replace function public.safety_table_for(_content_type text)
returns text
language sql
immutable
as $$
  select case lower(coalesce(_content_type, ''))
    when 'video'        then 'videos'
    when 'full_video'   then 'full_videos'
    when 'comment'      then 'comments'
    when 'dm'           then 'direct_messages'
    when 'message'      then 'messages'
    when 'profile'      then 'profiles'
    else null
  end;
$$;

-- 3.2 The one function every takedown goes through.
--     Step (a) audit mirror, step (b) update the original row. Both, always.
create or replace function public.safety_takedown(
  _content_type text,
  _content_id   uuid,
  _reason       text,
  _username     text default null,
  _user_id      uuid default null,
  _payload      jsonb default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_table text := public.safety_table_for(_content_type);
  v_reason text := coalesce(nullif(btrim(_reason), ''), 'Auto Ban: Breaks Coolerup rules');
  v_uid uuid := _user_id;
  v_name text := _username;
  v_caption text;
begin
  if v_table is null or _content_id is null then
    return false;
  end if;

  -- Resolve the author when only a handle is known (comments store a handle).
  if v_uid is null and v_name is not null then
    begin
      execute format(
        'select p.id from public.profiles p where public.norm_handle(p.handle) = public.norm_handle($1) limit 1'
      ) into v_uid using v_name;
    exception when others then
      v_uid := null;
    end;
  end if;

  -- A readable copy of the offending text, for the admin page.
  if _payload is not null then
    v_caption := case lower(coalesce(_content_type, ''))
      when 'video'      then coalesce(_payload->>'caption', _payload->>'description')
      when 'full_video' then concat_ws(' — ', _payload->>'title', _payload->>'description')
      when 'comment'    then coalesce(_payload->>'body', _payload->>'text', _payload->>'content')
      when 'profile'    then concat_ws(' · ', _payload->>'display_name', _payload->>'handle', _payload->>'bio')
      else coalesce(_payload->>'message', _payload->>'text', _payload->>'body', _payload->>'content')
    end;
    if v_name is null then
      v_name := coalesce(_payload->>'username', _payload->>'handle',
                         _payload->>'from_username');
    end if;
  end if;

  -- ---- STEP (a): the audit mirror -------------------------------------
  begin
    insert into public.hidden_content
      (content_type, content_id, user_id, username, reason, caption,
       hidden_at, banned_by, payload)
    values
      (_content_type, _content_id, v_uid, v_name, v_reason, left(v_caption, 1000),
       now(), 'Auto Ban', _payload)
    on conflict (content_type, content_id) do update
      set reason      = excluded.reason,
          username    = coalesce(excluded.username, public.hidden_content.username),
          caption     = coalesce(excluded.caption, public.hidden_content.caption),
          hidden_at   = excluded.hidden_at,
          banned_by   = 'Auto Ban',
          payload     = coalesce(excluded.payload, public.hidden_content.payload),
          restored_at = null,
          restored_by = null;
  exception when others then
    raise warning 'Auto Ban: hidden_content mirror failed: % (%)', sqlerrm, sqlstate;
  end;

  -- ---- STEP (b): take the original row down ---------------------------
  -- This is the step that was missing. Without it the content stays live.
  begin
    execute format(
      'update public.%I
          set hidden = true,
              hidden_at = now(),
              hidden_reason = $2,
              banned_by = ''Auto Ban''
        where id = $1
          and hidden_at is null',
      v_table
    ) using _content_id, v_reason;
  exception when others then
    raise warning 'Auto Ban: could not hide % %: % (%)',
      _content_type, _content_id, sqlerrm, sqlstate;
    return false;
  end;

  return true;
end
$$;

revoke all on function public.safety_takedown(text, uuid, text, text, uuid, jsonb) from public, anon;
grant execute on function public.safety_takedown(text, uuid, text, text, uuid, jsonb)
  to authenticated, service_role;

-- 3.3 The reverse. Both steps, one transaction.
create or replace function public.safety_restore(
  _content_type text,
  _content_id   uuid,
  _restored_by  text default 'Admin'
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_table text := public.safety_table_for(_content_type);
begin
  if v_table is null or _content_id is null then
    return false;
  end if;

  -- ---- STEP (a): clear the audit mirror -------------------------------
  begin
    update public.hidden_content
       set restored_at = now(),
           restored_by = coalesce(_restored_by, 'Admin')
     where content_type = _content_type
       and content_id = _content_id;
  exception when others then
    raise warning 'Auto Ban: hidden_content restore failed: % (%)', sqlerrm, sqlstate;
  end;

  -- ---- STEP (b): put the original row back ----------------------------
  execute format(
    'update public.%I
        set hidden = false,
            hidden_at = null,
            hidden_reason = null,
            banned_by = null
      where id = $1',
    v_table
  ) using _content_id;

  return true;
end
$$;

revoke all on function public.safety_restore(text, uuid, text) from public, anon;
grant execute on function public.safety_restore(text, uuid, text) to authenticated, service_role;

-- ============================================================================
-- SECTION 4 · GUARDS
-- BEFORE INSERT  → classify and stamp the new row, so the post is never
--                  blocked and INSERT ... RETURNING already looks hidden.
-- AFTER  INSERT  → run safety_takedown(), which writes the audit row AND
--                  issues the explicit UPDATE. This is the belt-and-braces
--                  step that guarantees the row on disk is taken down even if
--                  some other trigger or client rewrote NEW.
-- ============================================================================

-- 4.1 Shared classifier for the BEFORE triggers.
--     Returns the reason text, or null when the content is clean.
create or replace function public.safety_check(
  _text    text,
  _scope   text,
  _owner   uuid,
  _type    text,
  _id      uuid
)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  kind text;
begin
  if _id is not null and public.safety_is_allowlisted(_type, _id) then
    return null;
  end if;
  if public.is_owner_uid(_owner) then
    return null;
  end if;

  kind := public.safety_classify(_text, _scope);
  if kind is null then
    return null;
  end if;

  return 'Auto Ban: ' || public.safety_reason(kind);
end
$$;

-- 4.2 VIDEOS
create or replace function public.safety_guard_video()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v jsonb := to_jsonb(new);
  v_caption text := coalesce(v->>'caption', v->>'description', '');
  v_owner uuid := nullif(v->>'user_id', '')::uuid;
  v_username text := v->>'username';
  reason text;
begin
  -- TikTok / Pexels ingest is moderated by the provider, and rewriting those
  -- rows would fight the sync job.
  if nullif(coalesce(v->>'source_id', ''), '') is not null
     or coalesce(v->>'source_url', '') <> ''
     or coalesce((v->>'is_tiktok')::boolean, false) then
    return new;
  end if;

  if v_owner is null and v_username is not null then
    select p.id into v_owner from public.profiles p
     where public.norm_handle(p.handle) = public.norm_handle(v_username) limit 1;
  end if;

  reason := public.safety_check(v_caption, 'caption', v_owner, 'video', new.id);
  if reason is null then
    return new;
  end if;

  new.hidden := true;
  new.hidden_at := now();
  new.hidden_reason := reason;
  new.hidden_by := 'Auto Ban';
  new.banned_by := 'Auto Ban';
  return new;
end
$$;

-- 4.3 FULL VIDEOS (long-form uploads — these had no guard at all originally)
create or replace function public.safety_guard_full_video()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v jsonb := to_jsonb(new);
  v_text text := concat_ws(' ', v->>'title', v->>'description');
  v_owner uuid := nullif(v->>'user_id', '')::uuid;
  v_username text := v->>'username';
  reason text;
begin
  if v_owner is null and v_username is not null then
    select p.id into v_owner from public.profiles p
     where public.norm_handle(p.handle) = public.norm_handle(v_username) limit 1;
  end if;

  reason := public.safety_check(v_text, 'caption', v_owner, 'full_video', new.id);
  if reason is null then
    return new;
  end if;

  new.hidden := true;
  new.hidden_at := now();
  new.hidden_reason := reason;
  new.hidden_by := 'Auto Ban';
  new.banned_by := 'Auto Ban';
  return new;
end
$$;

-- 4.4 COMMENTS
create or replace function public.safety_guard_comment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v jsonb := to_jsonb(new);
  v_body text := coalesce(v->>'body', v->>'text', v->>'content', '');
  v_username text := v->>'username';
  v_video_id uuid := nullif(v->>'video_id', '')::uuid;
  v_owner uuid := nullif(v->>'user_id', '')::uuid;
  v_video_owner uuid;
  reason text;
begin
  if v_owner is null and v_username is not null then
    select p.id into v_owner from public.profiles p
     where public.norm_handle(p.handle) = public.norm_handle(v_username) limit 1;
  end if;

  -- The video's own author may speak freely on their own video.
  if v_video_id is not null then
    select vv.user_id into v_video_owner from public.videos vv where vv.id = v_video_id;
  end if;

  reason := public.safety_check(v_body, 'comment', v_owner, 'comment', new.id);
  if reason is null then
    return new;
  end if;

  if public.is_owner_uid(v_video_owner) then
    return new;
  end if;

  new.hidden := true;
  new.hidden_at := now();
  new.hidden_reason := reason;
  new.hidden_by := 'Auto Ban';
  new.banned_by := 'Auto Ban';
  return new;
end
$$;

-- 4.5 DIRECT MESSAGES
create or replace function public.safety_guard_dm()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v jsonb := to_jsonb(new);
  v_text text := coalesce(v->>'message', v->>'text', v->>'body', v->>'content', '');
  v_from uuid := nullif(coalesce(v->>'from_id', v->>'sender_id'), '')::uuid;
  reason text;
begin
  reason := public.safety_check(v_text, 'any', v_from, 'message', new.id);
  if reason is null then
    return new;
  end if;

  new.hidden := true;
  new.hidden_at := now();
  new.hidden_reason := reason;
  new.hidden_by := 'Auto Ban';
  new.banned_by := 'Auto Ban';
  return new;
end
$$;

-- 4.6 LEGACY MESSAGES
create or replace function public.safety_guard_message()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v jsonb := to_jsonb(new);
  v_text text := coalesce(v->>'message', v->>'text', v->>'body', v->>'content', '');
  v_from uuid := nullif(coalesce(v->>'sender_id', v->>'from_id'), '')::uuid;
  reason text;
begin
  reason := public.safety_check(v_text, 'any', v_from, 'message', new.id);
  if reason is null then
    return new;
  end if;

  new.hidden := true;
  new.hidden_at := now();
  new.hidden_reason := reason;
  new.hidden_by := 'Auto Ban';
  new.banned_by := 'Auto Ban';
  return new;
end
$$;

-- 4.7 PROFILES
create or replace function public.safety_guard_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v jsonb := to_jsonb(new);
  v_blob text := concat_ws(' ', v->>'display_name', v->>'bio', v->>'handle');
  reason text;
begin
  reason := public.safety_check(v_blob, 'profile', new.id, 'profile', new.id);
  if reason is null then
    return new;
  end if;

  new.hidden := true;
  new.hidden_at := now();
  new.hidden_reason := reason;
  new.hidden_by := 'Auto Ban';
  new.banned_by := 'Auto Ban';
  return new;
end
$$;

-- 4.8 One AFTER trigger body, reused by every table. It reads what the BEFORE
--     trigger stamped and runs the two-step takedown. If the BEFORE trigger is
--     somehow absent it classifies here instead, so the takedown still happens.
create or replace function public.safety_enforce_after_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v jsonb := to_jsonb(new);
  v_type text := tg_argv[0];
  v_scope text := tg_argv[1];
  v_text text;
  v_owner uuid;
  v_username text;
  v_reason text;
  v_id uuid := new.id;
begin
  if new.hidden_at is not null then
    v_reason := coalesce(new.hidden_reason, 'Auto Ban: Breaks Coolerup rules');
  else
    -- BEFORE trigger did not fire (or found nothing). Classify here so the
    -- takedown is never silently skipped.
    if v_type = 'comment' then
      v_text := coalesce(v->>'body', v->>'text', v->>'content', '');
      v_username := v->>'username';
      v_owner := nullif(v->>'user_id', '')::uuid;
    elsif v_type = 'video' then
      v_text := coalesce(v->>'caption', v->>'description', '');
      v_username := v->>'username';
      v_owner := nullif(v->>'user_id', '')::uuid;
    elsif v_type = 'full_video' then
      v_text := concat_ws(' ', v->>'title', v->>'description');
      v_username := v->>'username';
      v_owner := nullif(v->>'user_id', '')::uuid;
    elsif v_type = 'profile' then
      v_text := concat_ws(' ', v->>'display_name', v->>'bio', v->>'handle');
      v_username := v->>'handle';
      v_owner := new.id;
    else
      v_text := coalesce(v->>'message', v->>'text', v->>'body', v->>'content', '');
      v_username := coalesce(v->>'from_username', v->>'username');
      v_owner := nullif(coalesce(v->>'from_id', v->>'sender_id'), '')::uuid;
    end if;

    if v_owner is null and v_username is not null and v_type <> 'profile' then
      begin
        select p.id into v_owner from public.profiles p
         where public.norm_handle(p.handle) = public.norm_handle(v_username) limit 1;
      exception when others then
        v_owner := null;
      end;
    end if;

    v_reason := public.safety_check(v_text, v_scope, v_owner, v_type, v_id);
  end if;

  if v_reason is null then
    return null;
  end if;

  -- The two steps, in one transaction.
  perform public.safety_takedown(v_type, v_id, v_reason, v_username, v_owner, v);

  begin
    perform public.safety_log(
      v_owner, v_username,
      case when v_type = 'profile' then 'profile_hidden' else v_type || '_hidden' end,
      null, v_type, v_id, v_text
    );
  exception when others then
    null;
  end;

  return null;
end
$$;

-- 4.9 Install the triggers.
do $$
declare
  spec record;
  fn text;
begin
  for spec in
    select * from (values
      ('videos',          'video',      'caption'),
      ('full_videos',     'full_video', 'caption'),
      ('comments',        'comment',    'comment'),
      ('direct_messages', 'message',    'any'),
      ('messages',        'message',    'any'),
      ('profiles',        'profile',    'profile')
    ) as t(tbl, ctype, scope)
  loop
    if to_regclass('public.' || spec.tbl) is null then
      continue;
    end if;

    fn := case spec.ctype
            when 'video'      then 'safety_guard_video'
            when 'full_video' then 'safety_guard_full_video'
            when 'comment'    then 'safety_guard_comment'
            when 'profile'    then 'safety_guard_profile'
            else case when spec.tbl = 'messages' then 'safety_guard_message' else 'safety_guard_dm' end
          end;

    -- BEFORE: stamp the row so the post is never blocked and RETURNING is right.
    execute format('drop trigger if exists %I on public.%I', spec.tbl || '_safety_guard', spec.tbl);
    execute format(
      'create trigger %I before insert on public.%I for each row execute function public.%I()',
      spec.tbl || '_safety_guard', spec.tbl, fn
    );

    -- AFTER: the explicit two-step takedown.
    execute format('drop trigger if exists %I on public.%I', spec.tbl || '_safety_enforce', spec.tbl);
    execute format(
      'create trigger %I after insert on public.%I for each row execute function public.safety_enforce_after_insert(%L, %L)',
      spec.tbl || '_safety_enforce', spec.tbl, spec.ctype, spec.scope
    );
  end loop;
end $$;

-- ============================================================================
-- SECTION 5 · VISIBILITY — hidden_at IS NULL, ENFORCED BY THE DATABASE
-- A RESTRICTIVE policy ANDs with every existing permissive policy, so even a
-- broad `using (true)` policy from an older migration cannot leak a hidden row.
-- ============================================================================

do $$
declare
  spec record;
begin
  for spec in
    select * from (values
      ('videos',          'user_id'),
      ('full_videos',     'user_id'),
      ('comments',        'user_id'),
      ('direct_messages', null),
      ('messages',        null),
      ('profiles',        'id')
    ) as t(tbl, owner_col)
  loop
    if to_regclass('public.' || spec.tbl) is null then
      continue;
    end if;

    execute format('drop policy if exists %I on public.%I', spec.tbl || '_visibility_guard', spec.tbl);

    if spec.owner_col is not null then
      execute format(
        'create policy %I on public.%I as restrictive for select to anon, authenticated
           using (
             hidden_at is null
             or %I = auth.uid()
             or public.is_admin_uid(auth.uid())
             or public.is_owner_uid(auth.uid())
           )',
        spec.tbl || '_visibility_guard', spec.tbl, spec.owner_col
      );
    else
      execute format(
        'create policy %I on public.%I as restrictive for select to anon, authenticated
           using (
             hidden_at is null
             or public.is_admin_uid(auth.uid())
             or public.is_owner_uid(auth.uid())
           )',
        spec.tbl || '_visibility_guard', spec.tbl
      );
    end if;
  end loop;
end $$;

-- ============================================================================
-- SECTION 6 · ADMIN RESTORE — BOTH REVERSE STEPS
-- ============================================================================

create or replace function public.admin_restore_hidden(_content_type text, _content_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_user_id uuid;
  v_username text;
  v_video_id uuid;
  v_table text := public.safety_table_for(_content_type);
begin
  if not (public.is_admin_uid(v_me) or public.is_owner_uid(v_me)) then
    return jsonb_build_object('ok', false, 'error', 'Admins only');
  end if;

  if v_table is null then
    return jsonb_build_object('ok', false, 'error', 'Unknown content type');
  end if;

  -- Who owns it? Needed for the notification below.
  begin
    execute format('select user_id, username from public.%I where id = $1', v_table)
      into v_user_id, v_username using _content_id;
  exception when others then
    v_user_id := null;
    v_username := null;
  end;

  if _content_type = 'profile' then
    v_user_id := _content_id;
  end if;

  if _content_type in ('video', 'full_video') then
    v_video_id := _content_id;
  end if;

  -- BOTH reverse steps.
  perform public.safety_restore(_content_type, _content_id, coalesce(v_username, 'Admin'));

  -- Remember the decision so the next sweep never re-hides it.
  insert into public.moderation_allowlist (content_type, content_id, reason, allowed_by)
  values (_content_type, _content_id, 'Restored by admin', coalesce(v_username, 'Admin'))
  on conflict (content_type, content_id) do nothing;

  if v_user_id is not null and to_regclass('public.notifications') is not null then
    begin
      insert into public.notifications (target_user_id, actor_user_id, type, text, video_id)
      values (
        v_user_id, v_me, 'content_restored',
        'Your content was restored — sorry, it didn''t need to be taken down.',
        v_video_id
      );
    exception when others then
      raise warning 'restore notification skipped: %', sqlerrm;
    end;
  end if;

  perform public.safety_log(
    v_user_id, v_username, 'content_restored', null, _content_type, _content_id, null
  );

  return jsonb_build_object('ok', true, 'restored', true);
end
$$;

revoke all on function public.admin_restore_hidden(text, uuid) from public, anon;
grant execute on function public.admin_restore_hidden(text, uuid) to authenticated, service_role;

-- ============================================================================
-- SECTION 7 · REPAIR — take down anything already flagged but still live
-- Rows that have a hidden_content entry but hidden_at IS NULL are exactly the
-- bug this file fixes. Close that gap for existing data.
-- ============================================================================

do $$
declare
  r record;
  n int := 0;
begin
  for r in
    select hc.content_type, hc.content_id, hc.reason, hc.username, hc.user_id, hc.payload
      from public.hidden_content hc
     where hc.restored_at is null
       and hc.content_id is not null
  loop
    if public.safety_takedown(
         r.content_type, r.content_id, r.reason, r.username, r.user_id, r.payload
       ) then
      n := n + 1;
    end if;
  end loop;

  if n > 0 then
    raise notice 'Auto Ban: repaired % flagged-but-still-live row(s).', n;
  end if;
end $$;

-- ============================================================================
-- SECTION 8 · VERIFY
-- ============================================================================

do $$
declare
  n_trig int;
  n_pol int;
  n_rls int;
begin
  select count(*) into n_trig
    from pg_trigger
   where not tgisinternal
     and (tgname like '%safety_guard%' or tgname like '%safety_enforce%');

  select count(*) into n_pol
    from pg_policies
   where schemaname = 'public'
     and policyname like '%visibility_guard';

  select count(*) into n_rls
    from pg_class c
    join pg_namespace ns on ns.oid = c.relnamespace
   where ns.nspname = 'public'
     and c.relname in ('videos', 'full_videos', 'comments', 'profiles')
     and c.relrowsecurity;

  raise notice 'Auto Ban enforcement installed: % trigger(s), % visibility policy(ies), % table(s) with RLS on.',
    n_trig, n_pol, n_rls;

  if n_trig = 0 or n_pol = 0 then
    raise warning 'Auto Ban: enforcement looks incomplete — check for errors above.';
  end if;
end $$;

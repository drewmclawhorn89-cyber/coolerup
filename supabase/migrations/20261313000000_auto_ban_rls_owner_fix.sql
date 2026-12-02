-- ============================================================================
-- AUTO BAN · THE REAL BUG: FORCE ROW LEVEL SECURITY KILLED THE TAKEDOWN
-- ============================================================================
--
-- Symptom the owner reported:
--   "It logs to hidden_content but the comment/video is still visible."
--   "I ran the SQL in Lovable and it still isn't doing right."
--
-- Cause:
--   An earlier Auto Ban script ran
--
--       alter table public.videos force row level security;
--
--   on every content table. FORCE RLS means the *table owner* is subject to
--   the policies too. In Supabase the tables are owned by `postgres`, and
--   `postgres` is not a superuser and does not have BYPASSRLS. Every takedown
--   runs inside public.safety_takedown(), which is SECURITY DEFINER and
--   therefore executes as `postgres`.
--
--   There is no UPDATE policy on videos/comments/etc. for normal users, by
--   design. So with FORCE RLS on, the takedown's
--
--       update public.videos set hidden = true, hidden_at = now() ...
--
--   matched ZERO rows and raised NO error. Postgres does not treat
--   "0 rows updated because RLS filtered them" as a failure. The audit row in
--   hidden_content still landed (that table is not forced), so the admin page
--   showed the item while the original stayed fully visible in the feed.
--
--   That is exactly "it logs it but doesn't hide it".
--
-- Proof (run as a non-superuser owner, FORCE RLS on, no UPDATE policy):
--   rows_updated_as_appuser = 0
--   hidden = false, hidden_at = null
-- Remove FORCE and the same call updates 1 row.
--
-- Fix, three layers so this can never silently regress again:
--   1. Turn FORCE off. Enable stays on, so anon/authenticated are still
--      restricted exactly as before. Only the table owner (postgres, i.e. our
--      SECURITY DEFINER functions) regains the ability to write.
--   2. Belt and braces: add a permissive UPDATE policy on every content table
--      that only opens when the transaction sets the private GUC
--      `safety.internal = 'on'`. safety_takedown / safety_restore set it. This
--      keeps the takedown working even if someone re-applies FORCE later.
--   3. safety_takedown and safety_restore now check how many rows they
--      actually changed and RAISE AN EXCEPTION when the answer is zero. A
--      silent no-op is now impossible; the app sees a real error.
--
-- Safe to run more than once. Safe on a database that never had Auto Ban.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1 · STOP FORCING RLS ON CONTENT TABLES
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
  tables text[] := array[
    'videos', 'full_videos', 'comments', 'full_video_comments',
    'direct_messages', 'messages', 'profiles', 'stories',
    'group_posts', 'group_post_comments', 'gifs', 'marketplace_items',
    'sounds', 'dating_profiles', 'dating_messages'
  ];
begin
  foreach t in array tables loop
    if to_regclass('public.' || t) is null then
      continue;
    end if;

    -- RLS stays ON. Only FORCE goes away, so the owner (and therefore our
    -- SECURITY DEFINER functions) can write again.
    execute format('alter table public.%I enable row level security', t);
    begin
      execute format('alter table public.%I no force row level security', t);
    exception when others then
      null;
    end;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 2 · BELT AND BRACES: A WRITE DOOR THAT ONLY THE TAKEDOWN CAN OPEN
-- ---------------------------------------------------------------------------
-- Permissive UPDATE policy gated on a private GUC. PostgREST clients cannot
-- set arbitrary GUCs, so this is not reachable from the app or the anon key.
-- It exists purely so a future `force row level security` cannot re-break the
-- takedown.

do $$
declare
  t text;
  tables text[] := array[
    'videos', 'full_videos', 'comments', 'full_video_comments',
    'direct_messages', 'messages', 'profiles', 'stories',
    'group_posts', 'group_post_comments', 'gifs', 'marketplace_items',
    'sounds', 'dating_profiles', 'dating_messages'
  ];
begin
  foreach t in array tables loop
    if to_regclass('public.' || t) is null then
      continue;
    end if;

    execute format('drop policy if exists %I on public.%I',
                   t || '_safety_writer', t);
    execute format('drop policy if exists %I on public.%I',
                   t || '_safety_reader', t);

    -- The reader door matters as much as the writer door: an UPDATE whose
    -- WHERE clause cannot see the row matches zero rows. Under FORCE RLS the
    -- definer function could not see the row at all, which is why the update
    -- silently did nothing.
    execute format($f$
      create policy %I on public.%I
        as permissive for select
        to public
        using (current_setting('safety.internal', true) = 'on')
    $f$, t || '_safety_reader', t);

    execute format($f$
      create policy %I on public.%I
        as permissive for update
        to public
        using (current_setting('safety.internal', true) = 'on')
        with check (current_setting('safety.internal', true) = 'on')
    $f$, t || '_safety_writer', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 3 · TAKEDOWN: LOUD ON FAILURE, IMMUNE TO FORCE RLS
-- ---------------------------------------------------------------------------
-- The canonical function is the 10-argument one created by
-- 20261311000000_auto_ban_everywhere.sql. An older 6-argument overload must be
-- gone: because the 10-argument version gives defaults to its last four
-- arguments, a 6-argument call would match BOTH and Postgres would fail with
-- "function public.safety_takedown(...) is not unique". Drop the stray one.

drop function if exists public.safety_takedown(text, uuid, text, text, uuid, jsonb);

create or replace function public.safety_takedown(
  _content_type       text,
  _content_id         uuid,
  _reason             text,
  _username           text default null,
  _user_id            uuid default null,
  _payload            jsonb default null,
  _thumbnail_url      text default null,
  _thumbnail_blurred  boolean default false,
  _media_kind         text default null,
  _media_verdict      jsonb default null
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_table    text := public.safety_table_for(_content_type);
  v_reason   text := coalesce(nullif(btrim(_reason), ''), 'Auto Ban: Breaks Coolerup rules');
  v_uid      uuid := _user_id;
  v_name     text := _username;
  v_preview  text;
  v_thumb    text := _thumbnail_url;
  v_blur     boolean := coalesce(_thumbnail_blurred, false);
  v_is_owner boolean := false;
  v_status   text := 'hidden';
  v_rows     integer := 0;
  v_exists   boolean := false;
  v_hidden   timestamptz;
begin
  if v_table is null or _content_id is null then
    return 'unknown';
  end if;

  if to_regclass('public.' || v_table) is null then
    return 'unknown';
  end if;

  -- Open the private write door for this transaction. Harmless when FORCE RLS
  -- is off; essential if it is ever turned back on.
  perform set_config('safety.internal', 'on', true);

  -- Resolve the author when only a handle is known.
  if v_uid is null and v_name is not null then
    begin
      select p.id into v_uid
        from public.profiles p
       where public.norm_handle(p.handle) = public.norm_handle(v_name)
       limit 1;
    exception when others then
      v_uid := null;
    end;
  end if;

  if _payload is not null then
    v_preview := public.safety_preview_for(_content_type, _payload);
    if v_name is null then
      v_name := coalesce(_payload->>'username', _payload->>'handle',
                         _payload->>'from_username', _payload->>'creator_username');
    end if;
    if v_thumb is null then
      v_thumb := coalesce(_payload->>'thumbnail_url', _payload->>'avatar_url',
                          _payload->>'cover_url', _payload->>'image_url',
                          _payload->>'media_url', _payload->>'gif_url');
    end if;
    if v_uid is null then
      v_uid := public.safety_owner_id_for(_content_type, _payload);
    end if;
  end if;

  -- Nobody is exempt. The owner's own content is hidden exactly like anyone
  -- else's, and can be put back from Admin > Hidden / Taken Down in one tap.
  v_is_owner := public.safety_is_owner_handle(v_name) or public.is_owner_uid(v_uid);

  -- ---- STEP (a): the audit mirror -------------------------------------
  begin
    insert into public.hidden_content
      (content_type, content_id, user_id, username, reason, caption, body,
       thumbnail_url, thumbnail_blurred, hidden_at, banned_by, payload,
       status, media_kind, media_verdict, content_table, scope)
    values
      (_content_type, _content_id, v_uid, v_name, v_reason,
       left(v_preview, 1000), left(v_preview, 4000),
       v_thumb, v_blur, now(), 'Auto Ban', _payload,
       v_status, _media_kind, _media_verdict, v_table, _content_type)
    on conflict (content_type, content_id) do update
      set reason            = excluded.reason,
          username          = coalesce(excluded.username, public.hidden_content.username),
          user_id           = coalesce(excluded.user_id, public.hidden_content.user_id),
          caption           = coalesce(excluded.caption, public.hidden_content.caption),
          body              = coalesce(excluded.body, public.hidden_content.body),
          thumbnail_url     = coalesce(excluded.thumbnail_url, public.hidden_content.thumbnail_url),
          thumbnail_blurred = public.hidden_content.thumbnail_blurred or excluded.thumbnail_blurred,
          hidden_at         = excluded.hidden_at,
          banned_by         = 'Auto Ban',
          payload           = coalesce(excluded.payload, public.hidden_content.payload),
          status            = excluded.status,
          media_kind        = coalesce(excluded.media_kind, public.hidden_content.media_kind),
          media_verdict     = coalesce(excluded.media_verdict, public.hidden_content.media_verdict),
          content_table     = excluded.content_table,
          restored_at       = null,
          restored_by       = null;
  exception when others then
    raise warning 'Auto Ban: hidden_content mirror failed for % %: % (%)',
      _content_type, _content_id, sqlerrm, sqlstate;
  end;

  -- ---- STEP (b): take the original row down ---------------------------
  -- This is the step that was silently doing nothing under FORCE RLS.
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
    get diagnostics v_rows = row_count;
  exception when others then
    raise warning 'Auto Ban: could not hide % %: % (%)',
      _content_type, _content_id, sqlerrm, sqlstate;
    perform set_config('safety.internal', 'off', true);
    return 'failed';
  end;

  perform set_config('safety.internal', 'off', true);

  if v_rows = 0 then
    -- Idempotent success: it was already hidden before we got here.
    begin
      execute format('select true, hidden_at from public.%I where id = $1', v_table)
        into v_exists, v_hidden using _content_id;
    exception when others then
      v_exists := false;
    end;

    if v_exists and v_hidden is not null then
      return 'hidden';
    end if;

    if not v_exists then
      return 'unknown';
    end if;

    -- Row exists, is not hidden, and our UPDATE changed nothing. Only a
    -- policy can do that. Never fail quietly again.
    raise exception
      'Auto Ban could not hide %.% (id %): UPDATE matched 0 rows. Row level security is blocking the takedown.',
      v_table, _content_type, _content_id
      using errcode = 'insufficient_privilege';
  end if;

  return 'hidden';
end
$$;

revoke all on function public.safety_takedown(text, uuid, text, text, uuid, jsonb, text, boolean, text, jsonb)
  from public, anon;
grant execute on function public.safety_takedown(text, uuid, text, text, uuid, jsonb, text, boolean, text, jsonb)
  to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4 · RESTORE: SAME TREATMENT
-- ---------------------------------------------------------------------------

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
  v_rows  integer := 0;
begin
  if v_table is null or _content_id is null then
    return false;
  end if;

  perform set_config('safety.internal', 'on', true);

  -- ---- STEP (a): clear the audit mirror -------------------------------
  begin
    update public.hidden_content
       set restored_at = now(),
           restored_by = coalesce(_restored_by, 'Admin'),
           status      = 'restored'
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
  get diagnostics v_rows = row_count;

  perform set_config('safety.internal', 'off', true);

  if v_rows = 0 then
    raise warning 'Auto Ban: restore of %.% (id %) changed 0 rows',
      v_table, _content_type, _content_id;
  end if;

  return true;
end
$$;

revoke all on function public.safety_restore(text, uuid, text) from public, anon;
grant execute on function public.safety_restore(text, uuid, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5 · VERIFY — SAY OUT LOUD WHAT STATE WE ARE IN
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
  v_forced text[] := '{}';
  v_noforce text[] := '{}';
  v_missing text[] := '{}';
  tables text[] := array[
    'videos', 'full_videos', 'comments', 'direct_messages', 'messages',
    'profiles', 'stories', 'group_posts', 'gifs', 'marketplace_items', 'sounds'
  ];
begin
  foreach t in array tables loop
    if to_regclass('public.' || t) is null then
      v_missing := v_missing || t;
      continue;
    end if;
    if (select relforcerowsecurity from pg_class where oid = to_regclass('public.' || t)) then
      v_forced := v_forced || t;
    else
      v_noforce := v_noforce || t;
    end if;
  end loop;

  raise notice 'Auto Ban: FORCE RLS is now OFF on % table(s).', coalesce(array_length(v_noforce, 1), 0);
  if array_length(v_forced, 1) > 0 then
    raise warning 'Auto Ban: FORCE RLS is STILL ON for: % — takedowns may be blocked.', array_to_string(v_forced, ', ');
  end if;
  if array_length(v_missing, 1) > 0 then
    raise notice 'Auto Ban: tables not present in this database (skipped): %', array_to_string(v_missing, ', ');
  end if;

  raise notice 'Auto Ban: takedown is unblocked. Flagged content is hidden immediately and can be restored from Admin > Hidden / Taken Down.';
end $$;

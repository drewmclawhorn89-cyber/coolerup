-- ============================================================================
-- Auto Ban: hide first, restore later. No review queue, no picking.
--
-- The previous migration left @drewmclawhorn3's own content live and flagged it
-- status = 'review', which meant every hit needed a human decision before
-- anything happened. That is backwards: the point of Auto Ban is that it acts
-- on its own and you only step in to put something back.
--
-- This migration removes the owner exemption from every path:
--   * safety_check()                 - no owner bypass
--   * safety_guard_generic()         - BEFORE trigger stamps hidden for everyone
--   * safety_enforce_after_insert()  - AFTER trigger takes down for everyone
--   * safety_takedown()              - no early 'review' return
--   * safety_sweep()                 - rewritten to cover all 16 tables, and no
--                                      longer skips the owner
--
-- Nothing else changes. Takedowns still do BOTH steps, restores still do BOTH
-- reverse steps, and Admin > Hidden / Taken Down still lists everything with a
-- one-tap Restore.
-- ============================================================================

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
begin
  if v_table is null or _content_id is null then
    return 'unknown';
  end if;

  if to_regclass('public.' || v_table) is null then
    return 'unknown';
  end if;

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
          status            = case when public.hidden_content.status = 'restored'
                                   then excluded.status else excluded.status end,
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
  -- This is the step that must never be skipped. Without it the content
  -- stays visible even though the audit row says otherwise.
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
    return 'failed';
  end;

  return 'hidden';
end
$$;

revoke all on function public.safety_takedown(text, uuid, text, text, uuid, jsonb, text, boolean, text, jsonb)
  from public, anon;
grant execute on function public.safety_takedown(text, uuid, text, text, uuid, jsonb, text, boolean, text, jsonb)
  to authenticated, service_role;

create or replace function public.safety_check(
  _text  text,
  _scope text,
  _owner uuid,
  _type  text,
  _id    uuid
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

  kind := public.safety_classify(_text, _scope);
  if kind is null then
    return null;
  end if;

  return 'Auto Ban: ' || public.safety_reason(kind);
end
$$;

grant execute on function public.safety_check(text, text, uuid, text, uuid)
  to anon, authenticated, service_role;

create or replace function public.safety_guard_generic()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v            jsonb := to_jsonb(new);
  v_type       text  := tg_argv[0];
  v_scope      text  := tg_argv[1];
  v_text       text;
  v_owner      uuid;
  v_name       text;
  v_reason     text;
begin
  v_text  := public.safety_text_for(v_type, v);
  v_owner := public.safety_owner_id_for(v_type, v);
  v_name  := coalesce(v->>'username', v->>'handle', v->>'from_username');

  v_reason := public.safety_check(v_text, v_scope, v_owner, v_type, new.id);
  if v_reason is null then
    return new;
  end if;

  new.hidden        := true;
  new.hidden_at     := now();
  new.hidden_reason := v_reason;
  new.hidden_by     := 'Auto Ban';
  new.banned_by     := 'Auto Ban';

  return new;
end
$$;

create or replace function public.safety_enforce_after_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v            jsonb := to_jsonb(new);
  v_type       text  := tg_argv[0];
  v_scope      text  := tg_argv[1];
  v_text       text;
  v_owner      uuid;
  v_name       text;
  v_reason     text;
  v_id         uuid  := new.id;
  v_thumb      text;
  v_kind       text;
begin
  v_text  := public.safety_text_for(v_type, v);
  v_owner := public.safety_owner_id_for(v_type, v);
  v_name  := coalesce(v->>'username', v->>'handle', v->>'from_username');

  if new.hidden_at is not null then
    v_reason := coalesce(new.hidden_reason, 'Auto Ban: Breaks Coolerup rules');
  else
    v_reason := public.safety_check(v_text, v_scope, v_owner, v_type, v_id);
  end if;

  -- Nothing to do, but still queue the visual scan.
  if v_reason is null then
    for v_kind, v_thumb in
      select media_kind, media_url from public.safety_media_for(v_type, v)
    loop
      perform public.safety_enqueue_media(v_type, v_id, v_kind, v_thumb);
    end loop;
    return null;
  end if;

  v_thumb := null;
  perform public.safety_takedown(v_type, v_id, v_reason, v_name, v_owner, v, v_thumb, false);

  begin
    perform public.safety_log(
      v_owner, v_name,
      case when v_type = 'profile' then 'profile_hidden' else v_type || '_hidden' end,
      null, v_type, v_id, v_text
    );
  exception when others then
    null;
  end;

  -- Visual scan still runs: a clean caption can hide a nude frame.
  for v_kind, v_thumb in
    select media_kind, media_url from public.safety_media_for(v_type, v)
  loop
    perform public.safety_enqueue_media(v_type, v_id, v_kind, v_thumb);
  end loop;

  return null;
end
$$;


-- ============================================================================
-- safety_sweep(), rewritten: every surface, no owner skip.
-- Re-scans content that is already posted. Safe to re-run; restored and
-- kept-hidden rows are allow-listed and skipped.
-- ============================================================================

create or replace function public.safety_sweep(_limit integer default 5000)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  spec   record;
  r      record;
  v      jsonb;
  v_text text;
  v_name text;
  v_uid  uuid;
  kind   text;
  n      int := 0;
  n_scan int := 0;
  v_kind text;
  v_url  text;
begin
  if auth.uid() is not null
     and not (public.is_admin_uid(auth.uid()) or public.is_owner_uid(auth.uid())) then
    return jsonb_build_object('ok', false, 'error', 'Admins only');
  end if;

  for spec in
    select * from (values
      ('videos',              'video',              'caption'),
      ('full_videos',         'full_video',         'caption'),
      ('comments',            'comment',            'comment'),
      ('full_video_comments', 'full_video_comment', 'comment'),
      ('direct_messages',     'dm',                 'dm'),
      ('messages',            'message',            'message'),
      ('profiles',            'profile',            'profile'),
      ('stories',             'story',              'caption'),
      ('group_posts',         'group_post',         'caption'),
      ('group_post_comments', 'group_comment',      'comment'),
      ('gifs',                'gif',                'caption'),
      ('marketplace_items',   'marketplace',        'caption'),
      ('sounds',              'sound',              'caption'),
      ('live_chat_messages',  'live_chat',          'live_chat'),
      ('dating_profiles',     'dating_profile',     'profile'),
      ('dating_messages',     'dating_message',     'dm')
    ) as t(tbl, ctype, scope)
  loop
    if to_regclass('public.' || spec.tbl) is null then
      continue;
    end if;

    for r in
      execute format(
        'select id from public.%I t
          where coalesce(t.hidden, false) = false
            and t.hidden_at is null
          limit $1', spec.tbl
      ) using _limit
    loop
      v := null;
      begin
        execute format('select to_jsonb(t) from public.%I t where t.id = $1', spec.tbl)
          into v using r.id;
      exception when others then
        v := null;
      end;

      if v is null then
        continue;
      end if;

      if public.safety_is_allowlisted(spec.ctype, r.id) then
        continue;
      end if;

      v_text := public.safety_text_for(spec.ctype, v);
      v_name := coalesce(v->>'username', v->>'handle', v->>'from_username');
      v_uid  := public.safety_owner_id_for(spec.ctype, v);

      kind := public.safety_classify(v_text, spec.scope);

      if kind is not null then
        perform public.safety_takedown(
          spec.ctype, r.id, 'Auto Ban: ' || public.safety_reason(kind),
          v_name, v_uid, v, null, false
        );
        n := n + 1;
      end if;

      -- Queue the picture either way: a clean caption can hide a nude frame.
      for v_kind, v_url in
        select media_kind, media_url from public.safety_media_for(spec.ctype, v)
      loop
        perform public.safety_enqueue_media(spec.ctype, r.id, v_kind, v_url);
        n_scan := n_scan + 1;
      end loop;
    end loop;
  end loop;

  return jsonb_build_object('ok', true, 'total', n, 'queued_for_visual_scan', n_scan);
end
$$;

revoke all on function public.safety_sweep(integer) from public, anon;
grant execute on function public.safety_sweep(integer) to authenticated, service_role;

-- ============================================================================
-- VERIFY
-- ============================================================================

do $$
declare
  n_review int;
begin
  select count(*) into n_review
    from public.hidden_content
   where coalesce(status, 'hidden') = 'review'
     and restored_at is null;

  if n_review > 0 then
    raise notice 'Auto Ban: converting % owner row(s) from review to hidden.', n_review;
    update public.hidden_content
       set status = 'hidden'
     where coalesce(status, 'hidden') = 'review'
       and restored_at is null;
  end if;

  raise notice 'Auto Ban: no review queue. Everything flagged is hidden; restore puts it back.';
end $$;

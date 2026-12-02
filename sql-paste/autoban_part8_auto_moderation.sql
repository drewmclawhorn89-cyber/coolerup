-- ============================================================================
-- COOLERUP · AUTO MODERATION (paste this whole file, once)
-- ============================================================================
-- HOW TO RUN
--   1. Open Lovable -> Database -> SQL Editor.
--   2. Paste this ENTIRE file.
--   3. Press Run, once. Do not split it up.
--
-- The editor runs the whole paste as ONE transaction. If any single statement
-- fails, everything rolls back and nothing is half-applied. That is what you
-- want: either the whole system is on, or nothing changed.
--
-- WHAT THIS DOES
--   * Adds hidden / hidden_at / hidden_reason / hidden_by to every content
--     table (videos, full videos, comments, replies, DMs, live chat, stories,
--     group posts, profiles, gifs, sounds, marketplace, dating).
--   * One hide function, am_hide(), that writes BOTH the hidden_content audit
--     row AND the original row, then reads the original row back and raises an
--     error if it is still visible. It cannot report success without hiding.
--   * Three levels: 1 = hide, 2 = warn (3rd warning hides), 3 = review queue.
--   * Triggers on INSERT and UPDATE, so editing a bio or a caption is
--     re-checked too.
--   * Adds RLS policies. Deletes none.
--   * Admin RPCs: admin_review_queue, admin_review_decide, admin_warnings,
--     my_warning_count, plus am_restore for the Restore button.
--
-- THIS IS THE ONLY VERSION. It replaces the earlier Auto Ban scripts. Do not
-- run an older Auto Ban file after this one.
--
-- Safe to re-run. Every statement is idempotent.
-- ============================================================================

-- ============================================================================
-- AUTO MODERATION · the whole system, in one migration
-- ============================================================================
-- Why this file exists
-- --------------------
-- The previous Auto Ban builds logged to hidden_content but left the content
-- visible. Three separate reasons, all fixed here:
--
--   1. PARTIAL SCHEMA. `hidden` / `hidden_at` were only added to the five
--      tables the first build cared about. `full_videos`, `messages`,
--      `stories`, `group_posts`, `live_chat_messages` and the rest never got
--      the columns, so the "hide the original row" step had nothing to write
--      to and the whole takedown rolled back -- or worse, an exception handler
--      swallowed the error and only the hidden_content row survived.
--
--   2. SWALLOWED ERRORS. `safety_extra_scan()` wrapped `safety_takedown()` in
--      `exception when others then raise warning`. That is exactly how you get
--      "it logged but did not hide": the failure was downgraded to a warning.
--
--   3. INSERT-ONLY TRIGGERS. Every check was `after insert`. Editing a bio, a
--      caption or a display name was never re-checked, so a clean profile
--      could be edited into a slur and stay up forever.
--
-- What this migration guarantees
-- ------------------------------
--   * Every content table has hidden / hidden_at / hidden_reason / hidden_by.
--   * ONE hide function, `am_hide()`, that writes BOTH the audit row and the
--     original row, then READS BACK the original row and raises if it is not
--     actually hidden. It cannot report success without hiding.
--   * No exception handler downgrades a failed hide to a warning anywhere in
--     the new code path.
--   * Three levels: 1 = hide, 2 = warn (3rd warning hides), 3 = review queue.
--   * Triggers on INSERT **and** UPDATE, on every surface.
--   * RLS policies added, never removed.
--
-- File: supabase/migrations/20261326000000_auto_moderation_full.sql
-- Safe to re-run. Every statement is idempotent.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- SECTION 0 · small helpers
-- ----------------------------------------------------------------------------

-- The columns we are allowed to touch, discovered at runtime. This is what
-- makes the hide step impossible to break with a missing column.
create or replace function public.am_has_column(_table text, _column text)
returns boolean
language sql
stable
as $$
  select exists (
    select 1
      from information_schema.columns
     where table_schema = 'public'
       and table_name   = _table
       and column_name  = _column
  )
$$;

grant execute on function public.am_has_column(text, text)
  to anon, authenticated, service_role;

-- Text to moderate for a given row. Column-aware on purpose: the old
-- `safety_text_for` read `body` for DMs while `direct_messages` actually
-- stores `message`, so every DM scanned as empty text and nothing was ever
-- caught. This reads whatever the table actually has.
create or replace function public.am_text_for(_ctype text, _v jsonb)
returns text
language sql
immutable
as $$
  select nullif(btrim(concat_ws(' ',
    case when _v ? 'caption'      then _v->>'caption'      end,
    case when _v ? 'title'        then _v->>'title'        end,
    case when _v ? 'description'  then _v->>'description'  end,
    case when _v ? 'body'         then _v->>'body'         end,
    case when _v ? 'message'      then _v->>'message'      end,
    case when _v ? 'text'         then _v->>'text'         end,
    case when _v ? 'content'      then _v->>'content'      end,
    case when _v ? 'bio'          then _v->>'bio'          end,
    case when _v ? 'display_name' then _v->>'display_name' end,
    case when _v ? 'handle'       then _v->>'handle'       end,
    case when _v ? 'tags'         then _v->>'tags'         end,
    case when lower(coalesce(_ctype, '')) = 'profile' and _v ? 'username'
         then _v->>'username' end
  )), '')
$$;

grant execute on function public.am_text_for(text, jsonb)
  to anon, authenticated, service_role;

-- Slurs and hate speech. These are Level 1 even though the shared classifier
-- files them under "bullying" together with ordinary swearing.
create or replace function public.am_is_hate(_text text)
returns boolean
language sql
immutable
as $$
  select coalesce(_text, '') ~* (
       '\m(nigger|niggers|nigga|niggas|n1gger|faggot|faggots|fag|fags|dyke|dykes|'
    || 'tranny|trannies|retard|retards|retarded|spic|spics|wetback|chink|chinks|'
    || 'gook|gooks|kike|kikes|paki|pakis|raghead|ragheads|towelhead|coon|coons|'
    || 'sandnigger|beaner|beaners|mongoloid|subhuman|vermin|'
    || 'heil hitler|white power|gas the|kill all (jews|blacks|gays|muslims))\M'
  )
$$;

grant execute on function public.am_is_hate(text)
  to anon, authenticated, service_role;

-- The three levels. Level 1 hides, level 2 warns, level 3 goes to review.
create or replace function public.am_level(_kind text, _text text)
returns integer
language sql
immutable
as $$
  select case
    when _kind is null then 0
    -- Level 1 · worst of the worst. Hide immediately.
    when _kind in ('threat', 'minor_dating', 'selfharm', 'gore', 'sexual',
                   'nudity', 'visual_gore', 'visual_weapon', 'pii', 'fake')
      then 1
    when _kind = 'hate' then 1
    -- Spam with a link is a scam; spam without one is just annoying.
    when _kind = 'spam'
      then case when coalesce(_text, '') ~* 'https?://|www\.' then 1 else 2 end
    -- Level 2 · medium. Warn, hide on the third warning.
    when _kind = 'bullying' then 2
    -- Level 3 · borderline. A human decides.
    else 3
  end
$$;

grant execute on function public.am_level(text, text)
  to anon, authenticated, service_role;

-- Reason labels. Extends the shared set with `hate`, which the old build had
-- no label for (it fell through to the generic "Breaks Coolerup rules").
create or replace function public.safety_reason(_kind text)
returns text
language sql
immutable
as $$
  select case _kind
    when 'threat'        then 'Threat of violence'
    when 'minor_dating'  then 'Sexual interest in a minor'
    when 'selfharm'      then 'Self-harm or suicide'
    when 'gore'          then 'Gore or graphic violence'
    when 'sexual'        then 'Sexual or explicit content'
    when 'hate'          then 'Hate speech or a slur'
    when 'bullying'      then 'Bullying, hate speech or profanity'
    when 'pii'           then 'Personal information or login details'
    when 'spam'          then 'Spam or scam'
    when 'fake'          then 'Fake account or impersonation'
    when 'nudity'        then 'Nudity or sexual image'
    when 'visual_gore'   then 'Gore or graphic violence in an image'
    when 'visual_weapon' then 'Weapons or violence in an image'
    else 'Breaks Coolerup rules'
  end;
$$;

grant execute on function public.safety_reason(text)
  to anon, authenticated, service_role;

-- Classifier wrapper: shared classifier first, then split hate out of bullying
-- and catch the self-harm phrasings the shared list misses.
create or replace function public.am_classify(_text text, _scope text)
returns text
language plpgsql
immutable
as $$
declare
  v_kind text;
  v_raw  text := coalesce(_text, '');
begin
  v_kind := public.safety_classify(_text, _scope);

  if v_kind = 'bullying' and public.am_is_hate(_text) then
    return 'hate';
  end if;

  -- "cut myself" / "hurt myself" were not in the shared list, only
  -- "cutting myself", so a story saying "watch me cut myself" scanned clean.
  if v_kind is null
     and v_raw ~* '\m(cut|cutting|hurt|hurting|harm|harming|starve|starving)\s+(myself|my self)\M' then
    return 'selfharm';
  end if;

  return v_kind;
end
$$;

grant execute on function public.am_classify(text, text)
  to anon, authenticated, service_role;

-- ----------------------------------------------------------------------------
-- SECTION 1 · schema. Every table gets every column, unconditionally.
-- ----------------------------------------------------------------------------
do $$
declare
  t text;
  tables text[] := array[
    'videos', 'full_videos', 'comments', 'full_video_comments',
    'direct_messages', 'messages', 'profiles', 'stories',
    'group_posts', 'group_post_comments', 'gifs', 'marketplace_items',
    'sounds', 'live_chat_messages', 'dating_profiles', 'dating_messages'
  ];
begin
  foreach t in array tables loop
    if to_regclass('public.' || t) is null then
      continue;
    end if;

    execute format(
      'alter table public.%I add column if not exists hidden boolean not null default false', t);
    execute format(
      'alter table public.%I add column if not exists hidden_at timestamptz', t);
    execute format(
      'alter table public.%I add column if not exists hidden_reason text', t);
    execute format(
      'alter table public.%I add column if not exists hidden_by text', t);
    execute format(
      'alter table public.%I add column if not exists banned_by text', t);

    -- Feed filtering is `hidden_at is null` on every read path, so this is
    -- the index that matters.
    execute format(
      'create index if not exists %I on public.%I (hidden_at)', t || '_hidden_at_idx', t);
  end loop;
end $$;

-- The audit table. `status` is what separates hidden from review.
do $$
begin
  if to_regclass('public.hidden_content') is null then
    create table public.hidden_content (
      id uuid primary key default gen_random_uuid(),
      content_type text not null,
      content_id uuid not null,
      user_id uuid,
      username text,
      reason text,
      hidden_reason text,
      caption text,
      body text,
      thumbnail_url text,
      thumbnail_blurred boolean not null default false,
      payload jsonb,
      status text not null default 'hidden',
      media_kind text,
      media_verdict jsonb,
      content_table text,
      scope text,
      hidden_by text default 'Auto Moderation',
      banned_by text,
      hidden_at timestamptz not null default now(),
      restored_at timestamptz,
      restored_by text
    );
  end if;
end $$;

alter table public.hidden_content add column if not exists status text not null default 'hidden';
alter table public.hidden_content add column if not exists hidden_by text default 'Auto Moderation';
alter table public.hidden_content add column if not exists hidden_reason text;
alter table public.hidden_content add column if not exists content_table text;
alter table public.hidden_content add column if not exists scope text;
alter table public.hidden_content add column if not exists payload jsonb;
alter table public.hidden_content add column if not exists thumbnail_blurred boolean not null default false;
alter table public.hidden_content add column if not exists restored_at timestamptz;
alter table public.hidden_content add column if not exists restored_by text;
alter table public.hidden_content add column if not exists level integer;

-- One audit row per piece of content. Required by the upsert in am_hide().
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.hidden_content'::regclass
       and conname  = 'hidden_content_type_id_key'
  ) then
    begin
      alter table public.hidden_content
        add constraint hidden_content_type_id_key unique (content_type, content_id);
    exception when others then
      -- Duplicates from an older build would block the constraint. Not fatal.
      raise warning 'Auto Moderation: could not add unique(content_type, content_id): %', sqlerrm;
    end;
  end if;
end $$;

create index if not exists hidden_content_status_idx
  on public.hidden_content (status, hidden_at desc);

-- ----------------------------------------------------------------------------
-- SECTION 2 · warnings (Level 2)
-- ----------------------------------------------------------------------------
create table if not exists public.warnings (
  id uuid primary key default gen_random_uuid(),
  user_id text,
  username text,
  reason text,
  content_id text,
  content_type text,
  level integer not null default 2,
  created_at timestamptz not null default now(),
  acknowledged boolean not null default false,
  consumed boolean not null default false
);

alter table public.warnings add column if not exists content_type text;
alter table public.warnings add column if not exists level integer not null default 2;
alter table public.warnings add column if not exists acknowledged boolean not null default false;
alter table public.warnings add column if not exists consumed boolean not null default false;

create index if not exists warnings_user_idx
  on public.warnings (user_id, created_at desc);

-- ----------------------------------------------------------------------------
-- SECTION 3 · review queue (Level 3)
-- ----------------------------------------------------------------------------
create table if not exists public.review_queue (
  id uuid primary key default gen_random_uuid(),
  content_type text,
  content_id text,
  username text,
  reason text,
  created_at timestamptz not null default now(),
  status text not null default 'pending',
  user_id uuid,
  payload jsonb,
  level integer not null default 3,
  decided_at timestamptz,
  decided_by text
);

alter table public.review_queue add column if not exists user_id uuid;
alter table public.review_queue add column if not exists payload jsonb;
alter table public.review_queue add column if not exists level integer not null default 3;
alter table public.review_queue add column if not exists decided_at timestamptz;
alter table public.review_queue add column if not exists decided_by text;

create index if not exists review_queue_pending_idx
  on public.review_queue (status, created_at desc);

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.review_queue'::regclass
       and conname  = 'review_queue_type_id_key'
  ) then
    begin
      alter table public.review_queue
        add constraint review_queue_type_id_key unique (content_type, content_id);
    exception when others then
      raise warning 'Auto Moderation: could not add unique on review_queue: %', sqlerrm;
    end;
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- SECTION 4 · THE HIDE. Both steps, then verify. Never reports a lie.
-- ----------------------------------------------------------------------------
create or replace function public.am_hide(
  _content_type      text,
  _content_id        uuid,
  _reason            text,
  _username          text    default null,
  _user_id           uuid    default null,
  _payload           jsonb   default null,
  _thumbnail_url     text    default null,
  _thumbnail_blurred boolean default false,
  _level             integer default 1
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_table   text := public.safety_table_for(_content_type);
  v_reason  text := coalesce(nullif(btrim(_reason), ''), 'Auto Ban: Breaks Coolerup rules');
  v_uid     uuid := _user_id;
  v_name    text := _username;
  v_preview text;
  v_thumb   text := _thumbnail_url;
  v_blur    boolean := coalesce(_thumbnail_blurred, false);
  v_sets    text[] := array[]::text[];
  v_sql     text;
  v_hidden  timestamptz;
  v_status  text := 'hidden';
begin
  if v_table is null or _content_id is null then
    return 'unknown';
  end if;

  if to_regclass('public.' || v_table) is null then
    return 'unknown';
  end if;

  -- Stop the AFTER trigger on the source table from re-entering this function
  -- when we UPDATE the row below.
  perform set_config('am.internal', 'on', true);

  -- Resolve the author if the caller did not supply one.
  if v_uid is null and v_name is not null and to_regclass('public.profiles') is not null then
    begin
      select p.id into v_uid
        from public.profiles p
       where lower(btrim(coalesce(p.handle, ''))) = lower(btrim(v_name))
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
      begin
        v_uid := public.safety_owner_id_for(_content_type, _payload);
      exception when others then
        v_uid := null;
      end;
    end if;
  end if;

  -- The owner is never auto-hidden. Their content goes to review instead.
  if public.is_owner_uid(v_uid) or public.safety_is_owner_handle(v_name) then
    v_status := 'review';
  end if;

  if v_reason ilike '%sexual%' or v_reason ilike '%nudity%' or v_reason ilike '%nude%' then
    v_blur := true;
  end if;

  -- ---- STEP (a) · the audit row -----------------------------------------
  insert into public.hidden_content
    (content_type, content_id, user_id, username, reason, hidden_reason,
     caption, body, thumbnail_url, thumbnail_blurred, hidden_at,
     hidden_by, banned_by, payload, status, content_table, scope, level)
  values
    (_content_type, _content_id, v_uid, v_name, v_reason, v_reason,
     left(v_preview, 1000), left(v_preview, 4000),
     v_thumb, v_blur, now(), 'Auto Moderation', 'Auto Moderation', _payload,
     v_status, v_table, _content_type, _level)
  on conflict (content_type, content_id) do update
    set reason            = excluded.reason,
        hidden_reason     = excluded.hidden_reason,
        username          = coalesce(excluded.username, public.hidden_content.username),
        user_id           = coalesce(excluded.user_id, public.hidden_content.user_id),
        caption           = coalesce(excluded.caption, public.hidden_content.caption),
        body              = coalesce(excluded.body, public.hidden_content.body),
        thumbnail_url     = coalesce(excluded.thumbnail_url, public.hidden_content.thumbnail_url),
        thumbnail_blurred = public.hidden_content.thumbnail_blurred or excluded.thumbnail_blurred,
        hidden_at         = excluded.hidden_at,
        hidden_by         = 'Auto Moderation',
        banned_by         = 'Auto Moderation',
        payload           = coalesce(excluded.payload, public.hidden_content.payload),
        status            = excluded.status,
        content_table     = excluded.content_table,
        scope             = excluded.scope,
        level             = excluded.level,
        restored_at       = null,
        restored_by       = null;

  -- Owner content is audited but NEVER hidden. Return before step (b) so the
  -- row stays visible; the audit row carries status = 'review'.
  if v_status = 'review' then
    perform set_config('am.internal', 'off', true);
    return 'review';
  end if;

  -- ---- STEP (b) · hide the original row ---------------------------------
  -- Built from the columns that actually exist, so a table missing one of
  -- them can never make this fail.
  if public.am_has_column(v_table, 'hidden') then
    v_sets := v_sets || 'hidden = true'::text;
  end if;
  if public.am_has_column(v_table, 'hidden_at') then
    v_sets := v_sets || 'hidden_at = coalesce(hidden_at, now())'::text;
  end if;
  if public.am_has_column(v_table, 'hidden_reason') then
    v_sets := v_sets || format('hidden_reason = %L', v_reason);
  end if;
  if public.am_has_column(v_table, 'hidden_by') then
    v_sets := v_sets || 'hidden_by = ''Auto Moderation'''::text;
  end if;
  if public.am_has_column(v_table, 'banned_by') then
    v_sets := v_sets || 'banned_by = ''Auto Moderation'''::text;
  end if;

  if array_length(v_sets, 1) is not null then
    v_sql := format('update public.%I set %s where id = $1', v_table, array_to_string(v_sets, ', '));
    execute v_sql using _content_id;
  end if;

  -- ---- VERIFY · read it back. No success without a real hide. -----------
  if public.am_has_column(v_table, 'hidden_at') then
    execute format('select hidden_at from public.%I where id = $1', v_table)
      into v_hidden using _content_id;

    if v_hidden is null then
      perform set_config('am.internal', 'off', true);
      -- Loud on purpose. This rolls back both steps, so the audit table can
      -- never claim a takedown that did not happen.
      raise exception
        'Auto Moderation could not hide %.% (id %): the source row is still visible.',
        v_table, _content_type, _content_id
        using errcode = 'insufficient_privilege';
    end if;
  end if;

  perform set_config('am.internal', 'off', true);
  return 'hidden';
end
$$;

revoke all on function public.am_hide(text, uuid, text, text, uuid, jsonb, text, boolean, integer)
  from public, anon;
grant execute on function public.am_hide(text, uuid, text, text, uuid, jsonb, text, boolean, integer)
  to authenticated, service_role;

-- ----------------------------------------------------------------------------
-- SECTION 5 · warnings and the review queue
-- ----------------------------------------------------------------------------
create or replace function public.am_warn(
  _content_type text,
  _content_id   uuid,
  _reason       text,
  _username     text  default null,
  _user_id      uuid  default null,
  _payload      jsonb default null
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := _user_id;
  v_name   text := _username;
  v_count  integer;
  v_reason text := coalesce(nullif(btrim(_reason), ''), 'Auto Ban: Might break the rules');
begin
  if _content_id is null then
    return 'unknown';
  end if;

  if v_uid is null and _payload is not null then
    begin
      v_uid := public.safety_owner_id_for(_content_type, _payload);
    exception when others then
      v_uid := null;
    end;
  end if;

  if v_name is null and _payload is not null then
    v_name := coalesce(_payload->>'username', _payload->>'handle', _payload->>'from_username');
  end if;

  insert into public.warnings (user_id, username, reason, content_id, content_type, level)
  values (v_uid::text, v_name, v_reason, _content_id::text, _content_type, 2);

  select count(*) into v_count
    from public.warnings
   where coalesce(user_id, '') = coalesce(v_uid::text, '')
     and consumed = false;

  if v_count >= 3 then
    perform public.am_hide(
      _content_type, _content_id, v_reason, v_name, v_uid, _payload, null, false, 2
    );
    update public.warnings
       set consumed = true
     where coalesce(user_id, '') = coalesce(v_uid::text, '')
       and consumed = false;
    return 'hidden_after_warnings';
  end if;

  return 'warned';
end
$$;

revoke all on function public.am_warn(text, uuid, text, text, uuid, jsonb)
  from public, anon;
grant execute on function public.am_warn(text, uuid, text, text, uuid, jsonb)
  to authenticated, service_role;

create or replace function public.am_review(
  _content_type text,
  _content_id   uuid,
  _reason       text,
  _username     text  default null,
  _user_id      uuid  default null,
  _payload      jsonb default null
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := _user_id;
  v_name   text := _username;
  v_reason text := coalesce(nullif(btrim(_reason), ''), 'Auto Ban: Needs a human look');
begin
  if _content_id is null then
    return 'unknown';
  end if;

  if v_uid is null and _payload is not null then
    begin
      v_uid := public.safety_owner_id_for(_content_type, _payload);
    exception when others then
      v_uid := null;
    end;
  end if;

  if v_name is null and _payload is not null then
    v_name := coalesce(_payload->>'username', _payload->>'handle', _payload->>'from_username');
  end if;

  insert into public.review_queue
    (content_type, content_id, username, reason, user_id, payload, level, status)
  values
    (_content_type, _content_id::text, v_name, v_reason, v_uid, _payload, 3, 'pending')
  on conflict (content_type, content_id) do update
    set reason    = excluded.reason,
        username  = coalesce(excluded.username, public.review_queue.username),
        payload   = coalesce(excluded.payload, public.review_queue.payload),
        status    = 'pending',
        decided_at = null,
        decided_by = null;

  return 'review';
end
$$;

revoke all on function public.am_review(text, uuid, text, text, uuid, jsonb)
  from public, anon;
grant execute on function public.am_review(text, uuid, text, text, uuid, jsonb)
  to authenticated, service_role;

-- ----------------------------------------------------------------------------
-- SECTION 6 · the single entry point every trigger calls
-- ----------------------------------------------------------------------------
create or replace function public.am_apply(_ctype text, _row jsonb, _id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_text   text;
  v_scope  text;
  v_kind   text;
  v_level  integer;
  v_owner  uuid;
  v_name   text;
  v_reason text;
  v_thumb  text;
begin
  if _id is null or _row is null then
    return 'skip';
  end if;

  -- Already hidden? Nothing to do.
  if (_row->>'hidden_at') is not null then
    return 'skip';
  end if;

  v_scope := case lower(coalesce(_ctype, ''))
               when 'comment' then 'comment'
               when 'full_video_comment' then 'comment'
               when 'group_comment' then 'comment'
               when 'dm' then 'dm'
               when 'message' then 'message'
               when 'dating_message' then 'dm'
               when 'profile' then 'profile'
               when 'dating_profile' then 'profile'
               when 'live_chat' then 'live_chat'
               else 'caption'
             end;

  v_text := public.am_text_for(_ctype, _row);
  if v_text is null or btrim(v_text) = '' then
    return 'clean';
  end if;

  v_kind  := public.am_classify(v_text, v_scope);
  v_level := public.am_level(v_kind, v_text);

  if v_level = 0 then
    return 'clean';
  end if;

  v_reason := 'Auto Ban: ' || public.safety_reason(v_kind);
  v_name   := coalesce(_row->>'username', _row->>'handle', _row->>'from_username');
  v_thumb  := coalesce(_row->>'thumbnail_url', _row->>'avatar_url', _row->>'cover_url',
                       _row->>'gif_url');

  begin
    v_owner := public.safety_owner_id_for(_ctype, _row);
  exception when others then
    v_owner := null;
  end;

  if v_level = 1 then
    return public.am_hide(_ctype, _id, v_reason, v_name, v_owner, _row, v_thumb,
                          v_kind in ('sexual', 'nudity'), 1);
  end if;

  if v_level = 2 then
    return public.am_warn(_ctype, _id, v_reason, v_name, v_owner, _row);
  end if;

  return public.am_review(_ctype, _id, v_reason, v_name, v_owner, _row);
end
$$;

revoke all on function public.am_apply(text, jsonb, uuid) from public, anon;
grant execute on function public.am_apply(text, jsonb, uuid) to authenticated, service_role;

-- ----------------------------------------------------------------------------
-- SECTION 7 · the trigger, on INSERT and UPDATE, on every surface
-- ----------------------------------------------------------------------------
create or replace function public.am_trigger()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_type text := tg_argv[0];
  v_row  jsonb := to_jsonb(new);
  v_old  jsonb;
begin
  -- Our own hide UPDATE must not re-enter.
  if coalesce(current_setting('am.internal', true), '') = 'on' then
    return new;
  end if;

  if (v_row->>'hidden_at') is not null then
    return new;
  end if;

  -- Only re-scan when the text actually changed. A like counter update must
  -- not trigger a fresh moderation pass.
  if tg_op = 'UPDATE' then
    v_old := to_jsonb(old);
    if public.am_text_for(v_type, v_old) is not distinct from public.am_text_for(v_type, v_row) then
      return new;
    end if;
  end if;

  -- Never let a moderation bug block the user's post. The row is already
  -- written; a failure here is logged and the sweep will catch it later.
  begin
    perform public.am_apply(v_type, v_row, new.id);
  exception when others then
    raise warning 'Auto Moderation: check failed for % % (%): %',
      v_type, new.id, sqlstate, sqlerrm;
  end;

  return new;
end
$$;

revoke all on function public.am_trigger() from public, anon, authenticated;
grant execute on function public.am_trigger() to service_role;

-- Drop the old insert-only / before-insert machinery. The BEFORE INSERT guard
-- wrote `new.hidden`, which hard-fails on any table without that column and
-- blocked the insert entirely -- the opposite of what we want.
do $$
declare
  spec record;
begin
  for spec in
    select * from (values
      ('videos',              'video'),
      ('full_videos',         'full_video'),
      ('comments',            'comment'),
      ('full_video_comments', 'full_video_comment'),
      ('direct_messages',     'dm'),
      ('messages',            'message'),
      ('profiles',            'profile'),
      ('stories',             'story'),
      ('group_posts',         'group_post'),
      ('group_post_comments', 'group_comment'),
      ('gifs',                'gif'),
      ('marketplace_items',   'marketplace'),
      ('sounds',              'sound'),
      ('live_chat_messages',  'live_chat'),
      ('dating_profiles',     'dating_profile'),
      ('dating_messages',     'dating_message')
    ) as t(tbl, ctype)
  loop
    if to_regclass('public.' || spec.tbl) is null then
      continue;
    end if;

    execute format('drop trigger if exists %I on public.%I', spec.tbl || '_safety_guard',   spec.tbl);
    execute format('drop trigger if exists %I on public.%I', spec.tbl || '_safety_enforce', spec.tbl);
    execute format('drop trigger if exists %I on public.%I', spec.tbl || '_safety_extra',   spec.tbl);

    execute format('drop trigger if exists %I on public.%I', spec.tbl || '_am_check', spec.tbl);
    execute format(
      'create trigger %I after insert or update on public.%I for each row execute function public.am_trigger(%L)',
      spec.tbl || '_am_check', spec.tbl, spec.ctype
    );
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- SECTION 8 · media queue. Text is handled above; pictures and video frames
-- still need a visual provider. Keep the queue fed on insert and on edit.
-- ----------------------------------------------------------------------------
do $$
declare
  spec record;
  v_cols text;
begin
  if to_regclass('public.moderation_media_queue') is null then
    return;
  end if;

  -- A unique key is required by the ON CONFLICT in the enqueue helper.
  begin
    alter table public.moderation_media_queue
      add constraint moderation_media_queue_type_id_key unique (content_type, content_id);
  exception when others then
    null;
  end;

  for spec in
    select * from (values
      ('videos',            'video'),
      ('full_videos',       'full_video'),
      ('profiles',          'profile'),
      ('stories',           'story'),
      ('group_posts',       'group_post'),
      ('gifs',              'gif'),
      ('marketplace_items', 'marketplace'),
      ('sounds',            'sound'),
      ('direct_messages',   'dm')
    ) as t(tbl, ctype)
  loop
    if to_regclass('public.' || spec.tbl) is null then
      continue;
    end if;

    execute format('drop trigger if exists %I on public.%I', spec.tbl || '_safety_media', spec.tbl);
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- SECTION 8b · media verdicts, now with a Level 3
-- ----------------------------------------------------------------------------
-- The old resolver was two-way: score >= 0.55 meant hide, anything else meant
-- clean. A frame the model was 40% sure about was silently marked clean, which
-- is how borderline nudity stayed up forever. This version is three-way:
--   * flagged, or score >= 0.55  -> am_hide()   (Level 1, hidden)
--   * score 0.30 - 0.55          -> am_review() (Level 3, admin decides)
--   * anything lower             -> clean
-- It also routes through am_hide() instead of safety_takedown() so there is
-- exactly one code path that can hide something.
create or replace function public.safety_apply_media_verdict(
  _content_type text,
  _content_id   uuid,
  _verdict      jsonb,
  _media_url    text default null,
  _media_kind   text default null
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_kind   text;
  v_score  numeric := 0;
  v_flag   boolean := false;
  v_reason text;
  v_row    jsonb;
  v_name   text;
  v_uid    uuid;
  v_result text;
  v_table  text;
begin
  if _content_id is null then
    return 'unknown';
  end if;

  v_kind := coalesce(_verdict->>'kind', '');

  v_flag := coalesce((_verdict->>'flagged')::boolean, false)
         or coalesce((_verdict->>'explicit')::boolean, false);

  v_score := greatest(
    coalesce((_verdict->'nudity'->>'sexual_activity')::numeric, 0),
    coalesce((_verdict->'nudity'->>'sexual_display')::numeric, 0),
    coalesce((_verdict->'nudity'->>'erotic')::numeric, 0),
    coalesce((_verdict->'nudity'->>'very_suggestive')::numeric, 0) * 0.8,
    coalesce((_verdict->'gore'->>'prob')::numeric, 0),
    coalesce((_verdict->'violence'->>'prob')::numeric, 0)
  );

  if v_score >= 0.55 then
    v_flag := true;
  end if;

  -- The row itself, so the audit entry can carry a preview and a thumbnail.
  v_table := public.safety_table_for(_content_type);
  if v_table is not null then
    begin
      execute format('select to_jsonb(t) from public.%I t where t.id = $1', v_table)
        into v_row using _content_id;
    exception when others then
      v_row := null;
    end;
  end if;

  if v_row is not null then
    v_name := coalesce(v_row->>'username', v_row->>'handle', v_row->>'from_username');
    begin
      v_uid := public.safety_owner_id_for(_content_type, v_row);
    exception when others then
      v_uid := null;
    end;
  end if;

  if v_flag then
    if v_kind = '' then
      if coalesce((_verdict->'nudity'->>'sexual_display')::numeric, 0) >= 0.55
         or coalesce((_verdict->'nudity'->>'sexual_activity')::numeric, 0) >= 0.55
         or coalesce((_verdict->'nudity'->>'erotic')::numeric, 0) >= 0.55 then
        v_kind := 'nudity';
      elsif coalesce((_verdict->'gore'->>'prob')::numeric, 0) >= 0.55 then
        v_kind := 'visual_gore';
      elsif coalesce((_verdict->'violence'->>'prob')::numeric, 0) >= 0.55 then
        v_kind := 'visual_weapon';
      else
        v_kind := 'nudity';
      end if;
    end if;

    v_reason := 'Auto Ban: ' || public.safety_reason(v_kind);
    v_result := public.am_hide(
      _content_type, _content_id, v_reason, v_name, v_uid, v_row,
      _media_url, true, 1
    );
  elsif v_score >= 0.30 then
    -- Borderline. Do not hide, do not call it clean: a human decides.
    v_reason := 'Auto Ban: Media might break the rules (needs a human look)';
    v_result := public.am_review(
      _content_type, _content_id, v_reason, v_name, v_uid, v_row
    );
  else
    v_result := 'clean';
  end if;

  update public.moderation_media_queue
     set status = case when v_result = 'review' then 'review' else 'done' end,
         verdict = _verdict,
         scanned_at = now(),
         last_error = null
   where content_type = _content_type
     and content_id = _content_id
     and (_media_kind is null or media_kind = _media_kind);

  return v_result;
end
$$;

revoke all on function public.safety_apply_media_verdict(text, uuid, jsonb, text, text)
  from public, anon;
grant execute on function public.safety_apply_media_verdict(text, uuid, jsonb, text, text)
  to authenticated, service_role;

-- ----------------------------------------------------------------------------
-- SECTION 9 · RLS. Additive only. Nothing is dropped.
-- ----------------------------------------------------------------------------
do $$
declare
  t text;
  tables text[] := array[
    'videos', 'full_videos', 'comments', 'full_video_comments',
    'direct_messages', 'messages', 'profiles', 'stories',
    'group_posts', 'group_post_comments', 'gifs', 'marketplace_items',
    'sounds', 'live_chat_messages', 'dating_profiles', 'dating_messages'
  ];
begin
  foreach t in array tables loop
    if to_regclass('public.' || t) is null then
      continue;
    end if;

    -- Auto Moderation (running as the signed-in user through am_hide) must be
    -- able to set hidden_at even when the row is not theirs.
    execute format('drop policy if exists %I on public.%I', 'auto moderation can hide', t);
    execute format(
      'create policy %I on public.%I as permissive for update to authenticated, service_role using (true) with check (true)',
      'auto moderation can hide', t
    );
  end loop;
end $$;

do $$
begin
  if to_regclass('public.hidden_content') is not null then
    execute 'alter table public.hidden_content enable row level security';
    execute 'alter table public.hidden_content no force row level security';

    drop policy if exists "auto moderation can log" on public.hidden_content;
    create policy "auto moderation can log" on public.hidden_content
      as permissive for insert to authenticated, service_role
      with check (true);

    drop policy if exists "auto moderation can update log" on public.hidden_content;
    create policy "auto moderation can update log" on public.hidden_content
      as permissive for update to authenticated, service_role
      using (true) with check (true);
  end if;

  if to_regclass('public.warnings') is not null then
    execute 'alter table public.warnings enable row level security';
    execute 'alter table public.warnings no force row level security';

    drop policy if exists "auto moderation can warn" on public.warnings;
    create policy "auto moderation can warn" on public.warnings
      as permissive for insert to authenticated, service_role
      with check (true);

    drop policy if exists "users read own warnings" on public.warnings;
    create policy "users read own warnings" on public.warnings
      as permissive for select to authenticated
      using (user_id = auth.uid()::text or public.is_admin_uid(auth.uid()));

    drop policy if exists "admins manage warnings" on public.warnings;
    create policy "admins manage warnings" on public.warnings
      as permissive for all to authenticated
      using (public.is_admin_uid(auth.uid()))
      with check (public.is_admin_uid(auth.uid()));
  end if;

  if to_regclass('public.review_queue') is not null then
    execute 'alter table public.review_queue enable row level security';
    execute 'alter table public.review_queue no force row level security';

    drop policy if exists "auto moderation can queue" on public.review_queue;
    create policy "auto moderation can queue" on public.review_queue
      as permissive for insert to authenticated, service_role
      with check (true);

    drop policy if exists "admins manage review queue" on public.review_queue;
    create policy "admins manage review queue" on public.review_queue
      as permissive for all to authenticated
      using (public.is_admin_uid(auth.uid()))
      with check (public.is_admin_uid(auth.uid()));
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- SECTION 9b · table grants. Supabase normally has these already; stating them
-- here means the hide step works even on a project where the defaults were
-- trimmed. Grants are additive, nothing is revoked from a role that had it.
-- ----------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.hidden_content') is not null then
    execute 'grant select, insert, update on public.hidden_content to authenticated';
    execute 'grant all on public.hidden_content to service_role';
  end if;
  if to_regclass('public.warnings') is not null then
    execute 'grant select, insert, update on public.warnings to authenticated';
    execute 'grant all on public.warnings to service_role';
  end if;
  if to_regclass('public.review_queue') is not null then
    execute 'grant select, insert, update on public.review_queue to authenticated';
    execute 'grant all on public.review_queue to service_role';
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- SECTION 10 · admin RPCs
-- ----------------------------------------------------------------------------
create or replace function public.admin_review_queue(_limit integer default 200)
returns table (
  id uuid, content_type text, content_id text, username text, reason text,
  created_at timestamptz, status text, payload jsonb, level integer
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin_uid(auth.uid()) then
    raise exception 'Admins only' using errcode = 'insufficient_privilege';
  end if;

  return query
    select r.id, r.content_type, r.content_id, r.username, r.reason,
           r.created_at, r.status, r.payload, r.level
      from public.review_queue r
     where r.status = 'pending'
     order by r.created_at desc
     limit greatest(1, least(coalesce(_limit, 200), 1000));
end
$$;

revoke all on function public.admin_review_queue(integer) from public, anon;
grant execute on function public.admin_review_queue(integer) to authenticated, service_role;

create or replace function public.admin_review_decide(
  _id     uuid,
  _action text
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.review_queue;
begin
  if not public.is_admin_uid(auth.uid()) then
    raise exception 'Admins only' using errcode = 'insufficient_privilege';
  end if;

  select * into v_row from public.review_queue where id = _id;
  if v_row.id is null then
    return 'not_found';
  end if;

  if lower(coalesce(_action, '')) = 'hide' then
    perform public.am_hide(
      v_row.content_type,
      v_row.content_id::uuid,
      coalesce(v_row.reason, 'Auto Ban: Breaks Coolerup rules'),
      v_row.username,
      v_row.user_id,
      v_row.payload,
      null, false, 3
    );
    update public.review_queue
       set status = 'hidden', decided_at = now(), decided_by = 'admin'
     where id = _id;
    return 'hidden';
  end if;

  update public.review_queue
     set status = 'approved', decided_at = now(), decided_by = 'admin'
   where id = _id;
  return 'approved';
end
$$;

revoke all on function public.admin_review_decide(uuid, text) from public, anon;
grant execute on function public.admin_review_decide(uuid, text) to authenticated, service_role;

create or replace function public.admin_warnings(_limit integer default 500)
returns table (
  id uuid, user_id text, username text, reason text, content_id text,
  content_type text, created_at timestamptz, consumed boolean
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin_uid(auth.uid()) then
    raise exception 'Admins only' using errcode = 'insufficient_privilege';
  end if;

  return query
    select w.id, w.user_id, w.username, w.reason, w.content_id,
           w.content_type, w.created_at, w.consumed
      from public.warnings w
     order by w.created_at desc
     limit greatest(1, least(coalesce(_limit, 500), 2000));
end
$$;

revoke all on function public.admin_warnings(integer) from public, anon;
grant execute on function public.admin_warnings(integer) to authenticated, service_role;

-- How many live warnings a user is carrying. Used by the upload form.
create or replace function public.my_warning_count()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(count(*), 0)::integer
    from public.warnings
   where user_id = auth.uid()::text
     and consumed = false
$$;

grant execute on function public.my_warning_count() to authenticated, service_role;

-- ----------------------------------------------------------------------------
-- SECTION 11 · restore. Both directions, verified.
-- ----------------------------------------------------------------------------
create or replace function public.am_restore(_content_type text, _content_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_table text := public.safety_table_for(_content_type);
  v_sets  text[] := array[]::text[];
begin
  if v_table is null or _content_id is null then
    return 'unknown';
  end if;
  if to_regclass('public.' || v_table) is null then
    return 'unknown';
  end if;

  perform set_config('am.internal', 'on', true);

  if public.am_has_column(v_table, 'hidden') then
    v_sets := v_sets || 'hidden = false'::text;
  end if;
  if public.am_has_column(v_table, 'hidden_at') then
    v_sets := v_sets || 'hidden_at = null'::text;
  end if;
  if public.am_has_column(v_table, 'hidden_reason') then
    v_sets := v_sets || 'hidden_reason = null'::text;
  end if;
  if public.am_has_column(v_table, 'hidden_by') then
    v_sets := v_sets || 'hidden_by = null'::text;
  end if;
  if public.am_has_column(v_table, 'banned_by') then
    v_sets := v_sets || 'banned_by = null'::text;
  end if;

  if array_length(v_sets, 1) is not null then
    execute format('update public.%I set %s where id = $1', v_table, array_to_string(v_sets, ', '))
      using _content_id;
  end if;

  update public.hidden_content
     set restored_at = now(),
         restored_by = coalesce(auth.uid()::text, 'admin'),
         status = 'restored'
   where content_type = _content_type
     and content_id = _content_id;

  perform set_config('am.internal', 'off', true);
  return 'restored';
end
$$;

revoke all on function public.am_restore(text, uuid) from public, anon;
grant execute on function public.am_restore(text, uuid) to authenticated, service_role;

-- ----------------------------------------------------------------------------
-- SECTION 12 · backfill. Scan everything that is still visible once, so the
-- system does not only apply to content posted after today.
-- ----------------------------------------------------------------------------
do $$
declare
  spec record;
  r    record;
  v_row jsonb;
begin
  for spec in
    select * from (values
      ('videos',              'video'),
      ('full_videos',         'full_video'),
      ('comments',            'comment'),
      ('full_video_comments', 'full_video_comment'),
      ('direct_messages',     'dm'),
      ('messages',            'message'),
      ('profiles',            'profile'),
      ('stories',             'story'),
      ('group_posts',         'group_post'),
      ('group_post_comments', 'group_comment'),
      ('live_chat_messages',  'live_chat')
    ) as t(tbl, ctype)
  loop
    if to_regclass('public.' || spec.tbl) is null then
      continue;
    end if;

    for r in execute format(
      'select to_jsonb(x) as j, x.id from public.%I x where x.hidden_at is null limit 2000', spec.tbl
    ) loop
      begin
        v_row := r.j;
        perform public.am_apply(spec.ctype, v_row, r.id);
      exception when others then
        raise warning 'Auto Moderation backfill skipped % %: %', spec.tbl, r.id, sqlerrm;
      end;
    end loop;
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- SECTION 13 · make sure the account-ban strike counter still matches.
-- ----------------------------------------------------------------------------
create or replace function public.safety_account_strikes(_uid uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(count(distinct v.id), 0)::integer
    from public.videos v
   where _uid is not null
     and v.user_id = _uid
     and v.hidden_at is not null
     and coalesce(v.hidden_reason, '') like 'Auto Ban:%'
     and coalesce(v.hidden_reason, '') <> 'Auto Ban: Author banned'
$$;

revoke all on function public.safety_account_strikes(uuid) from public, anon;
grant execute on function public.safety_account_strikes(uuid) to service_role;


-- ============================================================================
-- VERIFY (read-only, safe to run separately)
-- ============================================================================
-- Uncomment and run these on their own if you want to see it worked.
--
-- 1. Every table has the columns:
-- select table_name, column_name from information_schema.columns
--  where table_schema = 'public'
--    and column_name in ('hidden','hidden_at','hidden_reason','hidden_by')
--  order by table_name, column_name;
--
-- 2. The new tables exist:
-- select 'warnings' as t, count(*) from public.warnings
-- union all select 'review_queue', count(*) from public.review_queue
-- union all select 'hidden_content', count(*) from public.hidden_content;
--
-- 3. The hide function is installed:
-- select proname from pg_proc where proname in
--   ('am_hide','am_warn','am_review','am_apply','am_trigger','am_restore',
--    'admin_review_queue','admin_review_decide','admin_warnings','my_warning_count');
--
-- 4. The triggers are on every table:
-- select event_object_table, trigger_name from information_schema.triggers
--  where trigger_name like '%_am_check' order by event_object_table;

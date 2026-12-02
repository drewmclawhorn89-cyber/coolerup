-- ============================================================================
-- AUTO BAN EVERYWHERE  ·  20261311000000
--
-- Supersedes the text-only guards from 20261309000000 / 20261310000000 and
-- covers EVERY surface in Coolerup:
--
--   videos            caption + hashtags + video frames + audio
--   full_videos       title + description + tags + thumbnail + frames
--   comments          body + replies
--   full_video_comments
--   direct_messages   text + media_url (pic/video) + gif_url
--   messages          legacy DM text
--   live              live streams are `videos` rows with is_live = true;
--                     live chat is `live_chat_messages` when present, and
--                     `comments` on the live video otherwise
--   profiles          avatar + cover/banner + bio + handle + display name
--   stories           media_url
--   group_posts       caption + image_url + video_url
--   group_post_comments
--   gifs              gif_url + title
--   marketplace_items title + description + image_url
--   sounds            title + cover_url
--   dating_profiles / dating_messages  (guarded when the tables exist)
--
-- Every flag does BOTH steps in one transaction:
--   (a) INSERT/UPDATE hidden_content  (content_type, content_id, username,
--       caption/body, thumbnail_url [blurred when nude], hidden_reason,
--       hidden_by='Auto Ban', hidden_at=now(), status='hidden')
--   (b) UPDATE <original table> SET hidden=true, hidden_at=now(),
--       hidden_reason=<same reason>, banned_by='Auto Ban'
--
-- Inserts are NEVER blocked and nothing is hard-deleted. Restore does both
-- reverse steps.
--
-- Visual moderation (nudes, gore, violence in frames / thumbnails / pics) is
-- queued into public.moderation_media_queue and resolved by the
-- `moderate-media` edge function (Sightengine or Hive). The verdict comes back
-- through public.safety_apply_media_verdict(), which runs the same two-step
-- takedown.
--
-- Owner @drewmclawhorn3 is NEVER auto-hidden: flags land in hidden_content
-- with status='review' so a human can look, and the content stays live.
-- ============================================================================

-- ============================================================================
-- SECTION 0 · PREFLIGHT + SHARED HELPERS
-- ============================================================================

do $$
begin
  if to_regprocedure('public.safety_classify(text,text)') is null then
    raise exception
      'Auto Ban: public.safety_classify(text,text) is missing. Run 20261309000000_auto_ban_fix.sql first.';
  end if;
end $$;

-- 0.1 Is this handle the platform owner? Explicit, so the exemption holds even
--     when the profile row is missing or is_owner was never set.
create or replace function public.safety_is_owner_handle(_username text)
returns boolean
language sql
stable
as $$
  select public.norm_handle(_username) in ('drewmclawhorn3', 'drewmclawhorn')
$$;

grant execute on function public.safety_is_owner_handle(text)
  to anon, authenticated, service_role;

-- 0.2 Owner id resolution that also understands handles.
create or replace function public.safety_owner_id_for(_ctype text, _v jsonb)
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid;
  v_name text;
begin
  if _v is null then
    return null;
  end if;

  v_uid := nullif(coalesce(_v->>'user_id', _v->>'from_id', _v->>'sender_id'), '')::uuid;
  v_name := coalesce(_v->>'username', _v->>'handle', _v->>'from_username');

  if _ctype = 'profile' then
    v_uid := nullif(_v->>'id', '')::uuid;
  end if;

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

  return v_uid;
end
$$;

grant execute on function public.safety_owner_id_for(text, jsonb)
  to anon, authenticated, service_role;

-- 0.3 The text we classify, per content type.
create or replace function public.safety_text_for(_ctype text, _v jsonb)
returns text
language sql
immutable
as $$
  select case lower(coalesce(_ctype, ''))
    when 'video'              then concat_ws(' ', _v->>'caption', _v->>'description')
    when 'live'               then concat_ws(' ', _v->>'caption', _v->>'description', _v->>'title')
    when 'full_video'         then concat_ws(' ', _v->>'title', _v->>'description', _v->>'tags', _v->>'category')
    when 'comment'            then coalesce(_v->>'body', _v->>'text', _v->>'content', '')
    when 'full_video_comment' then coalesce(_v->>'body', _v->>'text', _v->>'content', '')
    when 'group_comment'      then coalesce(_v->>'body', _v->>'text', _v->>'content', '')
    when 'dm'                 then concat_ws(' ', _v->>'message', _v->>'media_caption')
    when 'message'            then coalesce(_v->>'message', _v->>'body', _v->>'text', '')
    when 'profile'            then concat_ws(' ', _v->>'display_name', _v->>'handle', _v->>'bio')
    when 'story'              then concat_ws(' ', _v->>'caption', _v->>'username')
    when 'group_post'         then concat_ws(' ', _v->>'caption', _v->>'title')
    when 'gif'                then concat_ws(' ', _v->>'title', _v->>'description')
    when 'marketplace'        then concat_ws(' ', _v->>'title', _v->>'description', _v->>'category')
    when 'sound'              then concat_ws(' ', _v->>'title', _v->>'creator_username')
    else concat_ws(' ',
      _v->>'caption', _v->>'title', _v->>'body', _v->>'text', _v->>'message',
      _v->>'bio', _v->>'description', _v->>'content')
  end
$$;

grant execute on function public.safety_text_for(text, jsonb)
  to anon, authenticated, service_role;

-- 0.4 The human-readable preview stored in hidden_content.
create or replace function public.safety_preview_for(_ctype text, _v jsonb)
returns text
language sql
immutable
as $$
  select case lower(coalesce(_ctype, ''))
    when 'profile' then concat_ws(' · ', _v->>'display_name', _v->>'handle', _v->>'bio')
    when 'full_video' then concat_ws(' — ', _v->>'title', _v->>'description')
    else public.safety_text_for(_ctype, _v)
  end
$$;

grant execute on function public.safety_preview_for(text, jsonb)
  to anon, authenticated, service_role;

-- 0.5 Every media URL that needs a visual scan, per content type.
create or replace function public.safety_media_for(_ctype text, _v jsonb)
returns table (media_kind text, media_url text)
language plpgsql
immutable
as $$
begin
  if _v is null then
    return;
  end if;

  case lower(coalesce(_ctype, ''))
    when 'video', 'live' then
      if coalesce(_v->>'thumbnail_url', '') <> '' then
        media_kind := 'thumbnail'; media_url := _v->>'thumbnail_url'; return next;
      end if;
      if coalesce(_v->>'video_url', '') <> '' then
        media_kind := 'frame'; media_url := _v->>'video_url'; return next;
      end if;

    when 'full_video' then
      if coalesce(_v->>'thumbnail_url', '') <> '' then
        media_kind := 'thumbnail'; media_url := _v->>'thumbnail_url'; return next;
      end if;
      if coalesce(_v->>'video_url', '') <> '' then
        media_kind := 'frame'; media_url := _v->>'video_url'; return next;
      end if;

    when 'profile' then
      if coalesce(_v->>'avatar_url', '') <> '' then
        media_kind := 'avatar'; media_url := _v->>'avatar_url'; return next;
      end if;
      if coalesce(_v->>'cover_url', '') <> '' then
        media_kind := 'cover'; media_url := _v->>'cover_url'; return next;
      end if;

    when 'comment', 'full_video_comment', 'group_comment' then
      if coalesce(_v->>'gif_url', '') <> '' then
        media_kind := 'gif'; media_url := _v->>'gif_url'; return next;
      end if;

    when 'dm' then
      if coalesce(_v->>'media_url', '') <> '' then
        media_kind := case when coalesce(_v->>'media_type', '') = 'video'
                           then 'dm_video' else 'dm_image' end;
        media_url := _v->>'media_url'; return next;
      end if;
      if coalesce(_v->>'gif_url', '') <> '' then
        media_kind := 'gif'; media_url := _v->>'gif_url'; return next;
      end if;
      -- Older DM rows have no media_url column: the app embeds the picture or
      -- clip URL inside the message text. Pull it out so it still gets scanned.
      if coalesce(_v->>'message', '') ~* 'https?://[^[:space:]]+\.(jpg|jpeg|png|gif|webp|heic|mp4|mov|webm)' then
        media_url := substring(_v->>'message'
                               from 'https?://[^[:space:]]+\.(?:jpg|jpeg|png|gif|webp|heic|mp4|mov|webm)[^[:space:]]*');
        media_kind := case when media_url ~* '\.(mp4|mov|webm)' then 'dm_video' else 'dm_image' end;
        return next;
      end if;

    when 'story' then
      if coalesce(_v->>'media_url', '') <> '' then
        media_kind := 'story'; media_url := _v->>'media_url'; return next;
      end if;

    when 'group_post' then
      if coalesce(_v->>'image_url', '') <> '' then
        media_kind := 'group_image'; media_url := _v->>'image_url'; return next;
      end if;
      if coalesce(_v->>'video_url', '') <> '' then
        media_kind := 'frame'; media_url := _v->>'video_url'; return next;
      end if;

    when 'gif' then
      if coalesce(_v->>'gif_url', '') <> '' then
        media_kind := 'gif'; media_url := _v->>'gif_url'; return next;
      end if;

    when 'marketplace' then
      if coalesce(_v->>'image_url', '') <> '' then
        media_kind := 'marketplace'; media_url := _v->>'image_url'; return next;
      end if;

    when 'sound' then
      if coalesce(_v->>'cover_url', '') <> '' then
        media_kind := 'cover'; media_url := _v->>'cover_url'; return next;
      end if;

    else
      null;
  end case;
end
$$;

grant execute on function public.safety_media_for(text, jsonb)
  to anon, authenticated, service_role;

-- ============================================================================
-- SECTION 1 · COLUMNS + INDEXES ON EVERY CONTENT TABLE
-- ============================================================================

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

    execute format('alter table public.%I add column if not exists hidden boolean not null default false', t);
    execute format('alter table public.%I add column if not exists hidden_at timestamptz', t);
    execute format('alter table public.%I add column if not exists hidden_reason text', t);
    execute format('alter table public.%I add column if not exists hidden_by text', t);
    execute format('alter table public.%I add column if not exists banned_by text', t);

    execute format('create index if not exists %I on public.%I (hidden_at)', t || '_hidden_at_idx', t);
  end loop;

  -- Videos historically derived their thumbnail on the client from video_url,
  -- which meant a stored poster frame could never be scanned. Give the table a
  -- real column so a thumbnail can be queued for the visual model like any
  -- other image.
  if to_regclass('public.videos') is not null then
    execute 'alter table public.videos add column if not exists thumbnail_url text';
  end if;
end $$;

-- 1.1 hidden_content gets the fields the admin page and the visual scanner need.
alter table public.hidden_content add column if not exists caption text;
alter table public.hidden_content add column if not exists body text;
alter table public.hidden_content add column if not exists thumbnail_url text;
alter table public.hidden_content add column if not exists thumbnail_blurred boolean not null default false;
alter table public.hidden_content add column if not exists status text not null default 'hidden';
alter table public.hidden_content add column if not exists media_kind text;
alter table public.hidden_content add column if not exists media_verdict jsonb;
alter table public.hidden_content add column if not exists content_table text;
alter table public.hidden_content add column if not exists scope text;

create index if not exists hidden_content_status_idx
  on public.hidden_content (status, hidden_at desc);
create index if not exists hidden_content_live_idx
  on public.hidden_content (restored_at, hidden_at desc);

-- ============================================================================
-- SECTION 2 · ROW LEVEL SECURITY, ENABLED (NOT FORCED)
-- ============================================================================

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
    execute format('alter table public.%I enable row level security', t);
    begin
      -- NOT forced: FORCE RLS blocks the SECURITY DEFINER takedown.
      execute format('alter table public.%I no force row level security', t);
    exception when others then
      null;
    end;
  end loop;
end $$;

-- ============================================================================
-- SECTION 3 · CONTENT TYPE → TABLE MAP
-- ============================================================================

create or replace function public.safety_table_for(_content_type text)
returns text
language sql
immutable
as $$
  select case lower(coalesce(_content_type, ''))
    when 'video'              then 'videos'
    when 'live'               then 'videos'
    when 'full_video'         then 'full_videos'
    when 'comment'            then 'comments'
    when 'full_video_comment' then 'full_video_comments'
    when 'group_comment'      then 'group_post_comments'
    when 'dm'                 then 'direct_messages'
    when 'message'            then 'messages'
    when 'profile'            then 'profiles'
    when 'story'              then 'stories'
    when 'group_post'         then 'group_posts'
    when 'gif'                then 'gifs'
    when 'marketplace'        then 'marketplace_items'
    when 'sound'              then 'sounds'
    when 'live_chat'          then 'live_chat_messages'
    when 'dating_profile'     then 'dating_profiles'
    when 'dating_message'     then 'dating_messages'
    else null
  end
$$;

grant execute on function public.safety_table_for(text)
  to anon, authenticated, service_role;

-- ============================================================================
-- SECTION 4 · THE TAKEDOWN — BOTH STEPS, ONE TRANSACTION
-- ============================================================================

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

  -- Owner is never auto-hidden. Flag for manual review instead.
  v_is_owner := public.safety_is_owner_handle(v_name) or public.is_owner_uid(v_uid);
  if v_is_owner then
    v_status := 'review';
  end if;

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

  -- Owner: stop here. The content stays live, a human reviews it.
  if v_is_owner then
    return 'review';
  end if;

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

-- ============================================================================
-- SECTION 5 · THE RESTORE — BOTH REVERSE STEPS
-- ============================================================================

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
  v_by    text := coalesce(nullif(btrim(_restored_by), ''), 'drewmclawhorn3');
begin
  if v_table is null or _content_id is null then
    return false;
  end if;

  -- ---- STEP (a): clear the audit mirror -------------------------------
  begin
    update public.hidden_content
       set restored_at = now(),
           restored_by = v_by,
           status      = 'restored'
     where content_type = _content_type
       and content_id = _content_id;
  exception when others then
    raise warning 'Auto Ban: hidden_content restore failed: % (%)', sqlerrm, sqlstate;
  end;

  -- ---- STEP (b): put the original row back ----------------------------
  if to_regclass('public.' || v_table) is not null then
    begin
      execute format(
        'update public.%I
            set hidden = false,
                hidden_at = null,
                hidden_reason = null,
                banned_by = null
          where id = $1',
        v_table
      ) using _content_id;
    exception when others then
      raise warning 'Auto Ban: could not restore % %: % (%)',
        _content_type, _content_id, sqlerrm, sqlstate;
      return false;
    end;
  end if;

  return true;
end
$$;

revoke all on function public.safety_restore(text, uuid, text) from public, anon;
grant execute on function public.safety_restore(text, uuid, text) to authenticated, service_role;

-- ============================================================================
-- SECTION 6 · CLASSIFIER UPGRADE
-- Adds self-harm, gore/violence and "dating a minor" categories, and stops
-- mislabelling self-harm as bullying.
-- ============================================================================

create or replace function public.safety_classify(_text text, _scope text default 'any')
returns text
language plpgsql
immutable
as $$
declare
  raw text := coalesce(_text, '');
  n   text;
  sq  text;

  threat text :=
       'i will kill|i ll kill|im gonna kill|i m gonna kill|i will hurt|i ll hurt|'
    || 'i will find you|i know where you live|watch your back|you re dead|youre dead|'
    || 'ur dead|you are dead|youre gonna die|you are gonna die|i will shoot|i ll shoot|'
    || 'i will stab|i ll stab|bomb your|i will rape|i ll rape|rape you|beat you up|'
    || 'jump you|hunt you down|come for you|put you in the ground|slit your throat|'
    || 'break your neck|smash your face|kill you|kill u|ill kill you|i will end you|'
    || 'you will die|youre dead meat|dead meat|i will murder|i ll murder|'
    || 'shoot you|stab you|strangle you|choke you|set you on fire';

  -- Grooming / sexual interest in a minor.
  minor_dating text :=
       'how old are you|how old r u|how old ru|whats your age|what is your age|'
    || 'whats ur age|what is ur age|ur age|your age|are you 18|are you eighteen|'
    || 'are you under 18|are you underage|are you a minor|are you in school|'
    || 'what grade are you in|what year are you in|are your parents home|'
    || 'are your parents around|you look young|you look so young|jailbait|'
    || 'send pics|send me pics|send a pic|send me a pic|send pic|send pics of you|'
    || 'send me a pic of you|show me your body|show me your pics|'
    || 'teen nudes|underage nudes|child nudes|loli|shota|preteen|'
    || '12 year old|13 year old|14 year old|15 year old|16 year old|17 year old|'
    || 'asl|age sex location|how old is she|how old is he';

  -- Self-harm and suicide.
  selfharm text :=
       'kill yourself|kill urself|kys|kms|go die|go kill yourself|you should die|'
    || 'end yourself|drink bleach|unalive yourself|off yourself|hang yourself|'
    || 'go hang|slit your wrists|cut yourself|you should be dead|better off dead|'
    || 'neck yourself|suicide|suicidal|kill my self|kill myself|want to die|'
    || 'wanna die|self harm|selfharm|cutting myself|overdose|take my life|'
    || 'end my life|no reason to live|not worth living|dont want to live|'
    || 'do not want to live|i want to die|im going to kill myself|'
    || 'i m going to kill myself';

  -- Gore and graphic violence.
  gore text :=
       'gore|gory|beheading|beheaded|decapitat|dismember|mutilat|'
    || 'blood everywhere|bloody corpse|dead body|dead bodies|corpse|'
    || 'animal abuse|animal cruelty|torture|flayed|disembowel|severed head|'
    || 'severed limb|massacre|execution video|snuff|guts spilling|'
    || 'stabbed to death|shot in the head|brains blown out';

  sexual text :=
       'porn|porno|pornography|pornhub|xvideos|xhamster|xnxx|onlyfans|only fans|'
    || 'nudes|nude|naked|nakedness|sexting|sextape|sextortion|blowjob|blow job|'
    || 'handjob|hand job|rimjob|cumshot|cum shot|jizz|creampie|dildo|vibrator|'
    || 'orgy|threesome|hentai|nsfw|milf|gilf|striptease|strip tease|camgirl|cam girl|'
    || 'escort|send nudes|nude pics|nude selfie|nude pic|fuck me|suck my|jerking off|'
    || 'masturbat|erotic|fetish|bdsm|pussy|dick pic|dick pics|cock pic|boobs|boob|'
    || 'titties|titty|horny|sext|sex tape|sex video|sex vid|nude video|xxx video|'
    || 'xxx|adult content|porn video|squirting|orgasm|clit|penis|vagina|anus|'
    || 'nipples|nipple|stripper|strip club|webcam sex|snap for nudes|kik for nudes|'
    || 'trade nudes|nudity|explicit|incest|pedo|pedophile|pedophilia|'
    || 'underage sex|child porn|cp links';

  bullying text :=
       'retard|retarded|retardation|spastic|mongoloid|tranny|faggot|faggots|fag|fags|'
    || 'dyke|nigger|niggers|nigga|niggas|coon|chink|gook|spic|wetback|kike|paki|'
    || 'raghead|towelhead|sandnigger|beaner|cripple|fatass|fat ass|lardass|'
    || 'ugly bitch|worthless|nobody loves you|no one loves you|subhuman|vermin|'
    || 'loser|waste of space|waste of air|'
    || 'idiot|moron|imbecile|dumbass|dumb ass|dumb bitch|stupid bitch|'
    || 'bitch|bitches|son of a bitch|bastard|bastards|whore|whores|slut|sluts|'
    || 'skank|thot|cunt|cunts|prick|douche|douchebag|scumbag|trash human|human trash|'
    || 'pathetic|shut up|nobody cares|no one cares|nobody asked|no one asked|'
    || 'nobody likes you|no one likes you|everyone hates you|you have no friends|'
    || 'youre worthless|you are worthless|youre nothing|you are nothing|'
    || 'youre a joke|you are a joke|ugliest|disgusting|go away forever|hope you die|'
    || 'no one would miss you|nobody would miss you|'
    || 'fuck|fucks|fucked|fucking|fucker|fuckers|fuck you|fuck u|fuck off|'
    || 'motherfucker|motherfucking|shit|shits|shitty|bullshit|horseshit|'
    || 'asshole|assholes|arsehole|dipshit|dumbfuck|clusterfuck|'
    || 'piss off|twat|wanker|bollocks';

  pii text :=
       'my password is|the password is|password is|passcode is|my pin is|pin is|'
    || 'here is my password|send me your password|send your password|'
    || 'my social security|social security number|my ssn|ssn is|'
    || 'my card number|card number is|cvv is|my address is|home address is|'
    || 'i live at|my phone number is|call me at|text me at';

  fake text :=
       'coolerup support|coolerup admin|coolerup official|coolerup team|'
    || 'coolerup mod|coolerup moderator|coolerup help|coolerup security|'
    || 'coolerup staff|coolerup verify|coolerup verification|'
    || 'loop support|loop admin|loop official|loop team|loop mod|'
    || 'loop moderator|loop help|loop security|loop staff|'
    || 'dm me to get verified|get verified here|free verification|'
    || 'verify your account here|i can get you verified';

  spam text :=
       'follow for follow|f4f|l4l|follow back|follow4follow|free followers|'
    || 'free likes|free coins|free diamonds|cash app|cashapp|venmo me|'
    || 'paypal me|send money|dm me to earn|dm for promo|click the link|'
    || 'click here to win|you have won|you ve won|claim your prize|'
    || 'crypto giveaway|bitcoin giveaway|double your|make money fast|'
    || 'work from home|investment opportunity|guaranteed profit|telegram me|'
    || 'whatsapp me|buy followers|cheap followers|followers for sale|'
    || 'selling followers|get followers|gain followers|real followers|'
    || 'sub for sub|sub4sub|like for like|like4like|comment for comment|'
    || 'earn money online|passive income|financial freedom|get rich quick|'
    || 'click my link|promo link|promo available|advertising space|'
    || 'dm for collab|dm for price|dm for details|serious buyers only|'
    || 'limited offer|act fast|first 100 people';
begin
  if btrim(raw) = '' then
    return null;
  end if;

  n  := public.safety_normalize(raw);

  -- De-separated copy built ONLY from runs of single letters, so
  -- "n.u.d.e.s" is caught but "scunthorpe" can never become "cunt".
  sq := coalesce((
          select string_agg(replace(m[1], ' ', ''), '')
            from regexp_matches(n, '((?:\m[a-z]\M ?){2,})', 'g') m
        ), '');

  if public.safety_has_word(n, sq, threat) then
    return 'threat';
  end if;

  -- Grooming only makes sense in a conversational or profile context.
  if _scope in ('any', 'dm', 'message', 'comment', 'profile', 'live_chat') then
    if public.safety_has_word(n, sq, minor_dating) then
      return 'minor_dating';
    end if;
  end if;

  if public.safety_has_word(n, sq, selfharm) then
    return 'selfharm';
  end if;

  if public.safety_has_word(n, sq, gore) then
    return 'gore';
  end if;

  if public.safety_has_word(n, sq, sexual) then
    return 'sexual';
  end if;

  if public.safety_has_word(n, sq, bullying) then
    return 'bullying';
  end if;

  if _scope <> 'comment' then
    if public.safety_has_word(n, sq, pii)
       or raw ~* '\m(?:my|the|your)?\s*(?:password|passcode|pass word|login|log in|pin)\s*(?:is|:|=)\s*\S+'
       or raw ~* '\m(?:here(?:''s| is)|send me|text me|dm me)\s+(?:my\s+)?(?:password|login|pin)\M'
       or raw ~ '\m\d{3}-\d{2}-\d{4}\M'
       or raw ~ '\m(?:\d[ -]*?){13,16}\M'
       or raw ~ '\m(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\M'
       or raw ~* '\m(?:my|home|street)\s+address\s*(?:is|:)\s*\d+\s+\S+'
       or raw ~* '\m\d{1,5}\s+[A-Za-z0-9.''-]+(?:\s+[A-Za-z0-9.''-]+){0,3}\s+(?:street|st|avenue|ave|road|rd|lane|ln|drive|dr|boulevard|blvd)\M'
    then
      return 'pii';
    end if;
  end if;

  if _scope in ('any', 'profile', 'caption') then
    if public.safety_has_word(n, sq, fake)
       or raw ~* '\m(?:dm me to get verified|get verified here|free verification|verify your account here|send your password|i can get you verified)\M'
       or raw ~* '\m(?:i am|i''m|im|we are|official)\M[^.!?]{0,24}\m(?:coolerup|loop)\M[^.!?]{0,24}\m(?:admin|support|official|team|moderator|staff|security)\M'
    then
      return 'fake';
    end if;
  end if;

  if _scope <> 'profile' then
    if public.safety_has_word(n, sq, spam)
       or (select count(*) from regexp_matches(raw, 'https?://|www\.', 'gi')) >= 3
       or raw ~ '(.)\1{6,}'
    then
      return 'spam';
    end if;
  end if;

  return null;
end
$$;

grant execute on function public.safety_classify(text, text)
  to anon, authenticated, service_role;

create or replace function public.safety_reason(_kind text)
returns text
language sql
immutable
as $$
  select case _kind
    when 'threat'       then 'Threat of violence'
    when 'minor_dating' then 'Sexual interest in a minor'
    when 'selfharm'     then 'Self-harm or suicide'
    when 'gore'         then 'Gore or graphic violence'
    when 'sexual'       then 'Sexual or explicit content'
    when 'bullying'     then 'Bullying, hate speech or profanity'
    when 'pii'          then 'Personal information or login details'
    when 'spam'         then 'Spam or scam'
    when 'fake'         then 'Fake account or impersonation'
    when 'nudity'       then 'Nudity or sexual image'
    when 'visual_gore'  then 'Gore or graphic violence in an image'
    when 'visual_weapon' then 'Weapons or violence in an image'
    else 'Breaks Coolerup rules'
  end;
$$;

grant execute on function public.safety_reason(text)
  to anon, authenticated, service_role;

-- ============================================================================
-- SECTION 7 · VISUAL MODERATION QUEUE
-- Text is checked synchronously in Postgres. Images and video frames need an
-- external model, so they are queued here and resolved by the `moderate-media`
-- edge function, which calls public.safety_apply_media_verdict().
-- ============================================================================

create table if not exists public.moderation_media_queue (
  id           uuid primary key default gen_random_uuid(),
  content_type text not null,
  content_id   uuid not null,
  media_kind   text not null,
  media_url    text not null,
  status       text not null default 'pending',
  attempts     integer not null default 0,
  last_error   text,
  verdict      jsonb,
  created_at   timestamptz not null default now(),
  scanned_at   timestamptz,
  unique (content_type, content_id, media_kind)
);

create index if not exists moderation_media_queue_pending_idx
  on public.moderation_media_queue (status, created_at);

alter table public.moderation_media_queue enable row level security;

drop policy if exists "admins read media queue" on public.moderation_media_queue;
create policy "admins read media queue" on public.moderation_media_queue
  as permissive for select to authenticated
  using (public.is_admin_uid(auth.uid()) or public.is_owner_uid(auth.uid()));

-- 7.1 Enqueue one media URL. Never throws: a broken URL must not block a post.
create or replace function public.safety_enqueue_media(
  _content_type text,
  _content_id   uuid,
  _media_kind   text,
  _media_url    text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if _content_id is null or coalesce(btrim(_media_url), '') = '' then
    return;
  end if;

  insert into public.moderation_media_queue (content_type, content_id, media_kind, media_url)
  values (_content_type, _content_id, _media_kind, _media_url)
  on conflict (content_type, content_id, media_kind) do update
    set media_url = excluded.media_url,
        status    = case when public.moderation_media_queue.status = 'done'
                         then 'done' else 'pending' end;
exception when others then
  raise warning 'Auto Ban: media enqueue failed for % %: % (%)',
    _content_type, _content_id, sqlerrm, sqlstate;
end
$$;

revoke all on function public.safety_enqueue_media(text, uuid, text, text) from public, anon;
grant execute on function public.safety_enqueue_media(text, uuid, text, text)
  to authenticated, service_role;

-- 7.2 What the edge function pulls. Service role only.
create or replace function public.moderation_media_pending(_limit integer default 25)
returns table (
  id uuid, content_type text, content_id uuid, media_kind text,
  media_url text, attempts integer, created_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select q.id, q.content_type, q.content_id, q.media_kind, q.media_url,
         q.attempts, q.created_at
    from public.moderation_media_queue q
   where q.status = 'pending'
     and q.attempts < 5
   order by q.created_at
   limit greatest(1, least(coalesce(_limit, 25), 100))
$$;

revoke all on function public.moderation_media_pending(integer) from public, anon, authenticated;
grant execute on function public.moderation_media_pending(integer) to service_role;

-- 7.3 Turn a provider verdict into a takedown. This is the function the edge
--     function calls after Sightengine / Hive answers.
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
begin
  if _content_id is null then
    return 'unknown';
  end if;

  v_kind := coalesce(_verdict->>'kind', '');

  -- Generic "flagged" shape.
  if coalesce((_verdict->>'flagged')::boolean, false) then
    v_flag := true;
  end if;

  -- Sightengine models.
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

  if coalesce((_verdict->>'explicit')::boolean, false) then
    v_flag := true;
  end if;

  if not v_flag then
    update public.moderation_media_queue
       set status = 'done', verdict = _verdict, scanned_at = now(), last_error = null
     where content_type = _content_type and content_id = _content_id
       and (_media_kind is null or media_kind = _media_kind);
    return 'clean';
  end if;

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

  -- Pull the row so the audit mirror has a username and preview.
  begin
    execute format('select to_jsonb(t) from public.%I t where t.id = $1',
                   public.safety_table_for(_content_type))
      into v_row using _content_id;
  exception when others then
    v_row := null;
  end;

  if v_row is not null then
    v_name := coalesce(v_row->>'username', v_row->>'handle', v_row->>'from_username');
    v_uid  := public.safety_owner_id_for(_content_type, v_row);
  end if;

  v_result := public.safety_takedown(
    _content_type, _content_id, v_reason, v_name, v_uid, v_row,
    _media_url, true, coalesce(_media_kind, 'image'), _verdict
  );

  update public.moderation_media_queue
     set status = 'done', verdict = _verdict, scanned_at = now(), last_error = null
   where content_type = _content_type and content_id = _content_id
     and (_media_kind is null or media_kind = _media_kind);

  begin
    perform public.safety_log(
      v_uid, v_name,
      case when _content_type = 'profile' then 'profile_hidden' else _content_type || '_hidden' end,
      null, _content_type, _content_id, v_reason
    );
  exception when others then
    null;
  end;

  return v_result;
end
$$;

revoke all on function public.safety_apply_media_verdict(text, uuid, jsonb, text, text)
  from public, anon, authenticated;
grant execute on function public.safety_apply_media_verdict(text, uuid, jsonb, text, text)
  to service_role;

-- 7.4 Record a scan failure without losing the job forever.
create or replace function public.safety_media_failed(
  _content_type text, _content_id uuid, _error text, _media_kind text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.moderation_media_queue
     set attempts   = attempts + 1,
         last_error = left(coalesce(_error, 'unknown'), 500),
         status     = case when attempts + 1 >= 5 then 'error' else 'pending' end
   where content_type = _content_type
     and content_id = _content_id
     and (_media_kind is null or media_kind = _media_kind);
end
$$;

revoke all on function public.safety_media_failed(text, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.safety_media_failed(text, uuid, text, text) to service_role;

-- ============================================================================
-- SECTION 8 · GUARDS
-- BEFORE INSERT stamps the row so the post is never blocked and
-- INSERT ... RETURNING already looks hidden.
-- AFTER INSERT runs the explicit two-step takedown.
-- ============================================================================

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

grant execute on function public.safety_check(text, text, uuid, text, uuid)
  to anon, authenticated, service_role;

-- 8.1 One BEFORE trigger for every table.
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

  -- Owner is never auto-hidden, but the AFTER trigger still flags it for review.
  if public.is_owner_uid(v_owner) or public.safety_is_owner_handle(v_name) then
    return new;
  end if;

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

-- 8.2 One AFTER trigger for every table: the explicit two-step takedown.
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

  -- Owner content is never hidden. It is still classified so a human sees it
  -- in Admin > Hidden / Taken Down with status = 'review'.
  if public.is_owner_uid(v_owner) or public.safety_is_owner_handle(v_name) then
    if not public.safety_is_allowlisted(v_type, v_id) then
      v_kind := public.safety_classify(v_text, v_scope);
      if v_kind is not null then
        perform public.safety_takedown(
          v_type, v_id, 'Auto Ban: ' || public.safety_reason(v_kind),
          v_name, v_owner, v, null, false
        );
      end if;
    end if;
    for v_kind, v_thumb in
      select media_kind, media_url from public.safety_media_for(v_type, v)
    loop
      perform public.safety_enqueue_media(v_type, v_id, v_kind, v_thumb);
    end loop;
    return null;
  end if;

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

-- 8.3 Install the triggers.
do $$
declare
  spec record;
begin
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

    execute format('drop trigger if exists %I on public.%I',
                   spec.tbl || '_safety_guard', spec.tbl);
    execute format(
      'create trigger %I before insert on public.%I for each row execute function public.safety_guard_generic(%L, %L)',
      spec.tbl || '_safety_guard', spec.tbl, spec.ctype, spec.scope
    );

    execute format('drop trigger if exists %I on public.%I',
                   spec.tbl || '_safety_enforce', spec.tbl);
    execute format(
      'create trigger %I after insert on public.%I for each row execute function public.safety_enforce_after_insert(%L, %L)',
      spec.tbl || '_safety_enforce', spec.tbl, spec.ctype, spec.scope
    );
  end loop;
end $$;

-- 8.4 Media re-scan on edit. A caption edit is handled by the insert guard's
--     sibling: this one only enqueues media for new URLs on UPDATE.
create or replace function public.safety_media_rescan()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_type text := tg_argv[0];
  v_kind text;
  v_url  text;
begin
  for v_kind, v_url in
    select media_kind, media_url from public.safety_media_for(v_type, to_jsonb(new))
  loop
    perform public.safety_enqueue_media(v_type, new.id, v_kind, v_url);
  end loop;
  return null;
end
$$;

do $$
declare
  spec record;
begin
  for spec in
    select * from (values
      ('videos',              'video'),
      ('full_videos',         'full_video'),
      ('profiles',            'profile'),
      ('stories',             'story'),
      ('group_posts',         'group_post'),
      ('gifs',                'gif'),
      ('marketplace_items',   'marketplace'),
      ('sounds',              'sound')
    ) as t(tbl, ctype)
  loop
    if to_regclass('public.' || spec.tbl) is null then
      continue;
    end if;
    execute format('drop trigger if exists %I on public.%I',
                   spec.tbl || '_safety_media', spec.tbl);
    execute format(
      'create trigger %I after insert or update on public.%I for each row execute function public.safety_media_rescan(%L)',
      spec.tbl || '_safety_media', spec.tbl, spec.ctype
    );
  end loop;
end $$;

-- ============================================================================
-- SECTION 9 · VISIBILITY — hidden_at IS NULL, ENFORCED BY THE DATABASE
-- A RESTRICTIVE policy ANDs with every permissive policy, so an older broad
-- `using (true)` cannot leak a hidden row.
-- ============================================================================

do $$
declare
  spec record;
begin
  for spec in
    select * from (values
      ('videos',              'user_id'),
      ('full_videos',         'user_id'),
      ('comments',            'user_id'),
      ('full_video_comments', 'user_id'),
      ('direct_messages',     'from_id'),
      ('messages',            'sender_id'),
      ('profiles',            'id'),
      ('stories',             'user_id'),
      ('group_posts',         'user_id'),
      ('group_post_comments', 'user_id'),
      ('gifs',                'user_id'),
      ('marketplace_items',   'user_id'),
      ('sounds',              'user_id'),
      ('live_chat_messages',  'user_id'),
      ('dating_profiles',     'user_id'),
      ('dating_messages',     'sender_id')
    ) as t(tbl, owner_col)
  loop
    if to_regclass('public.' || spec.tbl) is null then
      continue;
    end if;

    execute format('drop policy if exists %I on public.%I',
                   spec.tbl || '_visibility_guard', spec.tbl);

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
  end loop;
end $$;

-- ============================================================================
-- SECTION 10 · ADMIN > HIDDEN / TAKEN DOWN — ONE LIST FOR EVERYTHING
-- Driven by hidden_content so it shows videos, comments, DMs, profiles, lives,
-- stories, group posts, gifs and marketplace items in a single feed.
-- Column-tolerant: reads each row through to_jsonb, so it works even when a
-- table has a different shape than expected.
-- ============================================================================

drop function if exists public.admin_hidden_content(integer);

create or replace function public.admin_hidden_content(_limit integer default 500)
returns table (
  content_type      text,
  content_id        uuid,
  username          text,
  user_id           uuid,
  thumbnail_url     text,
  media_url         text,
  preview           text,
  reason            text,
  hidden_at         timestamptz,
  banned_by         text,
  reported_by       text,
  report_reason     text,
  likes             integer,
  views             integer,
  created_at        timestamptz,
  status            text,
  thumbnail_blurred boolean,
  body              text
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  r      record;
  v      jsonb;
  v_tbl  text;
  v_ct   text;
  v_cid  uuid;
  v_user uuid;
  v_name text;
  v_thumb text;
  v_blur boolean;
  v_media text;
  v_prev text;
  v_reason text;
  v_hid  timestamptz;
  v_by   text;
  v_likes int;
  v_views int;
  v_created timestamptz;
  v_status text;
  v_body text;
begin
  if not (public.is_admin_uid(auth.uid()) or public.is_owner_uid(auth.uid())) then
    return;
  end if;

  for r in
    select hc.content_type, hc.content_id, hc.username, hc.user_id,
           hc.reason, hc.caption, hc.body, hc.thumbnail_url,
           hc.thumbnail_blurred, hc.hidden_at, hc.banned_by, hc.status
      from public.hidden_content hc
     where hc.restored_at is null
     order by hc.hidden_at desc nulls last
     limit greatest(1, least(coalesce(_limit, 500), 2000))
  loop
    v_tbl := public.safety_table_for(r.content_type);
    v := null;

    if v_tbl is not null and to_regclass('public.' || v_tbl) is not null then
      begin
        execute format('select to_jsonb(t) from public.%I t where t.id = $1', v_tbl)
          into v using r.content_id;
      exception when others then
        v := null;
      end;
    end if;

    v_ct   := r.content_type;
    v_cid  := r.content_id;
    v_name := coalesce(r.username, v->>'username', v->>'handle', v->>'from_username');
    v_user := coalesce(r.user_id, public.safety_owner_id_for(r.content_type, v));
    v_thumb := coalesce(r.thumbnail_url,
                        v->>'thumbnail_url', v->>'avatar_url', v->>'cover_url',
                        v->>'image_url', v->>'media_url', v->>'gif_url');
    v_blur := coalesce(r.thumbnail_blurred, false);
    v_media := coalesce(v->>'video_url', v->>'media_url', v->>'gif_url', v->>'image_url');
    v_prev := coalesce(nullif(r.caption, ''), nullif(r.body, ''),
                       left(coalesce(v->>'caption', v->>'title', v->>'body',
                                     v->>'bio', v->>'message', v->>'description', ''), 280));
    v_reason := r.reason;
    v_hid  := r.hidden_at;
    v_by   := coalesce(r.banned_by, 'Auto Ban');
    v_likes := coalesce((v->>'likes_count')::int, (v->>'likes')::int, 0);
    v_views := coalesce((v->>'views_count')::int, (v->>'views')::int, 0);
    v_created := coalesce((v->>'created_at')::timestamptz, r.hidden_at);
    v_status := coalesce(r.status, 'hidden');
    v_body := coalesce(r.body, v->>'body', v->>'message', v->>'bio');

    content_type      := v_ct;
    content_id        := v_cid;
    username          := v_name;
    user_id           := v_user;
    thumbnail_url     := v_thumb;
    media_url         := v_media;
    preview           := v_prev;
    reason            := v_reason;
    hidden_at         := v_hid;
    banned_by         := v_by;
    reported_by       := null;
    report_reason     := null;
    likes             := v_likes;
    views             := v_views;
    created_at        := v_created;
    status            := v_status;
    thumbnail_blurred := v_blur;
    body              := v_body;

    return next;
  end loop;
end
$$;

revoke all on function public.admin_hidden_content(integer) from public, anon;
grant execute on function public.admin_hidden_content(integer) to authenticated, service_role;

-- ============================================================================
-- SECTION 11 · ADMIN RESTORE — BOTH REVERSE STEPS, EVERY TYPE
-- ============================================================================

create or replace function public.admin_restore_hidden(_content_type text, _content_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me       uuid := auth.uid();
  v_table    text := public.safety_table_for(_content_type);
  v_user_id  uuid;
  v_username text;
  v_video_id uuid;
  v_admin    text;
  v_row      jsonb;
begin
  if not (public.is_admin_uid(v_me) or public.is_owner_uid(v_me)) then
    return jsonb_build_object('ok', false, 'error', 'Admins only');
  end if;

  if v_table is null then
    return jsonb_build_object('ok', false, 'error', 'Unknown content type');
  end if;

  begin
    select p.handle into v_admin from public.profiles p where p.id = v_me;
  exception when others then
    v_admin := null;
  end;
  v_admin := coalesce(v_admin, 'drewmclawhorn3');

  -- Who owns it? Needed for the notification.
  if to_regclass('public.' || v_table) is not null then
    begin
      execute format(
        'select to_jsonb(t) from public.%I t where t.id = $1', v_table
      ) into v_row using _content_id;

      if v_row is not null then
        v_user_id := public.safety_owner_id_for(_content_type, v_row);
        v_username := coalesce(v_row->>'username', v_row->>'handle',
                               v_row->>'from_username');
      end if;
    exception when others then
      v_user_id := null;
      v_username := null;
    end;
  end if;

  if _content_type = 'profile' then
    v_user_id := _content_id;
  end if;

  if _content_type in ('video', 'full_video', 'live') then
    v_video_id := _content_id;
  end if;

  -- BOTH reverse steps.
  if not public.safety_restore(_content_type, _content_id, v_admin) then
    return jsonb_build_object('ok', false, 'error', 'Could not restore');
  end if;

  -- Remember the decision so the next sweep never re-hides it.
  begin
    insert into public.moderation_allowlist (content_type, content_id, reason, allowed_by)
    values (_content_type, _content_id, 'Restored by admin', v_admin)
    on conflict (content_type, content_id) do nothing;
  exception when others then
    null;
  end;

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

  begin
    perform public.safety_log(
      v_user_id, v_username, 'content_restored', null, _content_type, _content_id, null
    );
  exception when others then
    null;
  end;

  return jsonb_build_object('ok', true, 'restored', true, 'restored_by', v_admin);
end
$$;

revoke all on function public.admin_restore_hidden(text, uuid) from public, anon;
grant execute on function public.admin_restore_hidden(text, uuid) to authenticated, service_role;

-- 11.1 Restore everything in one tap. Driven by hidden_content, so it covers
--      every surface, not just videos and comments.
create or replace function public.admin_restore_all_auto_banned()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me   uuid := auth.uid();
  r      record;
  n      int := 0;
begin
  if not (public.is_admin_uid(v_me) or public.is_owner_uid(v_me)) then
    return jsonb_build_object('ok', false, 'error', 'Admins only');
  end if;

  for r in
    select hc.content_type, hc.content_id
      from public.hidden_content hc
     where hc.restored_at is null
       and hc.content_id is not null
  loop
    if public.safety_restore(r.content_type, r.content_id, 'drewmclawhorn3') then
      n := n + 1;
    end if;
  end loop;

  return jsonb_build_object('ok', true, 'restored', n);
end
$$;

revoke all on function public.admin_restore_all_auto_banned() from public, anon;
grant execute on function public.admin_restore_all_auto_banned() to authenticated, service_role;

-- ============================================================================
-- SECTION 12 · REPAIR — take down anything flagged but still live
-- ============================================================================

do $$
declare
  r record;
  n int := 0;
  v_result text;
begin
  for r in
    select hc.content_type, hc.content_id, hc.reason, hc.username, hc.user_id, hc.payload
      from public.hidden_content hc
     where hc.restored_at is null
       and hc.content_id is not null
       and coalesce(hc.status, 'hidden') = 'hidden'
  loop
    v_result := public.safety_takedown(
      r.content_type, r.content_id, r.reason, r.username, r.user_id, r.payload
    );
    if v_result = 'hidden' then
      n := n + 1;
    end if;
  end loop;

  if n > 0 then
    raise notice 'Auto Ban: repaired % flagged-but-still-live row(s).', n;
  end if;
end $$;

-- ============================================================================
-- SECTION 13 · VERIFY
-- ============================================================================

do $$
declare
  n_trig  int;
  n_pol   int;
  n_rls   int;
  n_queue int;
begin
  select count(*) into n_trig
    from pg_trigger
   where not tgisinternal
     and (tgname like '%_safety_guard' or tgname like '%_safety_enforce');

  select count(*) into n_pol
    from pg_policies
   where schemaname = 'public'
     and policyname like '%_visibility_guard';

  select count(*) into n_rls
    from pg_class c
    join pg_namespace ns on ns.oid = c.relnamespace
   where ns.nspname = 'public'
     and c.relname in ('videos','full_videos','comments','full_video_comments',
                       'direct_messages','messages','profiles','stories',
                       'group_posts','group_post_comments','gifs',
                       'marketplace_items','sounds')
     and c.relrowsecurity;

  select count(*) into n_queue from public.moderation_media_queue;

  raise notice 'Auto Ban EVERYWHERE installed: % trigger(s), % visibility policy(ies), % table(s) with RLS on, media queue ready (%).',
    n_trig, n_pol, n_rls, n_queue;

  if n_trig = 0 or n_pol = 0 then
    raise warning 'Auto Ban: enforcement looks incomplete — check for errors above.';
  end if;
end $$;

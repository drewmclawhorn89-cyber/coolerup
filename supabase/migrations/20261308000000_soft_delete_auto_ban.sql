-- ===========================================================================
-- COOLERUP · AUTO BAN → SOFT-DELETE + RESTORE
-- Paste this ENTIRE file into the Supabase SQL Editor and press Run.
--
-- This is the self-contained build. It creates every helper it needs, so it
-- does not depend on functions that earlier migrations dropped.
--
-- Nothing is ever hard-deleted. A takedown sets:
--     hidden = true
--     hidden_at = now()
--     hidden_reason = 'Auto Ban: <reason>'
--     banned_by = 'Auto Ban'
-- The row stays in the database. Likes, views, follows and comments survive.
--
-- Admin > Hidden / Taken Down lists everything and can Restore it.
--
-- Idempotent: safe to run as many times as you like.
-- ===========================================================================

create extension if not exists pgcrypto;

-- ===========================================================================
-- SECTION 0 · BOOTSTRAP
--
-- 20261227000000_remove_auto_bans.sql dropped the classifier and the strike
-- machinery. Everything below is recreated from scratch so this file stands
-- on its own. Nothing here deletes data.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 0.1 Admin check with no dependency on the app_role enum
-- ---------------------------------------------------------------------------

create or replace function public.is_admin_uid(_uid uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  ok boolean := false;
begin
  if _uid is null then
    return false;
  end if;

  -- Preferred: the real user_roles table, when it exists.
  if to_regclass('public.user_roles') is not null then
    begin
      execute 'select exists (select 1 from public.user_roles
                               where user_id = $1
                                 and role::text in (''admin'',''owner'',''moderator''))'
        into ok
        using _uid;
    exception when others then
      ok := false;
    end;
  end if;

  return coalesce(ok, false);
end
$$;

grant execute on function public.is_admin_uid(uuid) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 0.2 Handle helpers
-- ---------------------------------------------------------------------------

create or replace function public.norm_handle(_handle text)
returns text
language sql
immutable
as $$
  select lower(regexp_replace(btrim(coalesce(_handle, '')), '^@+', ''))
$$;

create or replace function public.is_owner_uid(_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.profiles p
     where p.id = _uid
       and public.norm_handle(p.handle) = 'drewmclawhorn3'
  );
$$;

grant execute on function public.is_owner_uid(uuid) to anon, authenticated, service_role;

create or replace function public.safety_bot_uid()
returns uuid
language sql
immutable
as $$
  select '00000000-0000-4000-8000-0000000005af'::uuid;
$$;

create or replace function public.identity_hash(_value text)
returns text
language sql
immutable
as $$
  select md5(lower(btrim(coalesce(_value, ''))))
$$;

-- ---------------------------------------------------------------------------
-- 0.3 Moderation tables (created only if they are missing)
-- ---------------------------------------------------------------------------

create table if not exists public.user_strikes (
  user_id uuid primary key,
  username text not null,
  strike_count integer not null default 0,
  last_reason text,
  last_kind text,
  last_content_type text,
  last_content_id uuid,
  muted_until timestamptz,
  banned_at timestamptz,
  is_permanent boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.user_strikes add column if not exists ban_count integer not null default 0;
alter table public.user_strikes add column if not exists ban_until timestamptz;

create table if not exists public.banned_users (
  id uuid primary key default gen_random_uuid(),
  username text unique not null,
  reason text,
  banned_by text,
  banned_at timestamptz not null default now(),
  expires_at timestamptz,
  is_permanent boolean not null default false
);

alter table public.banned_users add column if not exists user_id uuid;
alter table public.banned_users add column if not exists kind text;
alter table public.banned_users add column if not exists auto boolean not null default false;

create table if not exists public.identity_bans (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  value_hash text not null,
  value_hint text,
  reason text,
  banned_user_id uuid,
  banned_username text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (kind, value_hash)
);

create table if not exists public.user_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  device_id text not null,
  created_at timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  unique (user_id, device_id)
);

create table if not exists public.moderation_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid,
  username text,
  action text not null,
  reason text,
  report_count integer,
  window_hours integer,
  is_permanent boolean not null default false,
  expires_at timestamptz,
  auto boolean not null default true,
  actor text,
  created_at timestamptz not null default now()
);

alter table public.moderation_log add column if not exists actor_id uuid;
alter table public.moderation_log add column if not exists kind text;
alter table public.moderation_log add column if not exists content_type text;
alter table public.moderation_log add column if not exists content_id uuid;
alter table public.moderation_log add column if not exists content_excerpt text;
alter table public.moderation_log add column if not exists strike_count integer;

-- A live moderation_log may have been created without a default on id.
do $$ begin
  alter table public.moderation_log alter column id set default gen_random_uuid();
exception when others then null; end $$;

-- ---------------------------------------------------------------------------
-- 0.4 The classifier
-- ---------------------------------------------------------------------------

/**
 * Fold leetspeak and punctuation so `p0rn`, `p.o.r.n` and `PORN` all match.
 */
create or replace function public.safety_normalize(_text text)
returns text
language sql
immutable
as $$
  select ' ' || btrim(
           regexp_replace(
             regexp_replace(
               regexp_replace(
                 regexp_replace(
                   regexp_replace(
                     regexp_replace(lower(coalesce(_text, '')), '[0@]', 'o', 'g'),
                   '[1!|]', 'i', 'g'),
                 '3', 'e', 'g'),
               '4', 'a', 'g'),
             '[5$]', 's', 'g'),
           '[^a-z ]', ' ', 'g')
         ) || ' ';
$$;

/**
 * Return the violation kind for a piece of text, or null when it is clean.
 * Kinds, most serious first: threat, sexual, bullying, pii, fake, spam.
 */
create or replace function public.safety_classify(_text text, _scope text default 'any')
returns text
language plpgsql
immutable
as $$
declare
  n text;
  raw text := coalesce(_text, '');
begin
  if btrim(raw) = '' then
    return null;
  end if;
  n := public.safety_normalize(raw);

  -- Threats of violence.
  if n ~ (' (i will kill|i ll kill|im gonna kill|i m gonna kill|i will hurt|i ll hurt|'
       || 'i will find you|i know where you live|watch your back|you re dead|youre dead|'
       || 'ur dead|you are dead|i will shoot|i ll shoot|i will stab|i ll stab|'
       || 'bomb your|i will rape|i ll rape|rape you|beat you up|jump you|'
       || 'hunt you down|come for you|put you in the ground|slit your throat|'
       || 'break your neck|smash your face) ') then
    return 'threat';
  end if;

  -- Explicit sexual content.
  if n ~ (' (porn|porno|pornhub|xvideos|xhamster|onlyfans|only fans|nudes|naked|'
       || 'sexting|sextape|blowjob|handjob|rimjob|cumshot|jizz|creampie|dildo|'
       || 'vibrator|orgy|threesome|hentai|nsfw|milf|striptease|strip tease|camgirl|'
       || 'escort|send nudes|nude pics|nude selfie|fuck me|suck my|jerking off|'
       || 'masturbat|erotic|fetish|bdsm|pussy|dick pic|dick pics|cock pic|boobs|'
       || 'titties|horny|sext|sex tape|sex video|sex vid|nude video|xxx video|'
       || 'adult content|porn video|squirting|orgasm|clit|penis|vagina|anus|'
       || 'nipples|stripper|strip club|webcam sex|snap for nudes|kik for nudes|'
       || 'trade nudes) ') then
    return 'sexual';
  end if;

  -- Bullying, hate and dehumanising language.
  if n ~ (' (retard|retarded|spastic|mongoloid|tranny|faggot|fag|dyke|nigger|nigga|'
       || 'coon|chink|gook|spic|wetback|kike|paki|raghead|towelhead|sandnigger|'
       || 'beaner|cripple|fatass|fat ass|lardass|ugly bitch|worthless|kill yourself|'
       || 'kys|go die|nobody loves you|no one loves you|you should die|subhuman|'
       || 'vermin|freak|loser|waste of space|waste of air|kill urself|end yourself|'
       || 'drink bleach|idiot|moron|imbecile|dumbass|dumb ass|dumb bitch|'
       || 'stupid bitch|bitch|bitches|son of a bitch|bastard|whore|whores|slut|'
       || 'sluts|skank|thot|cunt|prick|douche|douchebag|scumbag|trash human|'
       || 'human trash|pathetic|shut up|nobody cares|no one cares|nobody asked|'
       || 'no one asked|nobody likes you|no one likes you|everyone hates you|'
       || 'you have no friends|youre worthless|you are worthless|youre nothing|'
       || 'you are nothing|youre a joke|you are a joke|ugliest|disgusting|'
       || 'go away forever|hope you die|unalive yourself|off yourself|hang yourself|'
       || 'go hang|slit your wrists|cut yourself|you should be dead|better off dead|'
       || 'no one would miss you|nobody would miss you|neck yourself) ') then
    return 'bullying';
  end if;

  -- Passwords, card numbers, SSNs, phone numbers, home addresses.
  if _scope <> 'comment' then
    if raw ~* '\m(?:my|the|your)?\s*(?:password|passcode|pass word|login|log in|pin)\s*(?:is|:|=)\s*\S+'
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

  -- Fake accounts / impersonation.
  if _scope in ('any', 'profile') then
    if n ~ (' (coolerup support|coolerup admin|coolerup official|coolerup team|'
         || 'coolerup mod|coolerup moderator|coolerup help|coolerup security|'
         || 'coolerup staff|coolerup verify|coolerup verification|'
         || 'loop support|loop admin|loop official|loop team|loop mod|'
         || 'loop moderator|loop help|loop security|loop staff) ')
       or raw ~* '\m(?:dm me to get verified|get verified here|free verification|verify your account here|send your password|i can get you verified)\M'
       or raw ~* '\m(?:i am|i''m|im|we are|official)\M[^.!?]{0,24}\m(?:coolerup|loop)\M[^.!?]{0,24}\m(?:admin|support|official|team|moderator|staff|security)\M'
    then
      return 'fake';
    end if;
  end if;

  -- Spam and scams.
  if _scope <> 'profile' then
    if n ~ (' (follow for follow|f4f|l4l|follow back|follow4follow|free followers|'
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
         || 'limited offer|act fast|first 100 people) ')
       or (select count(*) from regexp_matches(raw, 'https?://|www\.', 'gi')) >= 3
       or raw ~ '(.)\1{6,}'
    then
      return 'spam';
    end if;
  end if;

  return null;
end
$$;

grant execute on function public.safety_normalize(text) to anon, authenticated, service_role;
grant execute on function public.safety_classify(text, text) to anon, authenticated, service_role;

/** Human-readable reason shown to the poster and in Admin > Hidden. */
create or replace function public.safety_reason(_kind text)
returns text
language sql
immutable
as $$
  select case _kind
    when 'threat'   then 'Threat of violence'
    when 'sexual'   then 'Sexual or explicit content'
    when 'bullying' then 'Bullying or hate speech'
    when 'pii'      then 'Personal information or login details'
    when 'spam'     then 'Spam or scam'
    when 'fake'     then 'Fake account or impersonation'
    else 'Breaks Coolerup rules'
  end;
$$;

grant execute on function public.safety_reason(text) to anon, authenticated, service_role;

/**
 * Write one moderation log row. Never raises: a logging failure must not undo
 * a takedown that already happened.
 */
create or replace function public.safety_log(
  _user_id uuid,
  _username text,
  _action text,
  _kind text,
  _content_type text,
  _content_id uuid,
  _excerpt text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  -- Build the row as jsonb and let jsonb_populate_record map it onto whatever
  -- columns moderation_log actually has. Extra keys are ignored, so a live
  -- table missing `actor` / `auto` / `strike_count` can never break logging.
  payload jsonb := jsonb_build_object(
    'id',              gen_random_uuid(),
    'created_at',      now(),
    'action',          _action,
    'actor',           'Coolerup Safety Bot',
    'actor_id',        public.safety_bot_uid(),
    'auto',            true,
    'reason',          public.safety_reason(_kind),
    'username',        lower(btrim(coalesce(_username, 'unknown'))),
    'user_id',         _user_id,
    'kind',            _kind,
    'content_type',    _content_type,
    'content_id',      _content_id,
    'content_excerpt', left(coalesce(_excerpt, ''), 280),
    'strike_count',    0,
    'is_permanent',    false
  );
begin
  begin
    insert into public.moderation_log
    select * from jsonb_populate_record(null::public.moderation_log, payload);
  exception when others then
    raise warning 'safety_log skipped: % (%)', sqlerrm, sqlstate;
  end;
end
$$;

grant execute on function public.safety_log(uuid, text, text, text, text, uuid, text)
  to anon, authenticated, service_role;

/**
 * Record a hashed identity so a banned user cannot make a new account on the
 * same email / phone / device. Skips empty values and unknown kinds.
 */
create or replace function public.ban_identity(
  p_kind text,
  p_value text,
  p_reason text,
  p_user_id uuid,
  p_username text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_value is null or length(btrim(p_value)) = 0 then
    return;
  end if;
  if p_kind not in ('device', 'email', 'phone') then
    return;
  end if;

  insert into public.identity_bans (kind, value_hash, value_hint, reason, banned_user_id, banned_username)
  values (
    p_kind,
    public.identity_hash(p_value),
    left(regexp_replace(p_value, '^(.{0,2}).*(.{0,2})$', '\1***\2'), 24),
    p_reason,
    p_user_id,
    p_username
  )
  on conflict (kind, value_hash) do update
    set active = true,
        reason = excluded.reason,
        banned_user_id = excluded.banned_user_id,
        banned_username = excluded.banned_username;
end
$$;

revoke all on function public.ban_identity(text, text, text, uuid, text) from public;
grant execute on function public.ban_identity(text, text, text, uuid, text) to service_role;

-- ===========================================================================
-- SECTION 1 · SOFT-DELETE COLUMNS
-- ===========================================================================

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
    -- Ownership column. Needed so the author can read their own row back
    -- (INSERT ... RETURNING) and so RLS can tell who wrote a comment.
    alter table public.comments add column if not exists user_id uuid;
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
    alter table public.profiles add column if not exists is_banned boolean not null default false;
    alter table public.profiles add column if not exists is_muted boolean not null default false;
    alter table public.profiles add column if not exists warning_count integer not null default 0;
    alter table public.profiles add column if not exists ban_reason text;
    alter table public.profiles add column if not exists mute_until timestamptz;
  end if;
end $$;

-- 1.2 Mirror table: every Auto Ban takedown is also copied here so there is a
--     permanent, queryable audit trail that is never hard-deleted.
create table if not exists public.hidden_content (
  id uuid primary key default gen_random_uuid(),
  content_type text not null,
  content_id uuid not null,
  user_id uuid,
  username text,
  reason text,
  hidden_at timestamptz not null default now(),
  banned_by text default 'Auto Ban',
  payload jsonb,
  restored_at timestamptz,
  restored_by text,
  unique (content_type, content_id)
);

alter table public.hidden_content add column if not exists payload jsonb;
alter table public.hidden_content add column if not exists restored_at timestamptz;
alter table public.hidden_content add column if not exists restored_by text;

alter table public.hidden_content enable row level security;

drop policy if exists "admins read hidden_content" on public.hidden_content;
create policy "admins read hidden_content" on public.hidden_content
  as permissive for select to authenticated
  using (public.is_admin_uid(auth.uid()) or public.is_owner_uid(auth.uid()));

revoke all on public.hidden_content from public, anon;
grant select on public.hidden_content to authenticated;
grant all on public.hidden_content to service_role;

/**
 * Copy a takedown into the audit mirror. Never throws: a mirror failure must
 * not stop the original insert from landing.
 */
create or replace function public.safety_mirror_hidden(
  _content_type text,
  _content_id uuid,
  _user_id uuid,
  _username text,
  _reason text,
  _payload jsonb default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  begin
    insert into public.hidden_content
      (content_type, content_id, user_id, username, reason, hidden_at, banned_by, payload)
    values
      (_content_type, _content_id, _user_id, _username, _reason, now(), 'Auto Ban', _payload)
    on conflict (content_type, content_id) do update
      set reason = excluded.reason,
          hidden_at = excluded.hidden_at,
          banned_by = 'Auto Ban',
          payload = coalesce(excluded.payload, public.hidden_content.payload),
          restored_at = null,
          restored_by = null;
  exception when others then
    raise warning 'hidden_content mirror skipped: % (%)', sqlerrm, sqlstate;
  end;
end
$$;

grant execute on function public.safety_mirror_hidden(text, uuid, uuid, text, text, jsonb)
  to anon, authenticated, service_role;

create index if not exists videos_hidden_at_idx on public.videos (hidden_at desc);
create index if not exists videos_hidden_idx on public.videos (hidden);
create index if not exists comments_hidden_at_idx on public.comments (hidden_at desc);

-- ===========================================================================
-- SECTION 2 · ALLOW-LIST
-- Restored content is never re-banned for the same reason.
-- ===========================================================================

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
  using (public.is_admin_uid(auth.uid()));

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

-- ===========================================================================
-- SECTION 3 · VIDEOS — hide on write, never delete
-- ===========================================================================

create or replace function public.safety_guard_video()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  kind text;
  v jsonb := to_jsonb(new);          -- column-tolerant read: missing cols are just absent
  v_username text := v->>'username';
  v_caption text := coalesce(v->>'caption', v->>'description');
  owner_uid uuid := nullif(v->>'user_id', '')::uuid;
begin
  -- Reposts are other people's videos. They are never flagged.
  -- Read via jsonb so a database without source_id / is_tiktok still works.
  if nullif(v->>'source_id', '') is not null
     or coalesce(v->>'source_url', '') <> ''
     or coalesce((v->>'is_tiktok')::boolean, false) then
    return new;
  end if;

  if owner_uid is null and v_username is not null then
    select p.id into owner_uid
      from public.profiles p
     where public.norm_handle(p.handle) = public.norm_handle(v_username)
     limit 1;
  end if;

  -- Never touch the owner's own posts.
  if public.is_owner_uid(owner_uid) then
    return new;
  end if;

  -- A restored video is allow-listed; do not take it down again.
  if public.safety_is_allowlisted('video', new.id) then
    return new;
  end if;

  kind := public.safety_classify(v_caption, 'caption');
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
    owner_uid, v_username, 'video_hidden', kind, 'video', new.id, v_caption
  );

  -- Audit mirror. Best effort: never blocks the insert.
  perform public.safety_mirror_hidden(
    'video', new.id, owner_uid, v_username,
    new.hidden_reason, to_jsonb(new)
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

-- ===========================================================================
-- SECTION 4 · COMMENTS — insert but hidden
-- ===========================================================================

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
  v jsonb := to_jsonb(new);
  v_body text := coalesce(v->>'body', v->>'text', v->>'content');
  v_username text := v->>'username';
  v_video_id uuid := nullif(v->>'video_id', '')::uuid;
begin
  if public.safety_is_allowlisted('comment', new.id) then
    return new;
  end if;

  kind := public.safety_classify(v_body, 'comment');
  if kind is null then
    return new;
  end if;

  select vv.user_id into video_owner from public.videos vv where vv.id = v_video_id;

  if v_username is not null then
    select p.id into owner_uid
      from public.profiles p
     where public.norm_handle(p.handle) = public.norm_handle(v_username)
     limit 1;
  end if;

  -- The owner and the video's own author may speak freely.
  if public.is_owner_uid(owner_uid) or public.is_owner_uid(video_owner) then
    return new;
  end if;

  perform public.safety_log(
    owner_uid, v_username, 'comment_hidden', kind, 'comment', new.id, v_body
  );

  -- SOFT DELETE: keep the comment, hide it. Likes and replies survive.
  new.hidden := true;
  new.hidden_reason := 'Auto Ban: ' || public.safety_reason(kind);
  new.hidden_at := now();
  new.banned_by := 'Auto Ban';

  -- Audit mirror. Best effort: never blocks the insert.
  perform public.safety_mirror_hidden(
    'comment', new.id, owner_uid, v_username,
    new.hidden_reason, to_jsonb(new)
  );

  return new;
end
$$;

drop trigger if exists comments_safety_guard on public.comments;
create trigger comments_safety_guard
  before insert on public.comments
  for each row execute function public.safety_guard_comment();

-- ===========================================================================
-- SECTION 5 · DIRECT MESSAGES — insert but hidden
-- ===========================================================================

create or replace function public.safety_guard_dm()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  kind text;
  v jsonb := to_jsonb(new);
  v_text text := coalesce(v->>'message', v->>'text', v->>'body', v->>'content');
  v_from uuid := nullif(coalesce(v->>'from_id', v->>'sender_id'), '')::uuid;
  v_from_name text := coalesce(v->>'from_username', v->>'username');
begin
  if public.safety_is_allowlisted('message', new.id) then
    return new;
  end if;

  kind := public.safety_classify(v_text, 'any');
  if kind is null then
    return new;
  end if;

  if public.is_owner_uid(v_from) then
    return new;
  end if;

  perform public.safety_log(
    v_from, v_from_name, 'message_hidden', kind, 'message', new.id, v_text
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

-- Legacy messages table (some code paths still use it).
create or replace function public.safety_guard_message()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  kind text;
  v jsonb := to_jsonb(new);
  v_text text := coalesce(v->>'message', v->>'text', v->>'body', v->>'content');
  v_from uuid := nullif(coalesce(v->>'sender_id', v->>'from_id'), '')::uuid;
begin
  if public.safety_is_allowlisted('message', new.id) then
    return new;
  end if;

  kind := public.safety_classify(v_text, 'any');
  if kind is null then
    return new;
  end if;

  if public.is_owner_uid(v_from) then
    return new;
  end if;

  perform public.safety_log(
    v_from, null, 'message_hidden', kind, 'message', new.id, v_text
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

-- ===========================================================================
-- SECTION 6 · PROFILES — hide the profile, keep the row
-- ===========================================================================

create or replace function public.safety_guard_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  kind text;
  blob text;
  v jsonb := to_jsonb(new);
  v_handle text := v->>'handle';
begin
  if public.safety_is_allowlisted('profile', new.id) then
    return new;
  end if;

  if public.is_owner_uid(new.id) then
    return new;
  end if;

  blob := concat_ws(' ', v->>'display_name', v->>'bio', v_handle);
  kind := public.safety_classify(blob, 'profile');
  if kind is null then
    return new;
  end if;

  perform public.safety_log(new.id, v_handle, 'profile_hidden', kind, 'profile', new.id, blob);

  -- SOFT DELETE: the profile row stays, it just stops being visible.
  new.hidden := true;
  new.hidden_reason := 'Auto Ban: ' || public.safety_reason(kind);
  new.hidden_at := now();
  new.banned_by := 'Auto Ban';

  return new;
end
$$;

do $$
begin
  if to_regclass('public.profiles') is not null then
    drop trigger if exists profiles_safety_guard on public.profiles;
    create trigger profiles_safety_guard
      before update on public.profiles
      for each row execute function public.safety_guard_profile();

    drop trigger if exists profiles_safety_guard_insert on public.profiles;
    create trigger profiles_safety_guard_insert
      before insert on public.profiles
      for each row execute function public.safety_guard_profile();
  end if;
end $$;

-- ===========================================================================
-- SECTION 7 · BOT SWEEP — hides, never deletes
-- ===========================================================================

create or replace function public.safety_bot_sweep()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer := 0;
  c_count integer := 0;
  p_count integer := 0;
  r record;
  kind text;
begin
  -- Videos with a bad caption that somehow slipped past the trigger.
  for r in
    select id, user_id, username, caption
      from public.videos
     where coalesce(hidden, false) = false
       and coalesce(caption, '') <> ''
     limit 500
  loop
    kind := public.safety_classify(r.caption, 'caption');
    if kind is not null and not public.safety_is_allowlisted('video', r.id) then
      update public.videos
         set hidden = true,
             hidden_reason = 'Auto Ban: ' || public.safety_reason(kind),
             hidden_at = now(),
             hidden_by = 'Auto Ban',
             banned_by = 'Auto Ban'
       where id = r.id;
      perform public.safety_log(r.user_id, r.username, 'video_hidden', kind, 'video', r.id, r.caption);
      v_count := v_count + 1;
    end if;
  end loop;

  -- Comments.
  for r in
    select id, username, body
      from public.comments
     where coalesce(hidden, false) = false
       and coalesce(body, '') <> ''
     limit 500
  loop
    kind := public.safety_classify(r.body, 'comment');
    if kind is not null and not public.safety_is_allowlisted('comment', r.id) then
      update public.comments
         set hidden = true,
             hidden_reason = 'Auto Ban: ' || public.safety_reason(kind),
             hidden_at = now(),
             banned_by = 'Auto Ban'
       where id = r.id;
      perform public.safety_log(null, r.username, 'comment_hidden', kind, 'comment', r.id, r.body);
      c_count := c_count + 1;
    end if;
  end loop;

  -- Profiles.
  for r in
    select id, handle, display_name, bio
      from public.profiles
     where coalesce(hidden, false) = false
     limit 500
  loop
    kind := public.safety_classify(concat_ws(' ', r.display_name, r.bio, r.handle), 'profile');
    if kind is not null
       and not public.is_owner_uid(r.id)
       and not public.safety_is_allowlisted('profile', r.id) then
      update public.profiles
         set hidden = true,
             hidden_reason = 'Auto Ban: ' || public.safety_reason(kind),
             hidden_at = now(),
             banned_by = 'Auto Ban'
       where id = r.id;
      perform public.safety_log(r.id, r.handle, 'profile_hidden', kind, 'profile', r.id, r.bio);
      p_count := p_count + 1;
    end if;
  end loop;

  return jsonb_build_object(
    'ok', true,
    'videos_hidden', v_count,
    'comments_hidden', c_count,
    'profiles_hidden', p_count
  );
end
$$;

revoke all on function public.safety_bot_sweep() from public;
grant execute on function public.safety_bot_sweep() to authenticated, service_role;

-- ===========================================================================
-- SECTION 8 · PURGE IS DISABLED
-- Hiding is the strongest action we take.
-- ===========================================================================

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

-- ===========================================================================
-- SECTION 9 · WARNING LADDER
-- 3 strikes = 24h ban. Every ban after that = 7 days. Owner immune.
-- ===========================================================================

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
     and not public.is_admin_uid(auth.uid()) then
    return jsonb_build_object('ok', false, 'error', 'not_authorized');
  end if;

  -- The owner can NEVER be auto-banned. Also protect admins.
  if public.is_owner_uid(p_user_id) then
    return jsonb_build_object('ok', false, 'error', 'target_is_owner', 'strike', 0);
  end if;
  if public.is_admin_uid(p_user_id) then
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

  insert into public.moderation_log
  select * from jsonb_populate_record(null::public.moderation_log, jsonb_build_object(
    'id',              gen_random_uuid(),
    'created_at',      now(),
    'action',          action,
    'actor',           'Coolerup Safety Bot',
    'auto',            true,
    'reason',          p_reason,
    'username',        coalesce(p_username, 'unknown'),
    'user_id',         p_user_id,
    'is_permanent',    false,
    'expires_at',      ban_until,
    'window_hours',    case when action = 'ban' then
                         case when coalesce(row_strike.ban_count, 0) = 0 then 24 else 168 end
                       else null end,
    'kind',            p_kind,
    'content_type',    p_content_type,
    'content_id',      p_content_id,
    'content_excerpt', excerpt,
    'strike_count',    new_count
  ));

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

-- ===========================================================================
-- SECTION 10 · ADMIN RPCs
-- list / restore / keep hidden / restore all / manual hide
-- ===========================================================================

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
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  has_full boolean := to_regclass('public.full_videos') is not null;
  has_reports boolean := to_regclass('public.reports') is not null;
  v_thumb text;
  v_join text := '';
  r_video_by text := 'null::text';
  r_video_reason text := 'null::text';
  r_comment_by text := 'null::text';
  r_comment_reason text := 'null::text';
begin
  if not public.is_admin_uid(auth.uid()) then
    return;
  end if;

  -- Thumbnail: prefer full_videos when it exists, otherwise the videos row itself.
  if has_full then
    v_thumb := '(select fv.thumbnail_url from public.full_videos fv where fv.id = v.id)';
    v_join  := 'left join public.full_videos fv on fv.id = v.id';
  else
    v_thumb := 'coalesce(v.j->>''thumbnail_url'', v.j->>''video_url'')';
  end if;

  -- Reports: read every field through to_jsonb so a differently-shaped
  -- reports table (no reporter_username, no comment_id, ...) can never error.
  if has_reports then
    r_video_by := '(select coalesce(to_jsonb(r)->>''reporter_username'', to_jsonb(r)->>''username'')
                      from public.reports r
                     where to_jsonb(r)->>''video_id'' = v.id::text
                     order by to_jsonb(r)->>''created_at'' desc nulls last limit 1)';
    r_video_reason := '(select to_jsonb(r)->>''reason''
                          from public.reports r
                         where to_jsonb(r)->>''video_id'' = v.id::text
                         order by to_jsonb(r)->>''created_at'' desc nulls last limit 1)';
    r_comment_by := '(select coalesce(to_jsonb(r)->>''reporter_username'', to_jsonb(r)->>''username'')
                        from public.reports r
                       where to_jsonb(r)->>''comment_id'' = c.id::text
                       order by to_jsonb(r)->>''created_at'' desc nulls last limit 1)';
    r_comment_reason := '(select to_jsonb(r)->>''reason''
                            from public.reports r
                           where to_jsonb(r)->>''comment_id'' = c.id::text
                           order by to_jsonb(r)->>''created_at'' desc nulls last limit 1)';
  end if;

  return query execute format($q$
    with hidden_videos as (
      select
        'video'::text as content_type,
        v.id as content_id,
        v.j->>'username' as username,
        nullif(v.j->>'user_id', '')::uuid as user_id,
        %s as thumbnail_url,
        v.j->>'video_url' as media_url,
        left(coalesce(v.j->>'caption', v.j->>'description', ''), 280) as preview,
        v.j->>'hidden_reason' as reason,
        (v.j->>'hidden_at')::timestamptz as hidden_at,
        coalesce(v.j->>'banned_by', v.j->>'hidden_by', 'Auto Ban') as banned_by,
        %s as reported_by,
        %s as report_reason,
        coalesce((v.j->>'likes_count')::int, 0) as likes,
        coalesce((v.j->>'views_count')::int, 0) as views,
        (v.j->>'created_at')::timestamptz as created_at
      from (select vv.*, to_jsonb(vv) as j from public.videos vv) v
      %s
      where coalesce((v.j->>'hidden')::boolean, false) = true
         or (v.j->>'hidden_at') is not null
    ),
    hidden_comments as (
      select
        'comment'::text,
        c.id,
        c.j->>'username',
        (select p.id from public.profiles p
          where public.norm_handle(p.handle) = public.norm_handle(c.j->>'username') limit 1),
        null::text,
        null::text,
        left(coalesce(c.j->>'body', c.j->>'text', ''), 280),
        c.j->>'hidden_reason',
        (c.j->>'hidden_at')::timestamptz,
        coalesce(c.j->>'banned_by', 'Auto Ban'),
        %s,
        %s,
        0,
        0,
        (c.j->>'created_at')::timestamptz
      from (select cc.*, to_jsonb(cc) as j from public.comments cc) c
      where coalesce((c.j->>'hidden')::boolean, false) = true
         or (c.j->>'hidden_at') is not null
    ),
    hidden_profiles as (
      select
        'profile'::text,
        p.id,
        p.j->>'handle',
        p.id,
        null::text,
        null::text,
        left(coalesce(p.j->>'bio', ''), 280),
        p.j->>'hidden_reason',
        (p.j->>'hidden_at')::timestamptz,
        coalesce(p.j->>'banned_by', 'Auto Ban'),
        null::text,
        null::text,
        0,
        0,
        (p.j->>'created_at')::timestamptz
      from (select pp.*, to_jsonb(pp) as j from public.profiles pp) p
      where coalesce((p.j->>'hidden')::boolean, false) = true
         or (p.j->>'hidden_at') is not null
    )
    select * from (
      select * from hidden_videos
      union all
      select * from hidden_comments
      union all
      select * from hidden_profiles
    ) x
    order by hidden_at desc nulls last
    limit %s
  $q$, v_thumb, r_video_by, r_video_reason, v_join,
       r_comment_by, r_comment_reason, coalesce(_limit, 500));
end
$$;

revoke all on function public.admin_hidden_content(integer) from public, anon;
grant execute on function public.admin_hidden_content(integer) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Restore one item
-- ---------------------------------------------------------------------------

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
  vj jsonb;
begin
  if not public.is_admin_uid(v_me) then
    return jsonb_build_object('ok', false, 'error', 'Admins only');
  end if;

  if _content_type = 'video' then
    update public.videos v
       set hidden = false, hidden_at = null, hidden_reason = null, banned_by = null
     where v.id = _content_id
     returning to_jsonb(v) into vj;
    v_user_id := nullif(vj->>'user_id', '')::uuid;
    v_username := vj->>'username';
    v_video_id := _content_id;

  elsif _content_type = 'comment' then
    update public.comments c
       set hidden = false, hidden_at = null, hidden_reason = null, banned_by = null
     where c.id = _content_id
     returning to_jsonb(c) into vj;
    v_username := vj->>'username';
    v_video_id := nullif(vj->>'video_id', '')::uuid;
    if v_video_id is not null then
      select v.user_id into v_user_id from public.videos v where v.id = v_video_id;
    end if;

  elsif _content_type = 'profile' then
    update public.profiles p
       set hidden = false, hidden_at = null, hidden_reason = null, banned_by = null
     where p.id = _content_id
     returning to_jsonb(p) into vj;
    v_user_id := _content_id;
    v_username := vj->>'handle';

  elsif _content_type = 'message' then
    begin
      update public.direct_messages d
         set hidden = false, hidden_at = null, hidden_reason = null, banned_by = null
       where d.id = _content_id
       returning to_jsonb(d) into vj;
      v_user_id := nullif(coalesce(vj->>'from_id', vj->>'sender_id'), '')::uuid;
      v_username := coalesce(vj->>'from_username', vj->>'username');
    exception when others then
      begin
        update public.messages m
           set hidden = false, hidden_at = null, hidden_reason = null, banned_by = null
         where m.id = _content_id
         returning to_jsonb(m) into vj;
        v_user_id := nullif(coalesce(vj->>'sender_id', vj->>'from_id'), '')::uuid;
      exception when others then null;
      end;
    end;

  else
    return jsonb_build_object('ok', false, 'error', 'Unknown content type');
  end if;

  -- Allow-list it so Auto Ban will not take it down again for the same reason.
  insert into public.moderation_allowlist (content_type, content_id, reason, allowed_by)
  values (_content_type, _content_id, 'Restored by admin', coalesce(v_username, 'Admin'))
  on conflict (content_type, content_id) do nothing;

  -- Close out the audit mirror row.
  begin
    update public.hidden_content
       set restored_at = now(), restored_by = coalesce(v_username, 'Admin')
     where content_type = _content_type and content_id = _content_id;
  exception when others then null;
  end;

  -- Tell the author it is back.
  if v_user_id is not null and to_regclass('public.notifications') is not null then
    begin
      insert into public.notifications (target_user_id, actor_user_id, type, text, video_id)
      values (
        v_user_id,
        v_me,
        'content_restored',
        'Your video was restored — sorry, it didn''t need to be taken down.',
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

-- ---------------------------------------------------------------------------
-- Keep hidden (dismiss it from the list without restoring)
-- ---------------------------------------------------------------------------

create or replace function public.admin_keep_hidden(_content_type text, _content_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
begin
  if not public.is_admin_uid(v_me) then
    return jsonb_build_object('ok', false, 'error', 'Admins only');
  end if;

  -- The row is already hidden. This just records that an admin reviewed it and
  -- agreed with the takedown, so it is not re-flagged by the sweep.
  insert into public.moderation_allowlist (content_type, content_id, reason, allowed_by)
  values (_content_type, _content_id, 'Kept hidden by admin', 'Admin')
  on conflict (content_type, content_id) do nothing;

  perform public.safety_log(null, null, 'kept_hidden', null, _content_type, _content_id, null);

  return jsonb_build_object('ok', true, 'kept_hidden', true);
end
$$;

revoke all on function public.admin_keep_hidden(text, uuid) from public, anon;
grant execute on function public.admin_keep_hidden(text, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Restore All
-- ---------------------------------------------------------------------------

create or replace function public.admin_restore_all_auto_banned()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_count integer := 0;
  r record;
begin
  if not public.is_admin_uid(v_me) then
    return jsonb_build_object('ok', false, 'error', 'Admins only');
  end if;

  for r in
    select id from public.videos
     where coalesce(hidden, false) = true or hidden_at is not null
  loop
    perform public.admin_restore_hidden('video', r.id);
    v_count := v_count + 1;
  end loop;

  for r in
    select id from public.comments
     where coalesce(hidden, false) = true or hidden_at is not null
  loop
    perform public.admin_restore_hidden('comment', r.id);
    v_count := v_count + 1;
  end loop;

  for r in
    select id from public.profiles
     where coalesce(hidden, false) = true or hidden_at is not null
  loop
    perform public.admin_restore_hidden('profile', r.id);
    v_count := v_count + 1;
  end loop;

  return jsonb_build_object('ok', true, 'restored', v_count);
end
$$;

revoke all on function public.admin_restore_all_auto_banned() from public, anon;
grant execute on function public.admin_restore_all_auto_banned() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Manual hide from the Reports page
-- ---------------------------------------------------------------------------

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
begin
  if not public.is_admin_uid(v_me) then
    return jsonb_build_object('ok', false, 'error', 'Admins only');
  end if;

  if _content_type = 'video' then
    update public.videos
       set hidden = true,
           hidden_at = now(),
           hidden_reason = 'Admin: ' || coalesce(_reason, 'Hidden by admin'),
           hidden_by = 'Admin',
           banned_by = 'Admin'
     where id = _content_id;

  elsif _content_type = 'comment' then
    update public.comments
       set hidden = true,
           hidden_at = now(),
           hidden_reason = 'Admin: ' || coalesce(_reason, 'Hidden by admin'),
           banned_by = 'Admin'
     where id = _content_id;

  elsif _content_type = 'profile' then
    update public.profiles
       set hidden = true,
           hidden_at = now(),
           hidden_reason = 'Admin: ' || coalesce(_reason, 'Hidden by admin'),
           banned_by = 'Admin'
     where id = _content_id;

  else
    return jsonb_build_object('ok', false, 'error', 'Unknown content type');
  end if;

  perform public.safety_log(null, null, 'admin_hide', null, _content_type, _content_id, _reason);

  return jsonb_build_object('ok', true, 'hidden', true);
end
$$;

revoke all on function public.admin_hide_content(text, uuid, text) from public, anon;
grant execute on function public.admin_hide_content(text, uuid, text) to authenticated, service_role;

-- ===========================================================================
-- SECTION 11 · "DELETE POST" BECOMES "HIDE"
-- ===========================================================================

create or replace function public.admin_delete_reported_post(_report_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  r record;
begin
  if not public.is_admin_uid(v_me) then
    return jsonb_build_object('ok', false, 'error', 'Admins only');
  end if;

  select * into r from public.reports where id = _report_id;
  if r.id is null then
    return jsonb_build_object('ok', false, 'error', 'Report not found');
  end if;

  -- Soft delete only. The row stays; Admin > Hidden can restore it.
  if r.comment_id is not null then
    update public.comments
       set hidden = true, hidden_at = now(),
           hidden_reason = 'Admin: ' || coalesce(r.reason, 'Reported'),
           banned_by = 'Admin'
     where id = r.comment_id;
  elsif r.video_id is not null then
    update public.videos
       set hidden = true, hidden_at = now(),
           hidden_reason = 'Admin: ' || coalesce(r.reason, 'Reported'),
           hidden_by = 'Admin', banned_by = 'Admin'
     where id = r.video_id;
  end if;

  update public.reports
     set status = 'actioned', action_taken = 'post_hidden'
   where id = _report_id;

  perform public.safety_log(null, null, 'admin_hide_post', null,
                            case when r.comment_id is not null then 'comment' else 'video' end,
                            coalesce(r.comment_id, r.video_id), r.reason);

  return jsonb_build_object('ok', true, 'hidden', true);
end
$$;

revoke all on function public.admin_delete_reported_post(uuid) from public, anon;
grant execute on function public.admin_delete_reported_post(uuid) to authenticated, service_role;

-- ===========================================================================
-- SECTION 12 · restore_all_taken_down_content()
-- Only restores legacy archive rows. Never wipes soft-deletes or strikes.
-- ===========================================================================

create or replace function public.restore_all_taken_down_content()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_restored integer := 0;
  r record;
begin
  if to_regclass('public.deleted_content') is not null then
    -- Read every field through to_jsonb so an archive table shaped
    -- differently from ours (no restored_at, no restored, ...) still works.
    for r in
      select (to_jsonb(dc)->>'id')::uuid as id,
             to_jsonb(dc)->>'table_name' as table_name,
             to_jsonb(dc)->'row_data' as row_data
        from public.deleted_content dc
       where coalesce((to_jsonb(dc)->>'restored')::boolean, false) = false
         and to_jsonb(dc)->>'restored_at' is null
    loop
      begin
        if r.table_name = 'videos' then
          insert into public.videos select * from jsonb_populate_record(null::public.videos, r.row_data)
            on conflict (id) do nothing;
        elsif r.table_name = 'comments' then
          insert into public.comments select * from jsonb_populate_record(null::public.comments, r.row_data)
            on conflict (id) do nothing;
        end if;
        begin
          update public.deleted_content set restored_at = now() where id = r.id;
        exception when others then
          begin
            update public.deleted_content set restored = true where id = r.id;
          exception when others then null;
          end;
        end;
        v_restored := v_restored + 1;
      exception when others then
        raise warning 'archive restore skipped for %: %', r.id, sqlerrm;
      end;
    end loop;
  end if;

  -- Deliberately does NOT touch hidden rows, strikes, bans or identity bans.
  return jsonb_build_object(
    'ok', true,
    'archived_rows_restored', v_restored,
    'soft_deletes_untouched', true
  );
end
$$;

grant execute on function public.restore_all_taken_down_content() to anon, authenticated, service_role;

-- ===========================================================================
-- SECTION 13 · RLS — INSERTS ARE NEVER BLOCKED
--
-- The bug this fixes: Supabase's `.insert(...).select(...)` sends
--   INSERT ... RETURNING *
-- and a RESTRICTIVE select policy that hides the brand-new row makes the
-- entire INSERT fail with
--   new row violates row-level security policy
-- So Auto Ban must hide content AFTER it lands, never block it on the way in.
--
-- Model:
--   INSERT  : always allowed for anon + authenticated (with check (true)).
--   SELECT  : hidden rows are invisible to the public, but the author can
--             still read their own row (this is what makes RETURNING work),
--             and Admin / Owner can read everything so the
--             Admin > Hidden / Taken Down page can list and restore it.
-- ===========================================================================

-- 13.1 Any pre-existing policy that could block an INSERT is removed first.
--      (A `for all` policy whose check requires the row to be visible blocks
--      just as effectively as an INSERT policy, so both are dropped.)
do $$
declare
  p record;
begin
  for p in
    select schemaname, tablename, policyname
      from pg_policies
     where schemaname = 'public'
       and tablename in ('comments', 'videos')
       and cmd in ('INSERT', 'ALL')
  loop
    execute format('drop policy if exists %I on %I.%I', p.policyname, p.schemaname, p.tablename);
    raise notice 'dropped insert-blocking policy % on %', p.policyname, p.tablename;
  end loop;
end $$;

-- 13.2 The old "hide moderated ..." policies. These were RESTRICTIVE and are
--      the ones that broke INSERT ... RETURNING.
drop policy if exists "hide moderated comments" on public.comments;
drop policy if exists "hide moderated videos" on public.videos;
drop policy if exists "hide moderated dms" on public.direct_messages;
drop policy if exists "hide moderated profiles" on public.profiles;

-- 13.3 COMMENTS -----------------------------------------------------------------
do $$
begin
  if to_regclass('public.comments') is not null then
    drop policy if exists "comments_insert_anyone" on public.comments;
    drop policy if exists "comments_select_visible" on public.comments;
    drop policy if exists "comments_select_own" on public.comments;
    drop policy if exists "comments_select_admin" on public.comments;
    drop policy if exists "comments_visibility_guard" on public.comments;

    -- Anyone (guest or logged in) may post. A flagged word never blocks the
    -- insert; the trigger hides the row instead.
    create policy "comments_insert_anyone" on public.comments
      as permissive for insert to anon, authenticated
      with check (true);

    -- The feed only ever sees comments that were not taken down.
    create policy "comments_select_visible" on public.comments
      as permissive for select to anon, authenticated
      using (hidden_at is null and coalesce(hidden, false) = false);

    -- The author can still read their own row. This is required so that
    -- INSERT ... RETURNING (what supabase-js does by default) succeeds even
    -- when Auto Ban hid the row in the same statement.
    create policy "comments_select_own" on public.comments
      as permissive for select to authenticated
      using (user_id = auth.uid());

    -- Admin / Owner see everything, including hidden rows, so they can be
    -- listed in Admin > Hidden / Taken Down and restored.
    create policy "comments_select_admin" on public.comments
      as permissive for select to authenticated
      using (public.is_admin_uid(auth.uid()) or public.is_owner_uid(auth.uid()));

    -- Belt and braces: even if some other broad `using (true)` policy exists,
    -- this RESTRICTIVE policy ANDs with it so hidden comments still never
    -- reach the public feed.
    create policy "comments_visibility_guard" on public.comments
      as restrictive for select to anon, authenticated
      using (
        hidden_at is null
        or user_id = auth.uid()
        or public.is_admin_uid(auth.uid())
        or public.is_owner_uid(auth.uid())
      );
  end if;
end $$;

-- 13.4 VIDEOS -------------------------------------------------------------------
do $$
begin
  if to_regclass('public.videos') is not null then
    drop policy if exists "videos_insert_anyone" on public.videos;
    drop policy if exists "videos_select_visible" on public.videos;
    drop policy if exists "videos_select_own" on public.videos;
    drop policy if exists "videos_select_admin" on public.videos;
    drop policy if exists "videos_visibility_guard" on public.videos;

    create policy "videos_insert_anyone" on public.videos
      as permissive for insert to anon, authenticated
      with check (true);

    create policy "videos_select_visible" on public.videos
      as permissive for select to anon, authenticated
      using (hidden_at is null and coalesce(hidden, false) = false);

    create policy "videos_select_own" on public.videos
      as permissive for select to authenticated
      using (user_id = auth.uid());

    create policy "videos_select_admin" on public.videos
      as permissive for select to authenticated
      using (public.is_admin_uid(auth.uid()) or public.is_owner_uid(auth.uid()));

    create policy "videos_visibility_guard" on public.videos
      as restrictive for select to anon, authenticated
      using (
        hidden_at is null
        or user_id = auth.uid()
        or public.is_admin_uid(auth.uid())
        or public.is_owner_uid(auth.uid())
      );
  end if;
end $$;

-- 13.5 DMs and profiles: same shape, no insert blocking. ------------------------
do $$
begin
  if to_regclass('public.direct_messages') is not null then
    drop policy if exists "dms_visibility_guard" on public.direct_messages;
    create policy "dms_visibility_guard" on public.direct_messages
      as restrictive for select to authenticated
      using (
        hidden_at is null
        or from_id = auth.uid()
        or public.is_admin_uid(auth.uid())
        or public.is_owner_uid(auth.uid())
      );
  end if;

  if to_regclass('public.profiles') is not null then
    drop policy if exists "profiles_visibility_guard" on public.profiles;
    create policy "profiles_visibility_guard" on public.profiles
      as restrictive for select to anon, authenticated
      using (
        hidden_at is null
        or id = auth.uid()
        or public.is_admin_uid(auth.uid())
        or public.is_owner_uid(auth.uid())
      );
  end if;
end $$;

-- ===========================================================================
-- SECTION 14 · THE OWNER CAN NEVER BE BANNED
-- ===========================================================================

do $$
declare
  owner_handle text := 'drewmclawhorn3';
begin
  if to_regclass('public.banned_users') is not null then
    delete from public.banned_users
     where public.norm_handle(username) = owner_handle;
  end if;

  if to_regclass('public.user_strikes') is not null
     and to_regclass('public.profiles') is not null then
    delete from public.user_strikes us
     using public.profiles p
     where p.id = us.user_id
       and public.norm_handle(p.handle) = owner_handle;
  end if;

  if to_regclass('public.profiles') is not null then
    update public.profiles
       set is_banned = false,
           is_muted = false,
           warning_count = 0,
           ban_reason = null,
           mute_until = null
     where public.norm_handle(handle) = owner_handle;
  end if;
end $$;

notify pgrst, 'reload schema';

-- ===========================================================================
-- DONE. Reload the app and open Admin → Hidden.
-- ===========================================================================

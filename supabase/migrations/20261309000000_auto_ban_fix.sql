-- ============================================================================
-- COOLERUP · AUTO BAN — THE FIX
-- Paste this ENTIRE file into the Supabase SQL Editor and press Run.
--
-- Why this file exists
-- --------------------
-- Auto Ban was silently doing nothing for four separate reasons:
--
--   1. safety_normalize() never collapsed whitespace. Every pattern was
--      wrapped in single spaces (' porn '), so "PORN!!!" normalised to
--      " porniii " and "you  are  dead" (two spaces) never matched at all.
--   2. The word list had no entry for the most common profanity, and dotted
--      evasion ("n.u.d.e.s") was never handled.
--   3. public.full_videos — the table long-form uploads go to — had no
--      trigger, no hidden columns, and no visibility guard. A 20-minute
--      upload with an explicit title was never classified.
--   4. Nothing re-scanned content that was already live, so even after a
--      fix, previously posted violations stayed up.
--
-- This file fixes all four. It is SELF-CONTAINED: it creates every helper it
-- needs, so it does not matter which earlier migrations were applied.
--
-- Takedowns are SOFT DELETES. Nothing is ever removed from the database.
-- Admin > Hidden / Taken Down lists everything and can restore it.
--
-- Idempotent: safe to run as many times as you like.
-- ============================================================================

-- gen_random_uuid() is built into Postgres 13+, so this is only a courtesy.
-- If the SQL editor's role is not allowed to create extensions, keep going
-- instead of aborting the whole script.
do $$
begin
  begin
    create extension if not exists pgcrypto;
  exception when others then
    raise notice 'Auto Ban: could not create pgcrypto (%). Continuing; gen_random_uuid() is built in on Postgres 13+.', sqlerrm;
  end;
end $$;

-- ============================================================================
-- SECTION 0 · BOOTSTRAP
-- ============================================================================

-- 0.1 Admin / owner checks that do not depend on the app_role enum.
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

-- 0.2 Handle helpers.
create or replace function public.norm_handle(_handle text)
returns text
language sql
immutable
as $$
  select lower(regexp_replace(btrim(coalesce(_handle, '')), '^@+', ''))
$$;

create or replace function public.is_owner_uid(_uid uuid)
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

  if to_regclass('public.app_settings') is not null then
    begin
      execute 'select exists (select 1 from public.app_settings
                               where lower(coalesce(owner_user_id::text, owner_id::text, '''')) = $1)'
        into ok
        using _uid::text;
    exception when others then
      ok := false;
    end;
  end if;

  if not ok and to_regclass('public.profiles') is not null then
    begin
      execute 'select exists (select 1 from public.profiles p
                               where p.id = $1
                                 and (coalesce(p.is_owner, false) = true
                                      or lower(coalesce(p.role, '''')) = ''owner''))'
        into ok
        using _uid;
    exception when others then
      ok := false;
    end;
  end if;

  return coalesce(ok, false);
end
$$;

grant execute on function public.is_owner_uid(uuid) to anon, authenticated, service_role;

-- ============================================================================
-- SECTION 1 · TEXT NORMALISATION  (the root-cause fix)
--
-- Old version replaced each non-letter with a space but never collapsed the
-- runs, so "PORN!!!" became " porniii " and stopped matching ' porn '.
-- '[^a-z]+' now collapses every run of punctuation AND whitespace to exactly
-- one space, which fixes trailing punctuation, doubled spaces, and
-- "you.are.dead" in one step.
-- ============================================================================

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
                     -- Only '1' maps to 'i'. '!' and '|' must NOT, or "PORN!!!"
                     -- becomes "porniii" and stops matching "porn".
                     regexp_replace(lower(coalesce(_text, '')), '[0@]', 'o', 'g'),
                   '1', 'i', 'g'),
                 '3', 'e', 'g'),
               '4', 'a', 'g'),
             '[5$]', 's', 'g'),
           '[^a-z]+', ' ', 'g')
         ) || ' ';
$$;

grant execute on function public.safety_normalize(text) to anon, authenticated, service_role;

-- 1.1 Match helper.
--
-- Matches on whole words in the normalised string, so "porn" hits "PORN!!!"
-- but "assess" never hits "ass". For single-term patterns of 4+ characters it
-- ALSO matches against a de-separated copy ("n.u.d.e.s" -> "nudes"), which is
-- how people evade filters. Multi-word phrases are only tested on the spaced
-- string, because removing spaces would destroy them.
create or replace function public.safety_has_word(_n text, _sq text, _p text)
returns boolean
language sql
immutable
as $$
  select _n ~ ('\m(' || _p || ')\M')
      -- De-separated test. Spaces are stripped from the pattern too, so a
      -- category that mixes single words and phrases still gets checked:
      -- "n.u.d.e.s" -> "nudes" and "iwillkill" -> "iwillkill".
      or _sq ~ ('(' || replace(_p, ' ', '') || ')');
$$;

grant execute on function public.safety_has_word(text, text, text)
  to anon, authenticated, service_role;

-- ============================================================================
-- SECTION 2 · CLASSIFIER
-- Kinds, most serious first: threat, sexual, bullying, pii, fake, spam.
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

  -- Threats of violence. Phrases first, then single terms.
  threat text :=
       'i will kill|i ll kill|im gonna kill|i m gonna kill|i will hurt|i ll hurt|'
    || 'i will find you|i know where you live|watch your back|you re dead|youre dead|'
    || 'ur dead|you are dead|youre gonna die|you are gonna die|i will shoot|i ll shoot|'
    || 'i will stab|i ll stab|bomb your|i will rape|i ll rape|rape you|beat you up|'
    || 'jump you|hunt you down|come for you|put you in the ground|slit your throat|'
    || 'break your neck|smash your face|kill you|kill u|ill kill you|i will end you|'
    || 'you will die|youre dead meat|dead meat|i will murder|i ll murder|'
    || 'shoot you|stab you|strangle you|choke you|set you on fire';

  -- Explicit sexual content.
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
    || 'trade nudes|nudity|explicit|incest|pedo|pedophile|pedophilia|loli|shota|'
    || 'underage sex|child porn|cp links';

  -- Bullying, hate, profanity and dehumanising language.
  bullying text :=
       'retard|retarded|retardation|spastic|mongoloid|tranny|faggot|faggots|fag|fags|'
    || 'dyke|nigger|niggers|nigga|niggas|coon|chink|gook|spic|wetback|kike|paki|'
    || 'raghead|towelhead|sandnigger|beaner|cripple|fatass|fat ass|lardass|'
    || 'ugly bitch|worthless|kill yourself|kill yourself|kys|kms|go die|go kill yourself|'
    || 'nobody loves you|no one loves you|you should die|subhuman|vermin|freak|'
    || 'loser|waste of space|waste of air|kill urself|end yourself|drink bleach|'
    || 'idiot|idiot|moron|imbecile|dumbass|dumb ass|dumb bitch|stupid bitch|'
    || 'bitch|bitches|son of a bitch|bastard|bastards|whore|whores|slut|sluts|'
    || 'skank|thot|cunt|cunts|prick|douche|douchebag|scumbag|trash human|human trash|'
    || 'pathetic|shut up|nobody cares|no one cares|nobody asked|no one asked|'
    || 'nobody likes you|no one likes you|everyone hates you|you have no friends|'
    || 'youre worthless|you are worthless|youre nothing|you are nothing|'
    || 'youre a joke|you are a joke|ugliest|disgusting|go away forever|hope you die|'
    || 'unalive yourself|off yourself|hang yourself|go hang|slit your wrists|'
    || 'cut yourself|you should be dead|better off dead|no one would miss you|'
    || 'nobody would miss you|neck yourself|'
    -- Profanity. Previously almost entirely missing: only "fuck me" existed.
    || 'fuck|fucks|fucked|fucking|fucker|fuckers|fuck you|fuck u|fuck off|'
    || 'motherfucker|motherfucking|shit|shits|shitty|bullshit|horseshit|'
    || 'asshole|assholes|arsehole|dipshit|dumbfuck|clusterfuck|'
    || 'piss off|prick|twat|wanker|bollocks';

  -- Passwords, card numbers, SSNs, phone numbers, home addresses.
  pii text :=
       'my password is|the password is|password is|passcode is|my pin is|pin is|'
    || 'here is my password|send me your password|send your password|'
    || 'my social security|social security number|my ssn|ssn is|'
    || 'my card number|card number is|cvv is|my address is|home address is|'
    || 'i live at|my phone number is|call me at|text me at';

  -- Fake accounts / impersonation.
  fake text :=
       'coolerup support|coolerup admin|coolerup official|coolerup team|'
    || 'coolerup mod|coolerup moderator|coolerup help|coolerup security|'
    || 'coolerup staff|coolerup verify|coolerup verification|'
    || 'loop support|loop admin|loop official|loop team|loop mod|'
    || 'loop moderator|loop help|loop security|loop staff|'
    || 'dm me to get verified|get verified here|free verification|'
    || 'verify your account here|i can get you verified';

  -- Spam and scams.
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

  n  := public.safety_normalize(raw);        -- ' porn '

  -- De-separated copy, built ONLY from runs of single letters. This is the
  -- signature of letter-spacing evasion ("n u d e s", "n.i.g.g.e.r"), and
  -- restricting it to that shape is what stops the Scunthorpe problem:
  -- "scunthorpe" is one normal word, so it never enters this string and can
  -- never match "cunt".
  sq := coalesce((
          select string_agg(replace(m[1], ' ', ''), '')
            from regexp_matches(n, '((?:\m[a-z]\M ?){2,})', 'g') m
        ), '');

  if public.safety_has_word(n, sq, threat) then
    return 'threat';
  end if;

  if public.safety_has_word(n, sq, sexual) then
    return 'sexual';
  end if;

  if public.safety_has_word(n, sq, bullying) then
    return 'bullying';
  end if;

  -- PII keeps the raw-regex checks: they need the original digits.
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

  -- Impersonation matters on captions too, not just profile bios.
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

/** Human-readable reason shown to the poster and in Admin > Hidden. */
create or replace function public.safety_reason(_kind text)
returns text
language sql
immutable
as $$
  select case _kind
    when 'threat'   then 'Threat of violence'
    when 'sexual'   then 'Sexual or explicit content'
    when 'bullying' then 'Bullying, hate speech or profanity'
    when 'pii'      then 'Personal information or login details'
    when 'spam'     then 'Spam or scam'
    when 'fake'     then 'Fake account or impersonation'
    else 'Breaks Coolerup rules'
  end;
$$;

grant execute on function public.safety_reason(text)
  to anon, authenticated, service_role;

-- ============================================================================
-- SECTION 3 · AUDIT TRAIL
-- ============================================================================

create or replace function public.safety_bot_uid()
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v uuid;
begin
  begin
    select id into v from auth.users
     where lower(coalesce(email, '')) = 'safety@coolerup.app'
     limit 1;
  exception when others then
    v := null;
  end;
  return v;
end
$$;

grant execute on function public.safety_bot_uid() to anon, authenticated, service_role;

/** Write one moderation log row. Never raises. */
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
  if to_regclass('public.moderation_log') is null then
    return;
  end if;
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

-- 3.1 Permanent audit mirror of every takedown.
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

-- 3.2 Allow-list: restored content is never re-banned.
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
  as permissive for select to authenticated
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

grant execute on function public.safety_is_allowlisted(text, uuid)
  to anon, authenticated, service_role;

-- ============================================================================
-- SECTION 4 · SOFT-DELETE COLUMNS
-- ============================================================================

do $$
begin
  if to_regclass('public.videos') is not null then
    alter table public.videos add column if not exists hidden boolean not null default false;
    alter table public.videos add column if not exists hidden_at timestamptz;
    alter table public.videos add column if not exists hidden_reason text;
    alter table public.videos add column if not exists hidden_by text;
    alter table public.videos add column if not exists banned_by text;
  end if;

  -- THE MISSING TABLE. Long-form uploads had no takedown machinery at all.
  if to_regclass('public.full_videos') is not null then
    alter table public.full_videos add column if not exists hidden boolean not null default false;
    alter table public.full_videos add column if not exists hidden_at timestamptz;
    alter table public.full_videos add column if not exists hidden_reason text;
    alter table public.full_videos add column if not exists hidden_by text;
    alter table public.full_videos add column if not exists banned_by text;
  end if;

  if to_regclass('public.comments') is not null then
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
  end if;
end $$;

create index if not exists videos_hidden_at_idx on public.videos (hidden_at desc);
create index if not exists videos_hidden_idx on public.videos (hidden);
create index if not exists comments_hidden_at_idx on public.comments (hidden_at desc);

do $$
begin
  if to_regclass('public.full_videos') is not null then
    execute 'create index if not exists full_videos_hidden_at_idx on public.full_videos (hidden_at desc)';
    execute 'create index if not exists full_videos_hidden_idx on public.full_videos (hidden)';
  end if;
end $$;

-- ============================================================================
-- SECTION 5 · GUARDS
--
-- Every guard is BEFORE INSERT/UPDATE and only ever sets hidden = true. It
-- never blocks the write, because a RESTRICTIVE select policy would make
-- INSERT ... RETURNING fail with "new row violates row-level security policy".
-- ============================================================================

-- 5.1 VIDEOS (short clips)
create or replace function public.safety_guard_video()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  kind text;
  v jsonb := to_jsonb(new);
  v_username text := v->>'username';
  v_caption text := coalesce(v->>'caption', v->>'description');
  owner_uid uuid := nullif(v->>'user_id', '')::uuid;
begin
  -- Reposts are other people's videos and are never flagged.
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

  if public.is_owner_uid(owner_uid) then
    return new;
  end if;

  if public.safety_is_allowlisted('video', new.id) then
    return new;
  end if;

  kind := public.safety_classify(v_caption, 'caption');
  if kind is null then
    return new;
  end if;

  new.hidden := true;
  new.hidden_reason := 'Auto Ban: ' || public.safety_reason(kind);
  new.hidden_at := now();
  new.hidden_by := 'Auto Ban';
  new.banned_by := 'Auto Ban';

  perform public.safety_log(
    owner_uid, v_username, 'video_hidden', kind, 'video', new.id, v_caption
  );
  perform public.safety_mirror_hidden(
    'video', new.id, owner_uid, v_username, new.hidden_reason, to_jsonb(new)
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

-- 5.2 FULL VIDEOS (long-form) — this trigger did not exist before.
create or replace function public.safety_guard_full_video()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  kind text;
  v jsonb := to_jsonb(new);
  v_username text := v->>'username';
  v_text text := coalesce(v->>'title', '') || ' ' || coalesce(v->>'description', '');
  owner_uid uuid := nullif(v->>'user_id', '')::uuid;
begin
  if public.is_owner_uid(owner_uid) then
    return new;
  end if;

  if public.safety_is_allowlisted('full_video', new.id) then
    return new;
  end if;

  kind := public.safety_classify(v_text, 'caption');
  if kind is null then
    return new;
  end if;

  new.hidden := true;
  new.hidden_reason := 'Auto Ban: ' || public.safety_reason(kind);
  new.hidden_at := now();
  new.hidden_by := 'Auto Ban';
  new.banned_by := 'Auto Ban';

  perform public.safety_log(
    owner_uid, v_username, 'full_video_hidden', kind, 'full_video', new.id, v_text
  );
  perform public.safety_mirror_hidden(
    'full_video', new.id, owner_uid, v_username, new.hidden_reason, to_jsonb(new)
  );

  return new;
end
$$;

do $$
begin
  if to_regclass('public.full_videos') is not null then
    execute 'drop trigger if exists full_videos_safety_guard on public.full_videos';
    execute 'create trigger full_videos_safety_guard
               before insert on public.full_videos
               for each row execute function public.safety_guard_full_video()';

    execute 'drop trigger if exists full_videos_safety_guard_update on public.full_videos';
    execute 'create trigger full_videos_safety_guard_update
               before update of title, description on public.full_videos
               for each row execute function public.safety_guard_full_video()';
  end if;
end $$;

-- 5.3 COMMENTS
create or replace function public.safety_guard_comment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  kind text;
  owner_uid uuid;
  v jsonb := to_jsonb(new);
  v_body text := coalesce(v->>'body', v->>'text', v->>'content');
  v_username text := v->>'username';
begin
  owner_uid := nullif(v->>'user_id', '')::uuid;

  if owner_uid is null and v_username is not null then
    select p.id into owner_uid
      from public.profiles p
     where public.norm_handle(p.handle) = public.norm_handle(v_username)
     limit 1;
  end if;

  if public.is_owner_uid(owner_uid) then
    return new;
  end if;

  if public.safety_is_allowlisted('comment', new.id) then
    return new;
  end if;

  kind := public.safety_classify(v_body, 'comment');
  if kind is null then
    return new;
  end if;

  new.hidden := true;
  new.hidden_reason := 'Auto Ban: ' || public.safety_reason(kind);
  new.hidden_at := now();
  new.banned_by := 'Auto Ban';

  perform public.safety_log(
    owner_uid, v_username, 'comment_hidden', kind, 'comment', new.id, v_body
  );
  perform public.safety_mirror_hidden(
    'comment', new.id, owner_uid, v_username, new.hidden_reason, to_jsonb(new)
  );

  return new;
end
$$;

drop trigger if exists comments_safety_guard on public.comments;
create trigger comments_safety_guard
  before insert on public.comments
  for each row execute function public.safety_guard_comment();

-- 5.4 PROFILES (bio / display name)
create or replace function public.safety_guard_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  kind text;
  v jsonb := to_jsonb(new);
  v_text text := coalesce(v->>'bio', '') || ' ' || coalesce(v->>'display_name', '') || ' ' || coalesce(v->>'name', '');
begin
  if public.is_owner_uid(new.id) then
    return new;
  end if;

  if public.safety_is_allowlisted('profile', new.id) then
    return new;
  end if;

  kind := public.safety_classify(v_text, 'profile');
  if kind is null then
    return new;
  end if;

  new.hidden := true;
  new.hidden_reason := 'Auto Ban: ' || public.safety_reason(kind);
  new.hidden_at := now();
  new.banned_by := 'Auto Ban';

  perform public.safety_log(new.id, v->>'handle', 'profile_hidden', kind, 'profile', new.id, v_text);
  perform public.safety_mirror_hidden(
    'profile', new.id, new.id, v->>'handle', new.hidden_reason, to_jsonb(new)
  );

  return new;
end
$$;

do $$
begin
  if to_regclass('public.profiles') is not null then
    execute 'drop trigger if exists profiles_safety_guard on public.profiles';
    execute 'create trigger profiles_safety_guard
               before update on public.profiles
               for each row execute function public.safety_guard_profile()';
    execute 'drop trigger if exists profiles_safety_guard_insert on public.profiles';
    execute 'create trigger profiles_safety_guard_insert
               before insert on public.profiles
               for each row execute function public.safety_guard_profile()';
  end if;
end $$;

-- ============================================================================
-- SECTION 6 · VISIBILITY (RLS)
--
-- Inserts are NEVER blocked. Reads are filtered by a RESTRICTIVE policy that
-- ANDs with whatever permissive policy exists, so a broad `using (true)` feed
-- policy (drizzle 0026 creates one) cannot leak hidden rows.
-- ============================================================================

-- 6.1 Remove any policy that could block an INSERT.
do $$
declare
  p record;
begin
  for p in
    select schemaname, tablename, policyname
      from pg_policies
     where schemaname = 'public'
       and tablename in ('comments', 'videos', 'full_videos')
       and cmd in ('INSERT', 'ALL')
  loop
    execute format('drop policy if exists %I on %I.%I', p.policyname, p.schemaname, p.tablename);
    raise notice 'dropped insert-blocking policy % on %', p.policyname, p.tablename;
  end loop;
end $$;

drop policy if exists "hide moderated comments" on public.comments;
drop policy if exists "hide moderated videos" on public.videos;
drop policy if exists "hide moderated dms" on public.direct_messages;
drop policy if exists "hide moderated profiles" on public.profiles;

-- 6.2 COMMENTS
do $$
begin
  if to_regclass('public.comments') is not null then
    drop policy if exists "comments_insert_anyone" on public.comments;
    drop policy if exists "comments_select_visible" on public.comments;
    drop policy if exists "comments_select_own" on public.comments;
    drop policy if exists "comments_select_admin" on public.comments;
    drop policy if exists "comments_visibility_guard" on public.comments;

    create policy "comments_insert_anyone" on public.comments
      as permissive for insert to anon, authenticated
      with check (true);

    create policy "comments_select_visible" on public.comments
      as permissive for select to anon, authenticated
      using (hidden_at is null and coalesce(hidden, false) = false);

    create policy "comments_select_own" on public.comments
      as permissive for select to authenticated
      using (user_id = auth.uid());

    create policy "comments_select_admin" on public.comments
      as permissive for select to authenticated
      using (public.is_admin_uid(auth.uid()) or public.is_owner_uid(auth.uid()));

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

-- 6.3 VIDEOS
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

-- 6.4 FULL VIDEOS — no guard existed at all, so a hidden long-form video
--     stayed fully visible through "full_videos are viewable by everyone".
do $$
begin
  if to_regclass('public.full_videos') is not null then
    drop policy if exists "full_videos_select_visible" on public.full_videos;
    drop policy if exists "full_videos_select_own" on public.full_videos;
    drop policy if exists "full_videos_select_admin" on public.full_videos;
    drop policy if exists "full_videos_visibility_guard" on public.full_videos;

    create policy "full_videos_select_visible" on public.full_videos
      as permissive for select to anon, authenticated
      using (hidden_at is null and coalesce(hidden, false) = false);

    create policy "full_videos_select_own" on public.full_videos
      as permissive for select to authenticated
      using (user_id = auth.uid());

    create policy "full_videos_select_admin" on public.full_videos
      as permissive for select to authenticated
      using (public.is_admin_uid(auth.uid()) or public.is_owner_uid(auth.uid()));

    create policy "full_videos_visibility_guard" on public.full_videos
      as restrictive for select to anon, authenticated
      using (
        hidden_at is null
        or user_id = auth.uid()
        or public.is_admin_uid(auth.uid())
        or public.is_owner_uid(auth.uid())
      );
  end if;
end $$;

-- 6.5 PROFILES
do $$
begin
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

-- ============================================================================
-- SECTION 7 · ADMIN: LIST, RESTORE, KEEP
-- ============================================================================

-- Postgres will not let CREATE OR REPLACE change a function's return type, and
-- an older Auto Ban script shipped this function with fewer columns. Drop it
-- first so this runs on a database that already has the old version.
drop function if exists public.admin_hidden_content(integer);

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
  created_at timestamptz,
  -- Declared here even though they are only populated by the later migration.
  -- Postgres refuses to change a function's return type with CREATE OR
  -- REPLACE, so if these three columns are added later the script can never be
  -- re-run. Declaring them from the start keeps every step idempotent.
  status text,
  thumbnail_blurred boolean,
  body text
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not (public.is_admin_uid(auth.uid()) or public.is_owner_uid(auth.uid())) then
    return;
  end if;

  return query
  with items as (
    select
      'video'::text as ct,
      v.id as cid,
      v.username,
      v.user_id,
      v.thumbnail_url,
      v.video_url as media_url,
      left(coalesce(v.caption, ''), 280) as preview,
      v.hidden_reason as reason,
      v.hidden_at,
      coalesce(v.banned_by, v.hidden_by, 'Auto Ban') as banned_by,
      coalesce(v.likes_count, 0)::int as likes,
      coalesce(v.views_count, 0)::int as views,
      v.created_at
    from public.videos v
    where coalesce(v.hidden, false) = true or v.hidden_at is not null

    union all

    select
      'full_video'::text,
      f.id,
      f.username,
      f.user_id,
      f.thumbnail_url,
      f.video_url,
      left(coalesce(f.title, '') || ' — ' || coalesce(f.description, ''), 280),
      f.hidden_reason,
      f.hidden_at,
      coalesce(f.banned_by, f.hidden_by, 'Auto Ban'),
      0,
      coalesce(f.views, 0)::int,
      f.created_at
    from public.full_videos f
    where coalesce(f.hidden, false) = true or f.hidden_at is not null

    union all

    select
      'comment'::text,
      c.id,
      c.username,
      coalesce(c.user_id, (select p.id from public.profiles p
                            where public.norm_handle(p.handle) = public.norm_handle(c.username)
                            limit 1)),
      null::text,
      null::text,
      left(coalesce(to_jsonb(c)->>'body', to_jsonb(c)->>'text', to_jsonb(c)->>'content', ''), 280),
      c.hidden_reason,
      c.hidden_at,
      coalesce(c.banned_by, 'Auto Ban'),
      0,
      0,
      c.created_at
    from public.comments c
    where coalesce(c.hidden, false) = true or c.hidden_at is not null

    union all

    select
      'profile'::text,
      p.id,
      p.handle,
      p.id,
      null::text,
      null::text,
      left(coalesce(p.bio, ''), 280),
      p.hidden_reason,
      p.hidden_at,
      coalesce(p.banned_by, 'Auto Ban'),
      0,
      0,
      p.created_at
    from public.profiles p
    where coalesce(p.hidden, false) = true or p.hidden_at is not null
  )
  select
    i.ct,
    i.cid,
    i.username,
    i.user_id,
    i.thumbnail_url,
    i.media_url,
    i.preview,
    i.reason,
    i.hidden_at,
    i.banned_by,
    null::text as reported_by,
    null::text as report_reason,
    i.likes,
    i.views,
    i.created_at,
    'hidden'::text as status,
    false as thumbnail_blurred,
    null::text as body
  from items i
  order by i.hidden_at desc nulls last
  limit coalesce(_limit, 500);
end
$$;

revoke all on function public.admin_hidden_content(integer) from public, anon;
grant execute on function public.admin_hidden_content(integer) to authenticated, service_role;

-- 7.1 Restore one item (now understands full_video).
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
begin
  if not (public.is_admin_uid(v_me) or public.is_owner_uid(v_me)) then
    return jsonb_build_object('ok', false, 'error', 'Admins only');
  end if;

  if _content_type = 'video' then
    update public.videos
       set hidden = false, hidden_at = null, hidden_reason = null, banned_by = null
     where id = _content_id
     returning user_id, username into v_user_id, v_username;
    v_video_id := _content_id;

  elsif _content_type = 'full_video' then
    update public.full_videos
       set hidden = false, hidden_at = null, hidden_reason = null, banned_by = null
     where id = _content_id
     returning user_id, username into v_user_id, v_username;
    v_video_id := _content_id;

  elsif _content_type = 'comment' then
    update public.comments
       set hidden = false, hidden_at = null, hidden_reason = null, banned_by = null
     where id = _content_id
     returning user_id, username into v_user_id, v_username;
    if v_user_id is null and v_username is not null then
      select p.id into v_user_id from public.profiles p
       where public.norm_handle(p.handle) = public.norm_handle(v_username) limit 1;
    end if;

  elsif _content_type = 'profile' then
    update public.profiles
       set hidden = false, hidden_at = null, hidden_reason = null, banned_by = null
     where id = _content_id
     returning id, handle into v_user_id, v_username;

  else
    return jsonb_build_object('ok', false, 'error', 'Unknown content type');
  end if;

  insert into public.moderation_allowlist (content_type, content_id, reason, allowed_by)
  values (_content_type, _content_id, 'Restored by admin', coalesce(v_username, 'Admin'))
  on conflict (content_type, content_id) do nothing;

  begin
    update public.hidden_content
       set restored_at = now(), restored_by = coalesce(v_username, 'Admin')
     where content_type = _content_type and content_id = _content_id;
  exception when others then null;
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

  perform public.safety_log(
    v_user_id, v_username, 'content_restored', null, _content_type, _content_id, null
  );

  return jsonb_build_object('ok', true, 'restored', true);
end
$$;

revoke all on function public.admin_restore_hidden(text, uuid) from public, anon;
grant execute on function public.admin_restore_hidden(text, uuid) to authenticated, service_role;

-- 7.2 Keep hidden (records the review so the sweep leaves it alone).
create or replace function public.admin_keep_hidden(_content_type text, _content_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
begin
  if not (public.is_admin_uid(v_me) or public.is_owner_uid(v_me)) then
    return jsonb_build_object('ok', false, 'error', 'Admins only');
  end if;

  insert into public.moderation_allowlist (content_type, content_id, reason, allowed_by)
  values (_content_type, _content_id, 'Kept hidden by admin', 'Admin')
  on conflict (content_type, content_id) do nothing;

  perform public.safety_log(null, null, 'kept_hidden', null, _content_type, _content_id, null);

  return jsonb_build_object('ok', true, 'kept_hidden', true);
end
$$;

revoke all on function public.admin_keep_hidden(text, uuid) from public, anon;
grant execute on function public.admin_keep_hidden(text, uuid) to authenticated, service_role;

-- 7.3 Restore everything Auto Ban hid.
create or replace function public.admin_restore_all_auto_banned()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  n_videos int := 0;
  n_full int := 0;
  n_comments int := 0;
begin
  if not (public.is_admin_uid(v_me) or public.is_owner_uid(v_me)) then
    return jsonb_build_object('ok', false, 'error', 'Admins only');
  end if;

  with upd as (
    update public.videos
       set hidden = false, hidden_at = null, hidden_reason = null, banned_by = null
     where coalesce(hidden, false) = true
       and coalesce(banned_by, hidden_by, '') = 'Auto Ban'
    returning id
  )
  select count(*) into n_videos from upd;

  with upd as (
    update public.full_videos
       set hidden = false, hidden_at = null, hidden_reason = null, banned_by = null
     where coalesce(hidden, false) = true
       and coalesce(banned_by, hidden_by, '') = 'Auto Ban'
    returning id
  )
  select count(*) into n_full from upd;

  with upd as (
    update public.comments
       set hidden = false, hidden_at = null, hidden_reason = null, banned_by = null
     where coalesce(hidden, false) = true
       and coalesce(banned_by, '') = 'Auto Ban'
    returning id
  )
  select count(*) into n_comments from upd;

  update public.hidden_content
     set restored_at = now(), restored_by = 'Admin'
   where restored_at is null;

  perform public.safety_log(null, null, 'restore_all', null, 'all', null, null);

  return jsonb_build_object(
    'ok', true,
    'restored', n_videos + n_full + n_comments,
    'videos', n_videos,
    'full_videos', n_full,
    'comments', n_comments
  );
end
$$;

revoke all on function public.admin_restore_all_auto_banned() from public, anon;
grant execute on function public.admin_restore_all_auto_banned() to authenticated, service_role;

-- ============================================================================
-- SECTION 8 · BACKFILL SWEEP
--
-- Fixing the classifier only protects NEW posts. This re-scans everything
-- already in the database and hides whatever should have been taken down.
-- Safe to re-run: allow-listed (restored / kept-hidden) rows are skipped.
-- ============================================================================

create or replace function public.safety_sweep(_limit integer default 5000)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  kind text;
  n_videos int := 0;
  n_full int := 0;
  n_comments int := 0;
  n_profiles int := 0;
  v_text text;
  v_owner uuid;
begin
  -- Only admins, the owner, or the service role may run a sweep.
  if auth.uid() is not null
     and not (public.is_admin_uid(auth.uid()) or public.is_owner_uid(auth.uid())) then
    return jsonb_build_object('ok', false, 'error', 'Admins only');
  end if;

  -- 8.1 Short videos
  for r in
    select v.id, v.user_id, v.username, coalesce(v.caption, '') as body
      from public.videos v
     where coalesce(v.hidden, false) = false
       and v.hidden_at is null
       and not public.safety_is_allowlisted('video', v.id)
       and nullif(coalesce(to_jsonb(v)->>'source_id', ''), '') is null
       and coalesce(to_jsonb(v)->>'source_url', '') = ''
       and coalesce((to_jsonb(v)->>'is_tiktok')::boolean, false) = false
     limit _limit
  loop
    if public.is_owner_uid(r.user_id) then
      continue;
    end if;

    kind := public.safety_classify(r.body, 'caption');
    if kind is null then
      continue;
    end if;

    update public.videos
       set hidden = true,
           hidden_at = now(),
           hidden_reason = 'Auto Ban: ' || public.safety_reason(kind),
           hidden_by = 'Auto Ban',
           banned_by = 'Auto Ban'
     where id = r.id;

    perform public.safety_log(r.user_id, r.username, 'video_hidden', kind, 'video', r.id, r.body);
    perform public.safety_mirror_hidden(
      'video', r.id, r.user_id, r.username,
      'Auto Ban: ' || public.safety_reason(kind),
      (select to_jsonb(v) from public.videos v where v.id = r.id)
    );
    n_videos := n_videos + 1;
  end loop;

  -- 8.2 Full videos
  if to_regclass('public.full_videos') is not null then
    for r in
      select f.id, f.user_id, f.username,
             coalesce(f.title, '') || ' ' || coalesce(f.description, '') as body
        from public.full_videos f
       where coalesce(f.hidden, false) = false
         and f.hidden_at is null
         and not public.safety_is_allowlisted('full_video', f.id)
       limit _limit
    loop
      if public.is_owner_uid(r.user_id) then
        continue;
      end if;

      kind := public.safety_classify(r.body, 'caption');
      if kind is null then
        continue;
      end if;

      update public.full_videos
         set hidden = true,
             hidden_at = now(),
             hidden_reason = 'Auto Ban: ' || public.safety_reason(kind),
             hidden_by = 'Auto Ban',
             banned_by = 'Auto Ban'
       where id = r.id;

      perform public.safety_log(r.user_id, r.username, 'full_video_hidden', kind, 'full_video', r.id, r.body);
      perform public.safety_mirror_hidden(
        'full_video', r.id, r.user_id, r.username,
        'Auto Ban: ' || public.safety_reason(kind),
        (select to_jsonb(f) from public.full_videos f where f.id = r.id)
      );
      n_full := n_full + 1;
    end loop;
  end if;

  -- 8.3 Comments
  for r in
    select c.id,
           nullif(to_jsonb(c)->>'user_id', '')::uuid as user_id,
           to_jsonb(c)->>'username' as username,
           coalesce(to_jsonb(c)->>'body', to_jsonb(c)->>'text', to_jsonb(c)->>'content', '') as body
      from public.comments c
     where coalesce(c.hidden, false) = false
       and c.hidden_at is null
       and not public.safety_is_allowlisted('comment', c.id)
     limit _limit
  loop
    v_owner := r.user_id;
    if v_owner is null and r.username is not null then
      select p.id into v_owner from public.profiles p
       where public.norm_handle(p.handle) = public.norm_handle(r.username) limit 1;
    end if;

    if public.is_owner_uid(v_owner) then
      continue;
    end if;

    kind := public.safety_classify(r.body, 'comment');
    if kind is null then
      continue;
    end if;

    update public.comments
       set hidden = true,
           hidden_at = now(),
           hidden_reason = 'Auto Ban: ' || public.safety_reason(kind),
           banned_by = 'Auto Ban'
     where id = r.id;

    perform public.safety_log(v_owner, r.username, 'comment_hidden', kind, 'comment', r.id, r.body);
    perform public.safety_mirror_hidden(
      'comment', r.id, v_owner, r.username,
      'Auto Ban: ' || public.safety_reason(kind),
      (select to_jsonb(c) from public.comments c where c.id = r.id)
    );
    n_comments := n_comments + 1;
  end loop;

  -- 8.4 Profile bios
  if to_regclass('public.profiles') is not null then
    for r in
      select p.id, p.handle,
             coalesce(p.bio, '') || ' ' || coalesce(p.display_name, '') as body
        from public.profiles p
       where coalesce(p.hidden, false) = false
         and p.hidden_at is null
         and not public.safety_is_allowlisted('profile', p.id)
       limit _limit
    loop
      if public.is_owner_uid(r.id) then
        continue;
      end if;

      kind := public.safety_classify(r.body, 'profile');
      if kind is null then
        continue;
      end if;

      update public.profiles
         set hidden = true,
             hidden_at = now(),
             hidden_reason = 'Auto Ban: ' || public.safety_reason(kind),
             banned_by = 'Auto Ban'
       where id = r.id;

      perform public.safety_log(r.id, r.handle, 'profile_hidden', kind, 'profile', r.id, r.body);
      perform public.safety_mirror_hidden(
        'profile', r.id, r.id, r.handle,
        'Auto Ban: ' || public.safety_reason(kind),
        (select to_jsonb(p) from public.profiles p where p.id = r.id)
      );
      n_profiles := n_profiles + 1;
    end loop;
  end if;

  return jsonb_build_object(
    'ok', true,
    'videos', n_videos,
    'full_videos', n_full,
    'comments', n_comments,
    'profiles', n_profiles,
    'total', n_videos + n_full + n_comments + n_profiles
  );
end
$$;

revoke all on function public.safety_sweep(integer) from public, anon;
grant execute on function public.safety_sweep(integer) to authenticated, service_role;

-- ============================================================================
-- SECTION 9 · VERIFY
-- Run this after the migration to confirm the guards are installed.
-- Expect 5+ rows (videos, comments, full_videos, profiles).
-- ============================================================================

do $$
declare
  n int;
begin
  select count(*) into n
    from pg_trigger
   where not tgisinternal
     and tgname like '%safety_guard%';

  if n = 0 then
    raise warning 'Auto Ban: no safety triggers found — something went wrong.';
  else
    raise notice 'Auto Ban installed: % safety trigger(s) active.', n;
  end if;
end $$;

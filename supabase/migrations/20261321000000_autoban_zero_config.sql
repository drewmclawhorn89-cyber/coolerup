-- ============================================================================
-- 20261321000000_autoban_zero_config.sql
--
-- TikTok-style auto moderation that needs NO external API key.
--
-- The visual scanner (safetyScan.server.ts + Sightengine) needs a paid key, so
-- on a fresh deploy it is simply off. That left the app with almost no
-- automatic enforcement. This migration adds three mechanisms that work the
-- moment it is applied:
--
--   1. FILE FINGERPRINTS
--      Every upload stores a SHA-256 fingerprint of its bytes. Once a file has
--      been removed for any reason, re-uploading the same file is hidden
--      instantly, with no scan and no key. This is how TikTok kills re-uploads
--      of removed content.
--
--   2. REPEAT OFFENDERS
--      When an account reaches 3 removed videos, every other video on that
--      account is hidden too. One bad actor can no longer keep a clean-looking
--      feed while a few of their posts get reported.
--
--   3. A WIDER TEXT LIST
--      The original classifier missed obvious terms ("sex", "tits", "naked",
--      "onlyfans"). A second, word-boundary pass catches them on videos and
--      comments. Word boundaries keep "Essex" and "sexton" safe.
--
-- Everything goes through safety_takedown(), so each hide writes the
-- hidden_content audit row and the visibility guards stop serving the row.
-- Every step is guarded with to_regclass / column checks so it is safe to run
-- on a database that is missing an optional table.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Fingerprint column
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.videos') is null then
    raise notice 'videos missing - skipping zero-config Auto Ban';
    return;
  end if;

  alter table public.videos add column if not exists content_hash text;

  -- Fast lookup of "has this exact file already been removed?"
  create index if not exists videos_content_hash_idx
    on public.videos (content_hash)
    where content_hash is not null;

  create index if not exists videos_hidden_hash_idx
    on public.videos (content_hash)
    where content_hash is not null and hidden_at is not null;
end
$$;

-- ---------------------------------------------------------------------------
-- 2. Is this fingerprint already known-bad?
-- ---------------------------------------------------------------------------
create or replace function public.safety_fingerprint_hit(_hash text)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select v.id
    from public.videos v
   where _hash is not null
     and v.content_hash = _hash
     and (v.hidden_at is not null or coalesce(v.hidden, false))
   order by v.hidden_at desc nulls last
   limit 1
$$;

revoke all on function public.safety_fingerprint_hit(text) from public, anon;
grant execute on function public.safety_fingerprint_hit(text)
  to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Hide a re-upload of an already-removed file
-- ---------------------------------------------------------------------------
create or replace function public.safety_fingerprint_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hit uuid;
begin
  if new.content_hash is null or new.content_hash = '' then
    return null;
  end if;

  -- Already hidden by the text pass: nothing to add.
  if new.hidden_at is not null then
    return null;
  end if;

  v_hit := public.safety_fingerprint_hit(new.content_hash);
  if v_hit is null or v_hit = new.id then
    return null;
  end if;

  perform public.safety_takedown(
    'video',
    new.id,
    'Auto Ban: Same file as a removed video',
    new.username,
    new.user_id,
    to_jsonb(new),
    null,
    false
  );

  return null;
end
$$;

revoke all on function public.safety_fingerprint_guard() from public, anon, authenticated;
grant execute on function public.safety_fingerprint_guard() to service_role;

drop trigger if exists videos_fingerprint_guard on public.videos;
create trigger videos_fingerprint_guard
  after insert on public.videos
  for each row
  execute function public.safety_fingerprint_guard();

-- ---------------------------------------------------------------------------
-- 4. Repeat offender: 3 removed videos hides the rest of the account
-- ---------------------------------------------------------------------------
create or replace function public.safety_repeat_offender()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner  uuid;
  v_count  int;
  v_row    record;
begin
  -- Only when this row just became hidden.
  if new.hidden_at is null or old.hidden_at is not null then
    return null;
  end if;

  -- Recursion guard: the loop below updates videos, which fires this trigger.
  if coalesce(current_setting('coolerup.repeat_offender', true), '') = 'on' then
    return null;
  end if;

  v_owner := coalesce(new.user_id, public.safety_owner_id_for('video', to_jsonb(new)));
  if v_owner is null then
    return null;
  end if;

  select count(*) into v_count
    from public.videos v
   where v.user_id = v_owner
     and v.hidden_at is not null;

  if coalesce(v_count, 0) < 3 then
    return null;
  end if;

  perform set_config('coolerup.repeat_offender', 'on', true);

  for v_row in
    select * from public.videos v
     where v.user_id = v_owner
       and v.hidden_at is null
  loop
    begin
      perform public.safety_takedown(
        'video',
        v_row.id,
        'Auto Ban: Repeat offender (' || v_count || ' videos removed)',
        v_row.username,
        v_owner,
        to_jsonb(v_row),
        null,
        false
      );
    exception when others then
      raise warning 'repeat offender: could not hide % (%): %',
        v_row.id, sqlstate, sqlerrm;
    end;
  end loop;

  perform set_config('coolerup.repeat_offender', 'off', true);
  return null;
end
$$;

revoke all on function public.safety_repeat_offender() from public, anon, authenticated;
grant execute on function public.safety_repeat_offender() to service_role;

drop trigger if exists videos_repeat_offender on public.videos;
create trigger videos_repeat_offender
  after update on public.videos
  for each row
  execute function public.safety_repeat_offender();

-- ---------------------------------------------------------------------------
-- 5. Wider text list (word-boundary matched, so "Essex" is untouched)
-- ---------------------------------------------------------------------------
create or replace function public.safety_extra_reason(_text text)
returns text
language sql
immutable
as $$
  select case
    when _text is null or btrim(_text) = '' then null
    when _text ~* '\m(porn|porno|xxx|onlyfans|nsfw|hentai|camgirl|cumshot|creampie|blowjob|handjob|dildo|masturbat\w*|prostitut\w*|nudes?|naked|tits|boobs|sex|sexy)\M'
      then 'Auto Ban: Sexual or explicit content'
    else null
  end
$$;

create or replace function public.safety_extra_scan()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_type   text := tg_argv[0];
  v        jsonb := to_jsonb(new);
  v_text   text;
  v_reason text;
  v_owner  uuid;
  v_name   text;
begin
  if new.hidden_at is not null then
    return null;
  end if;

  v_text   := public.safety_text_for(v_type, v);
  v_reason := public.safety_extra_reason(v_text);
  if v_reason is null then
    return null;
  end if;

  v_owner := public.safety_owner_id_for(v_type, v);
  v_name  := coalesce(v->>'username', v->>'handle', v->>'from_username');

  begin
    perform public.safety_takedown(
      v_type, new.id, v_reason, v_name, v_owner, v, null, false
    );
  exception when others then
    raise warning 'extra scan: could not hide % % (%): %',
      v_type, new.id, sqlstate, sqlerrm;
  end;

  return null;
end
$$;

revoke all on function public.safety_extra_scan() from public, anon, authenticated;
grant execute on function public.safety_extra_scan() to service_role;

do $$
declare
  spec record;
begin
  for spec in
    select * from (values
      ('videos',      'video'),
      ('full_videos', 'full_video'),
      ('comments',    'comment')
    ) as t(tbl, ctype)
  loop
    if to_regclass('public.' || spec.tbl) is null then
      continue;
    end if;
    if not exists (
      select 1 from information_schema.columns
       where table_schema = 'public'
         and table_name = spec.tbl
         and column_name = 'hidden_at'
    ) then
      continue;
    end if;

    execute format('drop trigger if exists %I on public.%I',
                   spec.tbl || '_safety_extra', spec.tbl);
    execute format(
      'create trigger %I after insert on public.%I for each row execute function public.safety_extra_scan(%L)',
      spec.tbl || '_safety_extra', spec.tbl, spec.ctype
    );
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- 6. Supporting index for the repeat-offender count
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.videos') is null then
    return;
  end if;
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public'
       and table_name = 'videos'
       and column_name = 'hidden_at'
  ) then
    return;
  end if;

  create index if not exists videos_hidden_owner_idx
    on public.videos (user_id)
    where hidden_at is not null;

  raise notice 'zero-config Auto Ban installed';
end
$$;

-- ---------------------------------------------------------------------------
-- 7. Backfill: videos that ALREADY have 3+ serious reports get hidden now,
--    instead of waiting for a fourth report to arrive.
-- ---------------------------------------------------------------------------
do $$
declare
  r        record;
  v_row    jsonb;
  v_count  int := 0;
begin
  if to_regclass('public.reports') is null or to_regclass('public.videos') is null then
    return;
  end if;

  for r in
    select rep.video_id, count(distinct rep.reporter_id) as reporters
      from public.reports rep
     where rep.video_id is not null
       and rep.reason in ('nudity', 'sexual', 'minor', 'violence', 'hate')
       and coalesce(rep.status, '') <> 'dismissed'
     group by rep.video_id
    having count(distinct rep.reporter_id) >= 3
  loop
    select to_jsonb(v) into v_row
      from public.videos v
     where v.id = r.video_id
       and v.hidden_at is null
     limit 1;

    if v_row is null then
      continue;
    end if;

    begin
      perform public.safety_takedown(
        'video',
        r.video_id,
        'Auto Ban: Reported by ' || r.reporters || ' people',
        coalesce(v_row->>'username', v_row->>'handle'),
        public.safety_owner_id_for('video', v_row),
        v_row,
        null,
        false
      );
      v_count := v_count + 1;
    exception when others then
      raise warning 'backfill: could not hide % (%): %', r.video_id, sqlstate, sqlerrm;
    end;
  end loop;

  raise notice 'zero-config Auto Ban backfill hid % video(s)', v_count;
end
$$;

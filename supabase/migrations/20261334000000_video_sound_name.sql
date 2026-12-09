-- Persist the resolved sound_name on every video so iPhone, Android, and web
-- always display and group by the exact same sound name from the database.
--
-- Rules enforced at both app and database levels:
--   - External imports (YouTube, TikTok, Pexels, etc.) keep their source
--     song/audio name or original external video title — never an uploader's
--     caption like "JJ" or "Original sound - @uploader".
--   - Coolerup original recordings/uploads with no picked song/sound use
--     "Original sound - @username" — never the video caption.
--   - Borrowed sounds (including YouTube songs) keep the sound's real title.

alter table public.videos add column if not exists sound_name text;
create index if not exists videos_sound_name_idx on public.videos (sound_name);

do $$
begin
  if to_regclass('public.full_videos') is not null then
    alter table public.full_videos add column if not exists sound_name text;
    create index if not exists full_videos_sound_name_idx on public.full_videos (sound_name);
  end if;
end $$;

-- Extract clean caption text without internal [[song:...]], [[full]], [[baked]] tags.
create or replace function public.clean_video_caption(_caption text)
returns text
language sql
immutable
as $$
  select nullif(
    btrim(
      regexp_replace(
        coalesce(_caption, ''),
        '\s*\[\[(song:[^\]]*|full|baked)\]\]\s*',
        '',
        'gi'
      )
    ),
    ''
  );
$$;

-- Extract song title from a photo's [[song:id|title|artist]] marker if present.
create or replace function public.song_name_from_caption(_caption text)
returns text
language plpgsql
immutable
as $$
declare
  m text[];
  t text;
  a text;
begin
  m := regexp_match(coalesce(_caption, ''), '\[\[song:[^|\]]+\|([^|\]]*)\|([^\]]*)\]\]');
  if m is null then
    return null;
  end if;
  t := nullif(btrim(m[1]), '');
  a := nullif(btrim(m[2]), '');
  if t is null then
    return null;
  end if;
  if a is not null then
    return left(t || ' · ' || a, 140);
  end if;
  return left(t, 140);
end;
$$;

-- Compute the canonical sound_name for a videos row.
create or replace function public.resolve_video_sound_name(_v public.videos)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  chosen text;
  handle text;
  song_name text;
  clean_cap text;
begin
  -- 1. Explicitly persisted sound_name always wins.
  if nullif(btrim(_v.sound_name), '') is not null then
    return left(btrim(_v.sound_name), 140);
  end if;

  -- 2. Photo/post embedded song marker.
  song_name := public.song_name_from_caption(_v.caption);
  if song_name is not null then
    return song_name;
  end if;

  -- 3. Explicit borrowed sound row (not this video's own auto-created row).
  if _v.sound_id is not null then
    select nullif(btrim(s.title), '')
      into chosen
      from public.sounds s
     where s.id = _v.sound_id
       and s.original_video_id is distinct from _v.id;
    if chosen is not null then
      return left(chosen, 140);
    end if;
  end if;

  handle := coalesce(nullif(btrim(_v.username), ''), 'creator');
  clean_cap := public.clean_video_caption(_v.caption);

  -- 4. External imports (TikTok, YouTube, Pexels, etc.) fall back to source title.
  if coalesce(_v.is_tiktok, false) or nullif(btrim(_v.source_provider), '') is not null then
    if clean_cap is not null then
      return left(clean_cap, 140);
    end if;
    return left('Original sound - @' || coalesce(nullif(btrim(_v.tiktok_author), ''), handle), 140);
  end if;

  -- 5. Coolerup original recording / upload with no song.
  return left('Original sound - @' || handle, 140);
end;
$$;

-- Update create_sound_from_video to preserve ownership checks, populate
-- videos.sound_name, and avoid copying plain user captions onto original sounds.
create or replace function public.create_sound_from_video(_video_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.videos%rowtype;
  s_id uuid;
  resolved_name text;
begin
  select * into v from public.videos where id = _video_id;
  if not found then
    return null;
  end if;

  -- Only the owner (or a trusted server call) may create/sync the sound.
  if auth.uid() is not null
     and v.user_id is distinct from auth.uid()
     and not public.is_admin()
     and not exists (
       select 1 from public.profiles p
       where p.id = auth.uid() and p.handle = v.username
     ) then
    raise exception 'not your video';
  end if;

  resolved_name := public.resolve_video_sound_name(v);

  if nullif(btrim(v.sound_name), '') is null and resolved_name is not null then
    update public.videos
       set sound_name = resolved_name
     where id = v.id;
  end if;

  -- Photos have no audio track row in sounds.
  if v.video_url ~* '\.(jpe?g|png|webp|gif|avif)(\?|#|$)' then
    return null;
  end if;

  insert into public.sounds (original_video_id, audio_url, title, creator_username, uses_count, user_id)
  values (
    v.id,
    v.video_url,
    left(resolved_name, 140),
    v.username,
    case when v.sound_id is null then 1 else 0 end,
    v.user_id
  )
  on conflict (original_video_id) do update
    set audio_url = excluded.audio_url,
        title = case
          when nullif(btrim(v.sound_name), '') is not null then left(btrim(v.sound_name), 140)
          else coalesce(nullif(public.sounds.title, ''), excluded.title)
        end,
        creator_username = excluded.creator_username,
        user_id = coalesce(public.sounds.user_id, excluded.user_id)
  returning id into s_id;

  update public.videos
     set sound_id = s_id
   where id = v.id
     and (sound_id is null or sound_id = s_id);

  return s_id;
end;
$$;

grant execute on function public.create_sound_from_video(uuid) to anon, authenticated;

-- Keep videos.sound_name synchronized whenever set_video_sound attaches or clears a sound.
create or replace function public.set_video_sound(_video_id uuid, _sound_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.videos%rowtype;
  old_id uuid;
  next_title text;
  fallback_name text;
begin
  select * into v from public.videos where id = _video_id for update;
  if not found then
    raise exception 'video not found';
  end if;

  if auth.uid() is not null
     and v.user_id is distinct from auth.uid()
     and not public.is_admin()
     and not exists (
       select 1 from public.profiles p
       where p.id = auth.uid() and p.handle = v.username
     ) then
    raise exception 'not your video';
  end if;

  if _sound_id is not null then
    select title into next_title from public.sounds where id = _sound_id;
    if not found then
      raise exception 'sound not found';
    end if;
  end if;

  old_id := v.sound_id;
  if old_id is not distinct from _sound_id then
    return;
  end if;

  if _sound_id is not null then
    fallback_name := left(btrim(next_title), 140);
  elsif coalesce(v.is_tiktok, false) or nullif(btrim(v.source_provider), '') is not null then
    fallback_name := coalesce(
      public.clean_video_caption(v.caption),
      'Original sound - @' || coalesce(nullif(btrim(v.tiktok_author), ''), nullif(btrim(v.username), ''), 'creator')
    );
  else
    fallback_name := 'Original sound - @' || coalesce(nullif(btrim(v.username), ''), 'creator');
  end if;

  update public.videos
     set sound_id = _sound_id,
         sound_name = left(fallback_name, 140)
   where id = _video_id;

  if old_id is not null then
    update public.sounds
       set uses_count = greatest(0, uses_count - 1)
     where id = old_id;
  end if;

  if _sound_id is not null then
    update public.sounds
       set uses_count = uses_count + 1
     where id = _sound_id;
  end if;
end;
$$;

grant execute on function public.set_video_sound(uuid, uuid) to anon, authenticated;

-- Backfill existing videos.sound_name cleanly without deleting anything.
update public.videos v
   set sound_name = public.resolve_video_sound_name(v)
 where v.sound_name is null or btrim(v.sound_name) = '';

-- Fix older auto-created own sound rows that copied plain captions like "JJ"
-- onto Coolerup original recordings (leave borrowed sounds & external imports untouched).
update public.sounds s
   set title = left('Original sound - @' || coalesce(nullif(btrim(v.username), ''), 'creator'), 140)
  from public.videos v
 where s.original_video_id = v.id
   and coalesce(v.is_tiktok, false) = false
   and nullif(btrim(v.source_provider), '') is null
   and public.song_name_from_caption(v.caption) is null
   and public.clean_video_caption(v.caption) is not null
   and btrim(s.title) = public.clean_video_caption(v.caption);

-- Backfill full_videos.sound_name for YouTube videos.
do $$
begin
  if to_regclass('public.full_videos') is not null then
    update public.full_videos
       set sound_name = left(btrim(title), 140)
     where is_youtube = true
       and (sound_name is null or btrim(sound_name) = '')
       and nullif(btrim(title), '') is not null;
  end if;
end $$;

notify pgrst, 'reload schema';

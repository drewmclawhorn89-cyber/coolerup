-- Fix OLD videos' provenance so external TikTok, YouTube, Instagram, Facebook,
-- Snapchat, and other-platform videos never get a Coolerup watermark on download.
-- Additive/safe backfill only: never deletes any videos, likes, follows, or comments.

alter table public.videos
  add column if not exists has_external_watermark boolean,
  add column if not exists original_source text;

alter table public.full_videos
  add column if not exists has_external_watermark boolean,
  add column if not exists original_source text;

-- 1. Old TikTok videos: video_url, source_link/source_url, caption, or TikTok sync columns.
update public.videos
set
  has_external_watermark = true,
  original_source = 'tiktok'
where
  coalesce(is_tiktok, false) = true
  or nullif(btrim(coalesce(tiktok_id, '')), '') is not null
  or coalesce(video_url, '') ilike '%tiktok%'
  or coalesce(to_jsonb(videos)->>'source_link', '') ilike '%tiktok%'
  or coalesce(to_jsonb(videos)->>'source_url', '') ilike '%tiktok%'
  or coalesce(source_provider, '') ilike '%tiktok%'
  or coalesce(caption, '') ilike '%tiktok%';

-- 2. Old YouTube videos: video_url or source_link/source_url or provider.
update public.videos
set
  has_external_watermark = true,
  original_source = 'youtube'
where
  coalesce(original_source, '') <> 'tiktok'
  and (
    coalesce(video_url, '') ilike '%youtube%'
    or coalesce(video_url, '') ilike '%youtu.be%'
    or coalesce(to_jsonb(videos)->>'source_link', '') ilike '%youtube%'
    or coalesce(to_jsonb(videos)->>'source_link', '') ilike '%youtu.be%'
    or coalesce(to_jsonb(videos)->>'source_url', '') ilike '%youtube%'
    or coalesce(to_jsonb(videos)->>'source_url', '') ilike '%youtu.be%'
    or coalesce(source_provider, '') ilike '%youtube%'
  );

-- 3. Old other-platform or non-Coolerup external videos:
--    - explicit other platform domains (instagram, facebook, snapchat, capcut, etc.)
--    - any row with source_link / source_url / external source_provider
--    - any row where original_source is empty/null (or defaulted to 'coolerup') and the video
--      was NOT recorded or uploaded directly into Coolerup storage with no link.
update public.videos
set
  has_external_watermark = true,
  original_source = 'other'
where
  coalesce(original_source, '') not in ('tiktok', 'youtube')
  and (
    coalesce(video_url, '') ~* '(instagram|instagr\.am|facebook|fb\.watch|snapchat|capcut|threads\.net|vimeo|reddit|twitch|pexels)'
    or nullif(btrim(coalesce(to_jsonb(videos)->>'source_link', '')), '') is not null
    or nullif(btrim(coalesce(to_jsonb(videos)->>'source_url', '')), '') is not null
    or (
      nullif(btrim(coalesce(source_provider, '')), '') is not null
      and lower(btrim(source_provider)) <> 'coolerup'
    )
    or (
      (
        nullif(btrim(coalesce(original_source, '')), '') is null
        or lower(btrim(original_source)) = 'coolerup'
      )
      and coalesce(video_url, '') not ilike '%coolerup%'
      and coalesce(video_url, '') not ilike '%supabase%'
      and coalesce(video_url, '') not ilike 'storage:%'
    )
    or (
      has_external_watermark = true
      and (
        nullif(btrim(coalesce(original_source, '')), '') is null
        or lower(btrim(original_source)) = 'coolerup'
      )
    )
  );

-- Full-length videos backfill using the exact same provenance rules.
update public.full_videos
set
  has_external_watermark = true,
  original_source = 'tiktok'
where
  coalesce(is_tiktok, false) = true
  or nullif(btrim(coalesce(tiktok_id, '')), '') is not null
  or coalesce(video_url, '') ilike '%tiktok%'
  or coalesce(to_jsonb(full_videos)->>'source_link', '') ilike '%tiktok%'
  or coalesce(to_jsonb(full_videos)->>'source_url', '') ilike '%tiktok%'
  or coalesce(source_provider, '') ilike '%tiktok%'
  or coalesce(title, '') ilike '%tiktok%'
  or coalesce(description, '') ilike '%tiktok%';

update public.full_videos
set
  has_external_watermark = true,
  original_source = 'youtube'
where
  coalesce(original_source, '') <> 'tiktok'
  and (
    coalesce(is_youtube, false) = true
    or nullif(btrim(coalesce(youtube_id, '')), '') is not null
    or coalesce(video_url, '') ilike '%youtube%'
    or coalesce(video_url, '') ilike '%youtu.be%'
    or coalesce(to_jsonb(full_videos)->>'source_link', '') ilike '%youtube%'
    or coalesce(to_jsonb(full_videos)->>'source_link', '') ilike '%youtu.be%'
    or coalesce(to_jsonb(full_videos)->>'source_url', '') ilike '%youtube%'
    or coalesce(to_jsonb(full_videos)->>'source_url', '') ilike '%youtu.be%'
    or coalesce(source_provider, '') ilike '%youtube%'
  );

update public.full_videos
set
  has_external_watermark = true,
  original_source = 'other'
where
  coalesce(original_source, '') not in ('tiktok', 'youtube')
  and (
    coalesce(video_url, '') ~* '(instagram|instagr\.am|facebook|fb\.watch|snapchat|capcut|threads\.net|vimeo|reddit|twitch|pexels)'
    or nullif(btrim(coalesce(to_jsonb(full_videos)->>'source_link', '')), '') is not null
    or nullif(btrim(coalesce(to_jsonb(full_videos)->>'source_url', '')), '') is not null
    or (
      nullif(btrim(coalesce(source_provider, '')), '') is not null
      and lower(btrim(source_provider)) <> 'coolerup'
    )
    or (
      (
        nullif(btrim(coalesce(original_source, '')), '') is null
        or lower(btrim(original_source)) = 'coolerup'
      )
      and coalesce(video_url, '') not ilike '%coolerup%'
      and coalesce(video_url, '') not ilike '%supabase%'
      and coalesce(video_url, '') not ilike 'storage:%'
    )
    or (
      has_external_watermark = true
      and (
        nullif(btrim(coalesce(original_source, '')), '') is null
        or lower(btrim(original_source)) = 'coolerup'
      )
    )
  );

ALTER TABLE public.videos
  ADD COLUMN IF NOT EXISTS has_external_watermark boolean,
  ADD COLUMN IF NOT EXISTS original_source text;

ALTER TABLE public.full_videos
  ADD COLUMN IF NOT EXISTS has_external_watermark boolean,
  ADD COLUMN IF NOT EXISTS original_source text;

COMMENT ON COLUMN public.videos.original_source IS 'Where the creator said the video came from: coolerup, tiktok, youtube or other. NULL = posted before the source picker existed (unknown).';
COMMENT ON COLUMN public.videos.has_external_watermark IS 'True when the video already carries another app''s watermark, so downloads never add the Coolerup mark. NULL = unknown.';
COMMENT ON COLUMN public.full_videos.original_source IS 'Where the creator said the video came from: coolerup, tiktok, youtube or other. NULL = unknown.';
COMMENT ON COLUMN public.full_videos.has_external_watermark IS 'True when the video already carries another app''s watermark. NULL = unknown.';

UPDATE public.videos
SET has_external_watermark = true, original_source = 'tiktok'
WHERE original_source IS NULL
  AND (
    coalesce(is_tiktok, false) = true
    OR nullif(btrim(coalesce(tiktok_id, '')), '') IS NOT NULL
    OR coalesce(source_provider, '') ILIKE '%tiktok%'
    OR coalesce(video_url, '') ILIKE '%tiktok%'
    OR coalesce(to_jsonb(videos)->>'source_link', '') ILIKE '%tiktok%'
    OR coalesce(to_jsonb(videos)->>'source_url', '') ILIKE '%tiktok%'
    OR coalesce(caption, '') ILIKE '%tiktok%'
  );

UPDATE public.videos
SET has_external_watermark = true, original_source = 'youtube'
WHERE original_source IS NULL
  AND (
    coalesce(source_provider, '') ILIKE '%youtube%'
    OR coalesce(video_url, '') ILIKE '%youtube%'
    OR coalesce(video_url, '') ILIKE '%youtu.be%'
    OR coalesce(to_jsonb(videos)->>'source_link', '') ILIKE '%youtube%'
    OR coalesce(to_jsonb(videos)->>'source_link', '') ILIKE '%youtu.be%'
    OR coalesce(to_jsonb(videos)->>'source_url', '') ILIKE '%youtube%'
    OR coalesce(to_jsonb(videos)->>'source_url', '') ILIKE '%youtu.be%'
  );

UPDATE public.videos
SET has_external_watermark = true, original_source = 'other'
WHERE original_source IS NULL
  AND (
    coalesce(video_url, '') ~* '(instagram|instagr\.am|facebook|fb\.watch|snapchat|capcut|threads\.net)'
    OR coalesce(to_jsonb(videos)->>'source_link', '') ~* '(instagram|instagr\.am|facebook|fb\.watch|snapchat)'
    OR coalesce(to_jsonb(videos)->>'source_url', '') ~* '(instagram|instagr\.am|facebook|fb\.watch|snapchat)'
  );

UPDATE public.full_videos
SET has_external_watermark = true, original_source = 'tiktok'
WHERE original_source IS NULL
  AND (
    coalesce(is_tiktok, false) = true
    OR nullif(btrim(coalesce(tiktok_id, '')), '') IS NOT NULL
    OR coalesce(source_provider, '') ILIKE '%tiktok%'
    OR coalesce(video_url, '') ILIKE '%tiktok%'
    OR coalesce(to_jsonb(full_videos)->>'source_link', '') ILIKE '%tiktok%'
    OR coalesce(to_jsonb(full_videos)->>'source_url', '') ILIKE '%tiktok%'
    OR coalesce(title, '') ILIKE '%tiktok%'
    OR coalesce(description, '') ILIKE '%tiktok%'
  );

UPDATE public.full_videos
SET has_external_watermark = true, original_source = 'youtube'
WHERE original_source IS NULL
  AND (
    coalesce(is_youtube, false) = true
    OR nullif(btrim(coalesce(youtube_id, '')), '') IS NOT NULL
    OR coalesce(source_provider, '') ILIKE '%youtube%'
    OR coalesce(video_url, '') ILIKE '%youtube%'
    OR coalesce(video_url, '') ILIKE '%youtu.be%'
    OR coalesce(to_jsonb(full_videos)->>'source_link', '') ILIKE '%youtube%'
    OR coalesce(to_jsonb(full_videos)->>'source_url', '') ILIKE '%youtube%'
  );

ALTER TABLE public.videos
  ADD CONSTRAINT videos_original_source_check
  CHECK (original_source IS NULL OR original_source IN ('coolerup', 'tiktok', 'youtube', 'other'));

ALTER TABLE public.full_videos
  ADD CONSTRAINT full_videos_original_source_check
  CHECK (original_source IS NULL OR original_source IN ('coolerup', 'tiktok', 'youtube', 'other'));
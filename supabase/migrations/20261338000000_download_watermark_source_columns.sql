-- Ensure `has_external_watermark` and `original_source` exist on `videos` and
-- `full_videos` so download watermarking uses saved provenance instead of
-- slow/error-prone runtime image scanning. Additive only; never deletes rows.

alter table public.videos
  add column if not exists has_external_watermark boolean not null default false,
  add column if not exists original_source text not null default 'coolerup';

alter table public.full_videos
  add column if not exists has_external_watermark boolean not null default false,
  add column if not exists original_source text not null default 'coolerup';

-- Backfill external TikTok / YouTube / other rows safely without touching owner or engagement data.
update public.videos
set
  has_external_watermark = true,
  original_source = 'tiktok'
where (
    is_tiktok = true
    or video_url ilike '%tiktok%'
    or coalesce(source_provider, '') ilike '%tiktok%'
  )
  and (has_external_watermark = false or original_source = 'coolerup');

update public.videos
set
  has_external_watermark = true,
  original_source = 'youtube'
where (
    video_url ilike '%youtube.com%'
    or video_url ilike '%youtu.be%'
    or coalesce(source_provider, '') ilike '%youtube%'
  )
  and (has_external_watermark = false or original_source = 'coolerup');

update public.videos
set original_source = 'other'
where has_external_watermark = true
  and original_source = 'coolerup';

update public.full_videos
set
  has_external_watermark = true,
  original_source = 'youtube'
where is_youtube = true
  and (has_external_watermark = false or original_source = 'coolerup');

update public.full_videos
set
  has_external_watermark = true,
  original_source = 'tiktok'
where is_tiktok = true
  and (has_external_watermark = false or original_source = 'coolerup');

update public.full_videos
set original_source = 'other'
where has_external_watermark = true
  and original_source = 'coolerup';

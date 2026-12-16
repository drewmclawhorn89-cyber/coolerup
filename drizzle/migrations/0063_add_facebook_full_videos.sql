ALTER TABLE public.full_videos
  ADD COLUMN IF NOT EXISTS is_facebook boolean NOT NULL DEFAULT false;

ALTER TABLE public.full_videos
  ADD COLUMN IF NOT EXISTS facebook_url text;

ALTER TABLE public.full_videos
  ADD COLUMN IF NOT EXISTS source_provider text;

ALTER TABLE public.full_videos
  DROP CONSTRAINT IF EXISTS full_videos_original_source_check;

ALTER TABLE public.full_videos
  ADD CONSTRAINT full_videos_original_source_check
  CHECK (original_source IS NULL OR original_source IN ('coolerup', 'tiktok', 'youtube', 'facebook', 'other'));

ALTER TABLE public.full_videos
  DROP CONSTRAINT IF EXISTS full_video_no_youtube_ad;

ALTER TABLE public.full_videos
  ADD CONSTRAINT full_video_no_youtube_ad
  CHECK (
    ad_video_url IS NULL
    OR (
      coalesce(is_youtube, false) = false
      AND youtube_id IS NULL
      AND coalesce(is_facebook, false) = false
      AND facebook_url IS NULL
      AND coalesce(original_source, '') NOT IN ('youtube', 'facebook')
      AND coalesce(source_provider, '') <> 'facebook'
    )
  );

CREATE OR REPLACE FUNCTION public.guard_full_video_ad()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF new.ad_video_url IS NULL THEN
    RETURN new;
  END IF;

  IF coalesce(new.is_youtube, false) = true
     OR new.youtube_id IS NOT NULL
     OR coalesce(new.original_source, '') = 'youtube' THEN
    RAISE EXCEPTION 'Ads cannot be added to YouTube videos.' USING errcode = '23514';
  END IF;

  IF coalesce(new.is_facebook, false) = true
     OR new.facebook_url IS NOT NULL
     OR coalesce(new.original_source, '') = 'facebook'
     OR coalesce(new.source_provider, '') = 'facebook' THEN
    RAISE EXCEPTION 'Ads cannot be added to Facebook videos.' USING errcode = '23514';
  END IF;

  IF tg_op = 'UPDATE' THEN
    IF new.ad_video_url IS NOT DISTINCT FROM old.ad_video_url THEN
      RETURN new;
    END IF;
  END IF;

  IF new.ad_video_url !~ ('^storage:' || new.user_id::text || '/full-ads/[a-f0-9-]+\.(mp4|webm|ogg)$') THEN
    RAISE EXCEPTION 'Attach an ad uploaded by this video creator.' USING errcode = '23514';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM storage.objects
    WHERE bucket_id = 'videos'
      AND name = substring(new.ad_video_url FROM 9)
      AND metadata->>'mimetype' IN ('video/mp4', 'video/webm', 'video/ogg')
  ) THEN
    RAISE EXCEPTION 'Upload a video ad before attaching it.' USING errcode = '23514';
  END IF;

  RETURN new;
END
$$;

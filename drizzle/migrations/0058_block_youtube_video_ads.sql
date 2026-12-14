-- Block ads on YouTube videos at the database level and clear any legacy ad refs on YouTube rows.
update public.full_videos
set ad_video_url = null
where ad_video_url is not null
  and (is_youtube = true or youtube_id is not null or original_source = 'youtube');

alter table public.full_videos
  drop constraint if exists full_video_no_youtube_ad;

alter table public.full_videos
  add constraint full_video_no_youtube_ad
  check (
    ad_video_url is null
    or (
      coalesce(is_youtube, false) = false
      and youtube_id is null
      and coalesce(original_source, '') <> 'youtube'
    )
  );

create or replace function public.guard_full_video_ad()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.ad_video_url is null then
    return new;
  end if;

  if coalesce(new.is_youtube, false) = true
     or new.youtube_id is not null
     or coalesce(new.original_source, '') = 'youtube' then
    raise exception 'Ads cannot be added to YouTube videos.' using errcode = '23514';
  end if;

  if tg_op = 'UPDATE' then
    if new.ad_video_url is not distinct from old.ad_video_url then
      return new;
    end if;
  end if;

  if new.ad_video_url !~ ('^storage:' || new.user_id::text || '/full-ads/[a-f0-9-]+\.(mp4|webm|ogg)$') then
    raise exception 'Attach an ad uploaded by this video creator.' using errcode = '23514';
  end if;

  if not exists (
    select 1
    from storage.objects
    where bucket_id = 'videos'
      and name = substring(new.ad_video_url from 9)
      and metadata->>'mimetype' in ('video/mp4', 'video/webm', 'video/ogg')
  ) then
    raise exception 'Upload a video ad before attaching it.' using errcode = '23514';
  end if;

  return new;
end
$$;

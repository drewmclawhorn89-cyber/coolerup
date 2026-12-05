alter table public.full_videos add column if not exists ad_video_url text;
alter table public.full_videos add constraint full_video_ad_owned_path check (ad_video_url is null or ad_video_url ~ ('^storage:' || user_id::text || '/full-ads/[a-f0-9-]+\.(mp4|webm|ogg)$'));
create or replace function public.guard_full_video_ad() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.ad_video_url is null then return new; end if;
  if tg_op = 'UPDATE' then
    if new.ad_video_url is not distinct from old.ad_video_url then return new; end if;
  end if;
  if new.ad_video_url !~ ('^storage:' || new.user_id::text || '/full-ads/[a-f0-9-]+\.(mp4|webm|ogg)$') then
    raise exception 'Attach an ad uploaded by this video creator.' using errcode='23514';
  end if;
  if not exists (select 1 from storage.objects where bucket_id='videos' and name=substring(new.ad_video_url from 9) and metadata->>'mimetype' in ('video/mp4','video/webm','video/ogg')) then
    raise exception 'Upload a video ad before attaching it.' using errcode='23514';
  end if;
  return new;
end $$;
revoke all on function public.guard_full_video_ad() from public,anon,authenticated;
create trigger full_video_ad_guard before insert or update of ad_video_url on public.full_videos for each row execute function public.guard_full_video_ad();
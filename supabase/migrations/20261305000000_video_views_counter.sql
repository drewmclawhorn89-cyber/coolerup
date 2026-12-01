-- ===========================================================================
-- 20261305000000 · TIKTOK-STYLE VIDEO VIEWS COUNTER
--
-- 1. Adds `views_count integer not null default 0` to `public.videos`.
-- 2. Backfills `views_count` from existing `public.video_views` rows so no
--    prior views are lost.
-- 3. Updates `public.record_video_view(p_video_id)` so:
--    - Creator's own views are NEVER counted (`self_view`).
--    - Non-creator views increment `public.videos.views_count` like TikTok.
--    - Signed-in unique non-creator views still record into `public.video_views`
--      for Creator Fund payouts (one row per viewer per video).
-- 4. Updates `public.increment_full_video_views(video_id)` so creator's own
--    views on full videos are not counted either.
-- ===========================================================================

alter table public.videos
  add column if not exists views_count integer not null default 0;

-- Backfill existing views from video_views without overwriting higher counts
update public.videos v
   set views_count = greatest(coalesce(v.views_count, 0), sub.cnt)
  from (
    select video_id, count(*)::integer as cnt
      from public.video_views
     group by video_id
  ) sub
 where v.id = sub.video_id;

create or replace function public.record_video_view(p_video_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_viewer uuid := auth.uid();
  v_creator uuid;
  v_handle text;
  v_viewer_handle text;
  v_views integer := 0;
begin
  select v.user_id, v.username
    into v_creator, v_handle
    from public.videos v
   where v.id = p_video_id;

  if not found then
    return jsonb_build_object('ok', false, 'counted', false, 'reason', 'unknown_video');
  end if;

  if v_creator is null and v_handle is not null then
    select p.id into v_creator from public.profiles p where lower(p.handle) = lower(v_handle) limit 1;
  end if;

  if v_viewer is not null then
    select p.handle into v_viewer_handle from public.profiles p where p.id = v_viewer limit 1;
    -- Creator's own views NEVER count.
    if (v_creator is not null and v_creator = v_viewer)
       or (v_handle is not null and v_viewer_handle is not null and lower(v_handle) = lower(v_viewer_handle)) then
      select coalesce(views_count, 0) into v_views from public.videos where id = p_video_id;
      return jsonb_build_object('ok', false, 'counted', false, 'reason', 'self_view', 'views_count', v_views);
    end if;

    -- Keep Creator Fund payout tracking strictly 1 unique row per signed-in viewer.
    if v_creator is not null then
      insert into public.video_views (video_id, user_id, viewer_id, views)
      values (p_video_id, v_creator, v_viewer, 1)
      on conflict do nothing;
    end if;
  end if;

  update public.videos
     set views_count = coalesce(views_count, 0) + 1
   where id = p_video_id
  returning views_count into v_views;

  return jsonb_build_object('ok', true, 'counted', true, 'views_count', coalesce(v_views, 0));
end;
$$;

revoke all on function public.record_video_view(uuid) from public;
grant execute on function public.record_video_view(uuid) to anon, authenticated;

create or replace function public.increment_full_video_views(video_id uuid)
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  update public.full_videos
     set views = views + 1
   where id = video_id
     and (auth.uid() is null or user_id <> auth.uid());
$$;

revoke all on function public.increment_full_video_views(uuid) from public;
grant execute on function public.increment_full_video_views(uuid) to anon, authenticated;

notify pgrst, 'reload schema';

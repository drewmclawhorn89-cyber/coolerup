-- ============================================================================
-- 20261322000000_autoban_resolve_pending.sql
--
-- "Pending" was a dead end.
--
-- Every upload writes a row into moderation_media_queue with status 'pending'.
-- That row is only ever cleared by a pixel scan, and a pixel scan needs
-- SIGHTENGINE_API_USER / SIGHTENGINE_API_SECRET. With no key configured the
-- queue just grows: the video is not hidden, nothing is scanned, and the only
-- visible symptom is a growing pile of 'pending' rows.
--
-- This migration makes 'pending' resolve itself without any key:
--
--   1. safety_media_resolve_pending()
--      Walks the pending queue and decides each row using signals Postgres
--      already has:
--        * 2+ distinct serious reporters on the video  -> hide it
--        * anything else                               -> mark 'skipped'
--      A row that cannot be looked at is not a reason to leave content live.
--      When we cannot see the pixels we trust the reports sooner (2 instead of
--      the usual 3), which is the same "lean toward safety" rule TikTok uses
--      for unverified media.
--
--   2. safety_media_requeue()
--      Puts 'skipped' / 'error' rows back to 'pending' with attempts reset, so
--      the moment an API key is added the real pixel scan picks them all up.
--
--   3. safety_media_queue_stats()
--      Honest counts for the admin panel, so 'pending' never again looks like
--      work in progress when it is actually a stalled queue.
--
-- Everything routes through safety_takedown(), so each hide still writes the
-- hidden_content audit row and the visibility guards stop serving the content.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Resolve the queue without a visual provider
-- ---------------------------------------------------------------------------
create or replace function public.safety_media_resolve_pending(_limit integer default 500)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r            record;
  v_row        jsonb;
  v_reporters  int;
  v_hidden     int := 0;
  v_skipped    int := 0;
  v_checked    int := 0;
  v_errored    int := 0;
begin
  if to_regclass('public.moderation_media_queue') is null then
    return jsonb_build_object('ok', false, 'error', 'queue table missing');
  end if;

  for r in
    select q.id, q.content_type, q.content_id, q.media_kind, q.media_url, q.attempts
      from public.moderation_media_queue q
     where q.status = 'pending'
     order by q.created_at
     limit greatest(1, least(coalesce(_limit, 500), 5000))
  loop
    v_checked := v_checked + 1;

    -- Only videos carry reports in this schema. Everything else cannot be
    -- judged without pixels, so record that honestly and move on.
    if r.content_type <> 'video' then
      update public.moderation_media_queue
         set status = 'skipped',
             last_error = 'no visual provider configured',
             scanned_at = now()
       where id = r.id;
      v_skipped := v_skipped + 1;
      continue;
    end if;

    select count(distinct rep.reporter_id)
      into v_reporters
      from public.reports rep
     where rep.video_id = r.content_id
       and rep.reason in ('nudity', 'sexual', 'minor', 'violence', 'hate')
       and coalesce(rep.status, '') <> 'dismissed';

    if coalesce(v_reporters, 0) >= 2 then
      select to_jsonb(v) into v_row
        from public.videos v
       where v.id = r.content_id
       limit 1;

      if v_row is not null and coalesce(v_row->>'hidden_at', '') = '' then
        begin
          perform public.safety_takedown(
            'video',
            r.content_id,
            'Auto Ban: Reported by ' || v_reporters || ' people (media unverified)',
            coalesce(v_row->>'username', v_row->>'handle'),
            public.safety_owner_id_for('video', v_row),
            v_row,
            r.media_url,
            true
          );
          v_hidden := v_hidden + 1;
        exception when others then
          raise warning 'resolve_pending: could not hide % (%): %',
            r.content_id, sqlstate, sqlerrm;
          update public.moderation_media_queue
             set status = 'error',
                 last_error = left('takedown failed: ' || sqlerrm, 500),
                 attempts = attempts + 1
           where id = r.id;
          v_errored := v_errored + 1;
          continue;
        end;
      end if;

      update public.moderation_media_queue
         set status = 'done',
             scanned_at = now(),
             last_error = 'resolved by reports (no visual provider)'
       where id = r.id;
      continue;
    end if;

    -- Nothing to act on and no way to look at it. Give up after 5 tries so the
    -- row stops being retried forever, but keep it requeueable.
    if coalesce(r.attempts, 0) >= 5 then
      update public.moderation_media_queue
         set status = 'error',
             last_error = coalesce(last_error, 'no visual provider configured')
       where id = r.id;
      v_errored := v_errored + 1;
    else
      update public.moderation_media_queue
         set status = 'skipped',
             last_error = 'no visual provider configured',
             scanned_at = now()
       where id = r.id;
      v_skipped := v_skipped + 1;
    end if;
  end loop;

  return jsonb_build_object(
    'ok', true,
    'checked', v_checked,
    'hidden', v_hidden,
    'skipped', v_skipped,
    'errors', v_errored
  );
end
$$;

revoke all on function public.safety_media_resolve_pending(integer) from public, anon, authenticated;
grant execute on function public.safety_media_resolve_pending(integer) to service_role;

-- ---------------------------------------------------------------------------
-- 2. Put skipped / errored rows back in line for a real pixel scan
-- ---------------------------------------------------------------------------
create or replace function public.safety_media_requeue()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  if to_regclass('public.moderation_media_queue') is null then
    return 0;
  end if;

  with bumped as (
    update public.moderation_media_queue
       set status = 'pending',
           attempts = 0,
           last_error = null,
           scanned_at = null
     where status in ('skipped', 'error')
    returning 1
  )
  select count(*) into v_count from bumped;

  return coalesce(v_count, 0);
end
$$;

revoke all on function public.safety_media_requeue() from public, anon, authenticated;
grant execute on function public.safety_media_requeue() to service_role;

-- ---------------------------------------------------------------------------
-- 3. Honest queue counts for the admin panel
-- ---------------------------------------------------------------------------
create or replace function public.safety_media_queue_stats()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'pending',  count(*) filter (where status = 'pending'),
    'done',     count(*) filter (where status = 'done'),
    'skipped',  count(*) filter (where status = 'skipped'),
    'error',    count(*) filter (where status = 'error'),
    'oldest',   min(created_at) filter (where status = 'pending')
  )
  from public.moderation_media_queue
$$;

revoke all on function public.safety_media_queue_stats() from public, anon;
grant execute on function public.safety_media_queue_stats() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Backfill: clear the backlog that is already sitting there
-- ---------------------------------------------------------------------------
do $$
declare
  v_result jsonb;
begin
  if to_regclass('public.moderation_media_queue') is null then
    return;
  end if;

  begin
    v_result := public.safety_media_resolve_pending(5000);
    raise notice 'resolve_pending backfill: %', v_result;
  exception when others then
    raise warning 'resolve_pending backfill failed (%): %', sqlstate, sqlerrm;
  end;
end
$$;

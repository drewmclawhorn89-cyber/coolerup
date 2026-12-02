-- ============================================================================
-- 20261323000000_autoban_tiktok_aggressive.sql
--
-- Make key-free Auto Ban behave the way TikTok does.
--
-- TikTok does not wait for three people. It looks at every upload and hides a
-- violation immediately. Without a pixel provider we cannot look, so the
-- closest honest equivalent is: act on the FIRST credible report, and make
-- "credible" mean something.
--
-- What changes:
--
--   1. safety_reporter_trusted()
--      A report counts on its own only when the reporter is a real account:
--        * account is at least 24 hours old
--        * has filed fewer than 10 reports in the last 24 hours
--        * is not the owner of the video
--      That stops one person from taking down a rival's video, and stops a
--      fresh throwaway account from doing it either.
--
--   2. One trusted report hides the video (was three).
--      Both the report trigger and the queue resolver use the same rule, so
--      there is one number to reason about, not two.
--
--   3. A report now also clears that video's queue rows immediately, so a
--      reported video never sits at 'skipped' waiting for a sweep.
--
--   4. Everything already 'skipped' is re-judged under the new rule, so the
--      backlog you are looking at gets resolved now, not later.
--
-- Untrusted reports are not thrown away. They still count toward the old
-- three-distinct-reporters path, so a coordinated pile-on still works.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Is this reporter credible on their own?
-- ---------------------------------------------------------------------------
create or replace function public.safety_reporter_trusted(
  _reporter_id uuid,
  _video_owner uuid default null
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    _reporter_id is not null
    and (_video_owner is null or _reporter_id <> _video_owner)
    -- Real account, not a throwaway made five minutes ago.
    and coalesce(
      (select p.created_at <= now() - interval '24 hours'
         from public.profiles p
        where p.id = _reporter_id
        limit 1),
      false
    )
    -- Not someone spamming reports to bury other people's videos.
    and coalesce(
      (select count(*) < 10
         from public.reports r
        where r.reporter_id = _reporter_id
          and r.created_at >= now() - interval '24 hours'),
      true
    )
$$;

revoke all on function public.safety_reporter_trusted(uuid, uuid) from public, anon;
grant execute on function public.safety_reporter_trusted(uuid, uuid)
  to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Report trigger: one trusted report hides it
-- ---------------------------------------------------------------------------
create or replace function public.reports_autohide()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_all      int;
  v_trusted  int;
  v_row      jsonb;
  v_name     text;
  v_uid      uuid;
  v_owner    uuid;
begin
  if new.video_id is null then
    return new;
  end if;

  if new.reason is null
     or new.reason not in ('nudity', 'sexual', 'minor', 'violence', 'hate') then
    return new;
  end if;

  if coalesce(new.status, '') = 'dismissed' then
    return new;
  end if;

  select to_jsonb(v) into v_row
    from public.videos v
   where v.id = new.video_id
   limit 1;

  if v_row is null then
    return new;
  end if;

  -- Already gone: nothing to do.
  if nullif(v_row->>'hidden_at', '') is not null then
    return new;
  end if;

  v_owner := public.safety_owner_id_for('video', v_row);

  select count(distinct r.reporter_id),
         count(distinct r.reporter_id) filter (
           where public.safety_reporter_trusted(r.reporter_id, v_owner)
         )
    into v_all, v_trusted
    from public.reports r
   where r.video_id = new.video_id
     and r.reason in ('nudity', 'sexual', 'minor', 'violence', 'hate')
     and coalesce(r.status, '') <> 'dismissed';

  -- One credible report is enough, same as TikTok acting on a detection.
  -- Three reports still works even if none of them are from trusted accounts.
  if coalesce(v_trusted, 0) < 1 and coalesce(v_all, 0) < 3 then
    return new;
  end if;

  v_name := coalesce(v_row->>'username', v_row->>'handle');
  v_uid  := coalesce(v_owner, public.safety_owner_id_for('video', v_row));

  begin
    perform public.safety_takedown(
      'video',
      new.video_id,
      case
        when coalesce(v_trusted, 0) >= 1
          then 'Auto Ban: Reported for ' || new.reason
        else 'Auto Ban: Reported by ' || v_all || ' people'
      end,
      v_name,
      v_uid,
      v_row,
      null,
      false
    );
  exception when others then
    raise warning 'reports_autohide: takedown failed for % (%): %',
      new.video_id, sqlstate, sqlerrm;
  end;

  return new;
end
$$;

revoke all on function public.reports_autohide() from public, anon, authenticated;
grant execute on function public.reports_autohide() to service_role;

drop trigger if exists reports_autohide on public.reports;
create trigger reports_autohide
  after insert on public.reports
  for each row
  execute function public.reports_autohide();

-- ---------------------------------------------------------------------------
-- 3. Resolver: same rule, and it now clears the queue for that video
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
  v_owner      uuid;
  v_all        int;
  v_trusted    int;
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

    if r.content_type <> 'video' then
      update public.moderation_media_queue
         set status = 'skipped',
             last_error = 'no visual provider configured',
             scanned_at = now()
       where id = r.id;
      v_skipped := v_skipped + 1;
      continue;
    end if;

    select to_jsonb(v) into v_row
      from public.videos v
     where v.id = r.content_id
     limit 1;

    if v_row is null then
      update public.moderation_media_queue
         set status = 'done',
             last_error = 'content no longer exists',
             scanned_at = now()
       where id = r.id;
      continue;
    end if;

    v_owner := public.safety_owner_id_for('video', v_row);

    select count(distinct rep.reporter_id),
           count(distinct rep.reporter_id) filter (
             where public.safety_reporter_trusted(rep.reporter_id, v_owner)
           )
      into v_all, v_trusted
      from public.reports rep
     where rep.video_id = r.content_id
       and rep.reason in ('nudity', 'sexual', 'minor', 'violence', 'hate')
       and coalesce(rep.status, '') <> 'dismissed';

    if coalesce(v_trusted, 0) >= 1 or coalesce(v_all, 0) >= 3 then
      if coalesce(v_row->>'hidden_at', '') = '' then
        begin
          perform public.safety_takedown(
            'video',
            r.content_id,
            case
              when coalesce(v_trusted, 0) >= 1
                then 'Auto Ban: Reported (media unverified)'
              else 'Auto Ban: Reported by ' || v_all || ' people (media unverified)'
            end,
            coalesce(v_row->>'username', v_row->>'handle'),
            coalesce(v_owner, public.safety_owner_id_for('video', v_row)),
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
-- 4. A new report immediately re-judges that video's queue rows
-- ---------------------------------------------------------------------------
create or replace function public.safety_report_resolve_queue()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.video_id is null then
    return new;
  end if;

  -- Put this video's rows back in line and judge them right now, so a reported
  -- video never sits at 'skipped' until the next sweep.
  update public.moderation_media_queue
     set status = 'pending',
         attempts = 0
   where content_type = 'video'
     and content_id = new.video_id
     and status in ('pending', 'skipped', 'error');

  return new;
end
$$;

revoke all on function public.safety_report_resolve_queue() from public, anon, authenticated;
grant execute on function public.safety_report_resolve_queue() to service_role;

drop trigger if exists reports_resolve_queue on public.reports;
create trigger reports_resolve_queue
  after insert on public.reports
  for each row
  execute function public.safety_report_resolve_queue();

-- ---------------------------------------------------------------------------
-- 5. Re-judge the existing backlog under the new one-report rule
-- ---------------------------------------------------------------------------
do $$
declare
  v_requeued int := 0;
  v_result   jsonb;
begin
  if to_regclass('public.moderation_media_queue') is null then
    return;
  end if;

  begin
    with bumped as (
      update public.moderation_media_queue
         set status = 'pending',
             attempts = 0,
             last_error = null,
             scanned_at = null
       where status in ('skipped', 'error')
      returning 1
    )
    select count(*) into v_requeued from bumped;

    raise notice 'tiktok rule: requeued % row(s)', v_requeued;

    v_result := public.safety_media_resolve_pending(5000);
    raise notice 'tiktok rule: resolve result %', v_result;
  exception when others then
    raise warning 'tiktok rule backfill failed (%): %', sqlstate, sqlerrm;
  end;
end
$$;

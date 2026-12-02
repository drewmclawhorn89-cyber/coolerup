-- ============================================================================
-- 20261320000000_report_autohide.sql
--
-- Safety net that works with NO external API key.
--
-- Until now a report only recorded a row and emailed the owner. Nothing ever
-- hid the video, so a video that several people independently reported as
-- nudity / sexual / minor / violence / hate stayed live forever.
--
-- This migration adds an AFTER INSERT trigger on public.reports:
--   * only for serious reasons (nudity, sexual, minor, violence, hate)
--   * only for video reports
--   * ignores dismissed reports
--   * requires 3 DISTINCT reporters
--   * then calls safety_takedown('video', ...) which writes the audit row in
--     hidden_content and flips hidden / hidden_at / hidden_reason on videos,
--     so every existing visibility guard stops serving it.
--
-- A failure inside moderation is swallowed with a WARNING so that a report is
-- never lost because the takedown path hiccuped.
-- ============================================================================

do $$
begin
  if to_regclass('public.reports') is null then
    raise notice 'reports table missing - skipping report autohide';
    return;
  end if;

  create index if not exists reports_video_reason_idx
    on public.reports (video_id, reason);

  create or replace function public.reports_autohide()
  returns trigger
  language plpgsql
  security definer
  set search_path = public
  as $fn$
  declare
    v_count int;
    v_row   jsonb;
    v_name  text;
    v_uid   uuid;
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

    select count(distinct r.reporter_id)
      into v_count
      from public.reports r
     where r.video_id = new.video_id
       and r.reason in ('nudity', 'sexual', 'minor', 'violence', 'hate')
       and coalesce(r.status, '') <> 'dismissed';

    if coalesce(v_count, 0) < 3 then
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

    v_name := coalesce(v_row->>'username', v_row->>'handle');
    v_uid  := public.safety_owner_id_for('video', v_row);

    begin
      perform public.safety_takedown(
        'video',
        new.video_id,
        'Auto Ban: Reported by ' || v_count || ' people',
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
  end;
  $fn$;

  revoke all on function public.reports_autohide() from public, anon, authenticated;
  grant execute on function public.reports_autohide() to service_role;

  drop trigger if exists reports_autohide on public.reports;
  create trigger reports_autohide
    after insert on public.reports
    for each row
    execute function public.reports_autohide();

  raise notice 'reports_autohide installed';
end
$$;

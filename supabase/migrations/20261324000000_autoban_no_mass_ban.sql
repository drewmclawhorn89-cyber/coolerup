-- ============================================================================
-- Auto Ban: stop the account-wide cascade
-- ============================================================================
-- Problem
-- -------
-- 20261321000000_autoban_zero_config.sql added safety_repeat_offender(): once a
-- single account had three hidden videos, it looped over every remaining video
-- on that account and hid them all. So one bad post took down a creator's
-- entire library.
--
-- That is not how TikTok behaves. TikTok judges each video on its own. A
-- violation removes that video. Account-level action is a separate, deliberate
-- decision made by a human (or by a much higher bar than three videos).
--
-- Fix
-- ---
-- 1. Drop the trigger and the function so nothing mass-hides again.
-- 2. Restore every video that was hidden only because of the cascade, using the
--    existing restore path (setting restored_at on the audit row, which the
--    hidden_content_mirror trigger turns back into hidden = false).
-- 3. Leave genuinely reported / flagged videos alone. Only rows whose reason
--    starts with 'Auto Ban: Repeat offender' are restored.
--
-- Everything else in Auto Ban is untouched: the 1-report rule, the 3-report
-- rule, fingerprint matching, text classification and the media queue all keep
-- working. They just act on one video at a time now.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Remove the cascade
-- ---------------------------------------------------------------------------
drop trigger if exists videos_repeat_offender on public.videos;
drop function if exists public.safety_repeat_offender();

-- ---------------------------------------------------------------------------
-- 2. Restore the videos it hid
-- ---------------------------------------------------------------------------
do $$
declare
  v_restored int := 0;
begin
  if to_regclass('public.hidden_content') is null then
    return;
  end if;

  begin
    with restored as (
      update public.hidden_content hc
         set restored_at = now(),
             restored_by = 'Auto Ban fix: repeat-offender cascade removed'
       where hc.restored_at is null
         and hc.content_type = 'video'
         and coalesce(hc.hidden_reason, hc.reason, '') like 'Auto Ban: Repeat offender%'
      returning 1
    )
    select count(*) into v_restored from restored;

    raise notice 'repeat offender fix: restored % video(s)', v_restored;
  exception when others then
    raise warning 'repeat offender restore failed (%): %', sqlstate, sqlerrm;
  end;
end
$$;

-- ---------------------------------------------------------------------------
-- 3. Belt and braces: if any row is still flagged hidden by the cascade but has
--    no audit row (older data), clear the flag directly.
-- ---------------------------------------------------------------------------
do $$
declare
  v_rows int := 0;
begin
  if to_regclass('public.videos') is null then
    return;
  end if;

  begin
    perform set_config('safety.internal', 'on', true);

    with cleared as (
      update public.videos v
         set hidden = false,
             hidden_at = null,
             hidden_reason = null,
             hidden_by = null,
             banned_by = null
       where v.hidden_at is not null
         and coalesce(v.hidden_reason, '') like 'Auto Ban: Repeat offender%'
      returning 1
    )
    select count(*) into v_rows from cleared;

    perform set_config('safety.internal', 'off', true);

    raise notice 'repeat offender fix: cleared % orphaned hidden flag(s)', v_rows;
  exception when others then
    perform set_config('safety.internal', 'off', true);
    raise warning 'repeat offender flag cleanup failed (%): %', sqlstate, sqlerrm;
  end;
end
$$;

-- ---------------------------------------------------------------------------
-- 4. Make sure the cascade cannot come back through a stale trigger name on
--    other content tables.
-- ---------------------------------------------------------------------------
do $$
declare
  v_tbl text;
begin
  foreach v_tbl in array array['full_videos', 'posts', 'comments', 'sounds', 'gifs']
  loop
    if to_regclass('public.' || v_tbl) is not null then
      execute format('drop trigger if exists %I on public.%I',
                     v_tbl || '_repeat_offender', v_tbl);
    end if;
  end loop;
end
$$;

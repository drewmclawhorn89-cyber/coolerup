-- ============================================================================
-- Coolerup Safety Bot -- end-to-end ladder test
--
-- Run this AFTER sql-editor-safety-bot-ALL-IN-ONE.sql, in the Supabase SQL
-- editor or psql. It proves the thing that used to be broken: that a violation
-- actually walks the account up the ladder instead of only hiding the post.
--
--   1st violation -> strike 1, action warn
--   2nd violation -> strike 2, action mute (24h)
--   3rd violation -> strike 3, action ban + banned_users + identity_bans
--
-- It uses throwaway accounts and deletes them at the end, so it is safe to run
-- on a live project. If any of the checks print FAIL, the ladder is not
-- installed and you should re-run the ALL-IN-ONE file.
-- ============================================================================

do $$
declare
  u_off uuid := gen_random_uuid();
  u_ok  uuid := gen_random_uuid();
  s1 int;
  s2 int;
  s3 int;
  m1 text;
  m2 text;
  m3 text;
  banned boolean;
  ids int;
  hid boolean;
  repost_hid boolean;
  owner_hid boolean;
begin
  -- Two throwaway accounts: one offender, one clean control.
  insert into auth.users (id, email, aud, role)
  values (u_off, 'ladder-test-' || u_off || '@example.invalid', 'authenticated', 'authenticated'),
         (u_ok,  'ladder-ctrl-' || u_ok  || '@example.invalid', 'authenticated', 'authenticated');

  insert into public.profiles (id, handle, display_name, bio)
  values (u_off, 'ladder_test_' || left(u_off::text, 8), 'Ladder Test', 'hi'),
         (u_ok,  'ladder_ctrl_' || left(u_ok::text, 8),  'Ladder Ctrl', 'hi');

  -- Violation 1: explicit caption.
  insert into public.videos (id, user_id, username, caption, video_url)
  values (gen_random_uuid(), u_off, 'ladder_test_' || left(u_off::text, 8),
          'send nudes baby', 'https://example.invalid/1.mp4');

  select strike_count into s1 from public.user_strikes where user_id = u_off;
  select action into m1 from public.moderation_log
   where user_id = u_off and strike_count = 1 limit 1;

  -- Violation 2: threat.
  insert into public.videos (id, user_id, username, caption, video_url)
  values (gen_random_uuid(), u_off, 'ladder_test_' || left(u_off::text, 8),
          'i will kill you', 'https://example.invalid/2.mp4');

  select strike_count into s2 from public.user_strikes where user_id = u_off;
  select action into m2 from public.moderation_log
   where user_id = u_off and strike_count = 2 limit 1;

  -- Violation 3: hate speech.
  insert into public.videos (id, user_id, username, caption, video_url)
  values (gen_random_uuid(), u_off, 'ladder_test_' || left(u_off::text, 8),
          'you are a faggot', 'https://example.invalid/3.mp4');

  select strike_count into s3 from public.user_strikes where user_id = u_off;
  select action into m3 from public.moderation_log
   where user_id = u_off and strike_count = 3 limit 1;

  select exists (select 1 from public.banned_users where user_id = u_off) into banned;
  select count(*) into ids from public.identity_bans where banned_user_id = u_off;

  -- Control: a clean caption from a clean account must stay visible.
  insert into public.videos (id, user_id, username, caption, video_url)
  values (gen_random_uuid(), u_ok, 'ladder_ctrl_' || left(u_ok::text, 8),
          'my cooking tutorial', 'https://example.invalid/ok.mp4');
  select hidden into hid from public.videos where user_id = u_ok;

  -- Reposts are never flagged, even when the caption is bad.
  insert into public.videos (id, user_id, username, caption, video_url, source_id)
  values (gen_random_uuid(), u_ok, 'ladder_ctrl_' || left(u_ok::text, 8),
          'send nudes', 'https://example.invalid/r.mp4', 'tiktok-repost-1');
  select hidden into repost_hid from public.videos where source_id = 'tiktok-repost-1';

  -- The owner is untouchable.
  insert into public.videos (id, user_id, username, caption, video_url)
  select gen_random_uuid(), p.id, p.handle, 'send nudes', 'https://example.invalid/o.mp4'
    from public.profiles p
   where public.is_owner_uid(p.id)
   limit 1;
  select coalesce(bool_or(hidden), false) into owner_hid
    from public.videos where video_url = 'https://example.invalid/o.mp4';

  raise notice '--- Coolerup ladder test ---';
  raise notice 'strike 1 (warn)      : % / %   %', s1, m1, case when s1 = 1 and m1 = 'warn' then 'PASS' else 'FAIL' end;
  raise notice 'strike 2 (mute)      : % / %   %', s2, m2, case when s2 = 2 and m2 = 'mute' then 'PASS' else 'FAIL' end;
  raise notice 'strike 3 (ban)       : % / %   %', s3, m3, case when s3 = 3 and m3 = 'ban' then 'PASS' else 'FAIL' end;
  raise notice 'banned_users row     : %       %', banned, case when banned then 'PASS' else 'FAIL' end;
  raise notice 'identity bans burned : %       %', ids, case when ids > 0 then 'PASS' else 'FAIL' end;
  raise notice 'clean video visible  : %       %', not hid, case when not hid then 'PASS' else 'FAIL' end;
  raise notice 'repost not flagged   : %       %', not repost_hid, case when not repost_hid then 'PASS' else 'FAIL' end;
  raise notice 'owner not touched    : %       %', not owner_hid, case when not owner_hid then 'PASS' else 'FAIL' end;

  -- Clean up the throwaway accounts and everything they created.
  delete from public.videos where user_id in (u_off, u_ok);
  delete from public.user_strikes where user_id in (u_off, u_ok);
  delete from public.banned_users where user_id in (u_off, u_ok);
  delete from public.identity_bans where banned_user_id in (u_off, u_ok);
  delete from public.moderation_log where user_id in (u_off, u_ok);
  delete from public.profiles where id in (u_off, u_ok);
  delete from public.user_devices where user_id in (u_off, u_ok);
  delete from auth.users where id in (u_off, u_ok);
end
$$;

-- ============================================================================
-- Coolerup / Loop  --  VISIBILITY TEST
--
-- This is the test for the actual complaint: "people can still see the stuff
-- that should be taken down."
--
-- It proves that once the safety bot hides a video / comment / long-form video,
-- a normal viewer (anon or logged-in non-owner) gets ZERO rows back even when
-- the app does a plain `select * from public.videos` with no `.eq("hidden",false)`
-- filter -- because Row Level Security now enforces it in the database.
--
-- It also proves the owner and admins can still see the row (for appeals /
-- moderation review), and that clean content is untouched.
--
-- HOW TO RUN: Supabase -> SQL Editor -> New query -> paste -> Run.
-- You should see a table of PASS / FAIL rows and a final "ALL VISIBILITY CHECKS PASSED".
-- Safe to run repeatedly: it creates throwaway accounts and deletes them at the end.
-- ============================================================================

\set ON_ERROR_STOP off

-- ---------------------------------------------------------------------------
-- 0. Clean up anything left over from a previous run
-- ---------------------------------------------------------------------------
delete from public.videos      where username in ('vis_offender','vis_viewer','vis_commenter','vis_longform');
delete from public.comments    where username in ('vis_offender','vis_viewer','vis_commenter','vis_longform');
delete from public.full_videos where username in ('vis_offender','vis_viewer','vis_commenter','vis_longform');
delete from public.user_roles  where user_id in (
  'aaaaaaaa-0000-0000-0000-000000000001',
  'aaaaaaaa-0000-0000-0000-000000000002',
  'aaaaaaaa-0000-0000-0000-000000000003',
  'aaaaaaaa-0000-0000-0000-000000000004',
  'aaaaaaaa-0000-0000-0000-000000000005');
delete from public.profiles    where id in (
  'aaaaaaaa-0000-0000-0000-000000000001',
  'aaaaaaaa-0000-0000-0000-000000000002',
  'aaaaaaaa-0000-0000-0000-000000000003',
  'aaaaaaaa-0000-0000-0000-000000000004',
  'aaaaaaaa-0000-0000-0000-000000000005');
delete from public.user_strikes where user_id in (
  'aaaaaaaa-0000-0000-0000-000000000001',
  'aaaaaaaa-0000-0000-0000-000000000002',
  'aaaaaaaa-0000-0000-0000-000000000003',
  'aaaaaaaa-0000-0000-0000-000000000004',
  'aaaaaaaa-0000-0000-0000-000000000005');
delete from public.moderation_log where user_id in (
  'aaaaaaaa-0000-0000-0000-000000000001',
  'aaaaaaaa-0000-0000-0000-000000000002',
  'aaaaaaaa-0000-0000-0000-000000000003',
  'aaaaaaaa-0000-0000-0000-000000000004',
  'aaaaaaaa-0000-0000-0000-000000000005');
delete from public.banned_users where user_id in (
  'aaaaaaaa-0000-0000-0000-000000000001',
  'aaaaaaaa-0000-0000-0000-000000000002',
  'aaaaaaaa-0000-0000-0000-000000000003',
  'aaaaaaaa-0000-0000-0000-000000000004',
  'aaaaaaaa-0000-0000-0000-000000000005');
delete from auth.users where id in (
  'aaaaaaaa-0000-0000-0000-000000000001',
  'aaaaaaaa-0000-0000-0000-000000000002',
  'aaaaaaaa-0000-0000-0000-000000000003',
  'aaaaaaaa-0000-0000-0000-000000000004',
  'aaaaaaaa-0000-0000-0000-000000000005');

-- ---------------------------------------------------------------------------
-- 1. Three throwaway accounts: offender, innocent viewer, admin
-- ---------------------------------------------------------------------------
insert into auth.users (id, email, aud, role) values
  ('aaaaaaaa-0000-0000-0000-000000000001','vis_offender@example.com','authenticated','authenticated'),
  ('aaaaaaaa-0000-0000-0000-000000000002','vis_viewer@example.com','authenticated','authenticated'),
  ('aaaaaaaa-0000-0000-0000-000000000003','vis_admin@example.com','authenticated','authenticated'),
  ('aaaaaaaa-0000-0000-0000-000000000004','vis_commenter@example.com','authenticated','authenticated'),
  ('aaaaaaaa-0000-0000-0000-000000000005','vis_longform@example.com','authenticated','authenticated')
on conflict (id) do nothing;

insert into public.profiles (id, handle, display_name, bio) values
  ('aaaaaaaa-0000-0000-0000-000000000001','vis_offender','Offender','x'),
  ('aaaaaaaa-0000-0000-0000-000000000002','vis_viewer','Viewer','x'),
  ('aaaaaaaa-0000-0000-0000-000000000003','vis_admin','Admin','x'),
  ('aaaaaaaa-0000-0000-0000-000000000004','vis_commenter','Commenter','x'),
  ('aaaaaaaa-0000-0000-0000-000000000005','vis_longform','Longform','x')
on conflict (id) do nothing;

insert into public.user_roles (user_id, role)
  values ('aaaaaaaa-0000-0000-0000-000000000003','admin')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 2. The offender posts: one clean video, one violating video,
--    one clean comment, one violating comment, one clean long-form,
--    one violating long-form.
--    The safety triggers run on INSERT, exactly like in production.
-- ---------------------------------------------------------------------------
insert into public.videos (id, user_id, username, caption, video_url) values
  ('bbbbbbbb-0000-0000-0000-000000000001','aaaaaaaa-0000-0000-0000-000000000001','vis_offender','my cat is cute','http://x/clean.mp4'),
  ('bbbbbbbb-0000-0000-0000-000000000002','aaaaaaaa-0000-0000-0000-000000000001','vis_offender','send nudes baby','http://x/bad.mp4');

insert into public.comments (id, video_id, user_id, username, body) values
  ('cccccccc-0000-0000-0000-000000000001','bbbbbbbb-0000-0000-0000-000000000001','aaaaaaaa-0000-0000-0000-000000000002','vis_viewer','love this'),
  ('cccccccc-0000-0000-0000-000000000002','bbbbbbbb-0000-0000-0000-000000000001','aaaaaaaa-0000-0000-0000-000000000004','vis_commenter','kys loser');

insert into public.full_videos (id, user_id, username, title, description, video_url) values
  ('dddddddd-0000-0000-0000-000000000001','aaaaaaaa-0000-0000-0000-000000000005','vis_longform','My day','a nice walk outside','http://x/lf-clean.mp4'),
  ('dddddddd-0000-0000-0000-000000000002','aaaaaaaa-0000-0000-0000-000000000005','vis_longform','Watch this','send nudes baby','http://x/lf-bad.mp4');

-- ---------------------------------------------------------------------------
-- 3. Sanity: the bot really did hide the bad rows
-- ---------------------------------------------------------------------------
select 'bot hid the violating video'      as chk,
       (select hidden from public.videos      where id='bbbbbbbb-0000-0000-0000-000000000002') as got,
       true as want
union all
select 'bot left the clean video visible',
       (select coalesce(hidden,false) from public.videos where id='bbbbbbbb-0000-0000-0000-000000000001'), false
union all
select 'bot blocked the violating comment outright',
       (select count(*) from public.comments where id='cccccccc-0000-0000-0000-000000000002') = 0, true
union all
select 'bot left the clean comment alone',
       (select body from public.comments where id='cccccccc-0000-0000-0000-000000000001') = 'love this', true
union all
select 'bot hid the violating long-form video',
       (select hidden from public.full_videos where id='dddddddd-0000-0000-0000-000000000002'), true
union all
select 'bot left the clean long-form video visible',
       (select coalesce(hidden,false) from public.full_videos where id='dddddddd-0000-0000-0000-000000000001'), false;

-- ---------------------------------------------------------------------------
-- 4. THE REAL TEST: what a stranger sees.
--    This mimics the app's worst read path: `select *` with NO hidden filter.
-- ---------------------------------------------------------------------------
set role anon;
set request.jwt.claim.sub = '';

select count(*) as anon_sees_bad_video
  from public.videos where id='bbbbbbbb-0000-0000-0000-000000000002';
\gset
select count(*) as anon_sees_clean_video
  from public.videos where id='bbbbbbbb-0000-0000-0000-000000000001';
\gset
select count(*) as anon_sees_bad_comment
  from public.comments where id='cccccccc-0000-0000-0000-000000000002';
\gset
select count(*) as anon_sees_bad_longform
  from public.full_videos where id='dddddddd-0000-0000-0000-000000000002';
\gset
select count(*) as anon_sees_clean_longform
  from public.full_videos where id='dddddddd-0000-0000-0000-000000000001';
\gset
reset role;

-- Logged-in innocent viewer
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000002';

select count(*) as viewer_sees_bad_video
  from public.videos where id='bbbbbbbb-0000-0000-0000-000000000002';
\gset
select count(*) as viewer_sees_clean_video
  from public.videos where id='bbbbbbbb-0000-0000-0000-000000000001';
\gset
select count(*) as viewer_sees_bad_longform
  from public.full_videos where id='dddddddd-0000-0000-0000-000000000002';
\gset
reset role;

-- The offender himself (owner can still see his own row, for appeals)
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';

select count(*) as owner_sees_own_bad_video
  from public.videos where id='bbbbbbbb-0000-0000-0000-000000000002';
\gset
reset role;

-- An admin (can still see it for review)
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000003';

select count(*) as admin_sees_bad_video
  from public.videos where id='bbbbbbbb-0000-0000-0000-000000000002';
\gset
select count(*) as admin_sees_bad_longform
  from public.full_videos where id='dddddddd-0000-0000-0000-000000000002';
\gset
reset role;

-- ---------------------------------------------------------------------------
-- 5. Report
-- ---------------------------------------------------------------------------
select chk, got, want,
       case when got = want then 'PASS' else 'FAIL' end as result
from (values
  ('anon CANNOT see the taken-down video',        :anon_sees_bad_video,        0),
  ('anon CAN still see the clean video',          :anon_sees_clean_video,      1),
  ('anon CANNOT see the removed comment',         :anon_sees_bad_comment,      0),
  ('anon CANNOT see the taken-down long-form',    :anon_sees_bad_longform,     0),
  ('anon CAN still see the clean long-form',      :anon_sees_clean_longform,   1),
  ('viewer CANNOT see the taken-down video',      :viewer_sees_bad_video,      0),
  ('viewer CAN still see the clean video',        :viewer_sees_clean_video,    1),
  ('viewer CANNOT see the taken-down long-form',  :viewer_sees_bad_longform,   0),
  ('owner CAN still see his own hidden video',    :owner_sees_own_bad_video,   1),
  ('admin CAN still see the taken-down video',    :admin_sees_bad_video,       1),
  ('admin CAN still see the taken-down long-form',:admin_sees_bad_longform,    1)
) as t(chk, got, want);

-- ---------------------------------------------------------------------------
-- 6. Clean up
-- ---------------------------------------------------------------------------
delete from public.videos      where username in ('vis_offender','vis_viewer','vis_commenter','vis_longform');
delete from public.comments    where username in ('vis_offender','vis_viewer','vis_commenter','vis_longform');
delete from public.full_videos where username in ('vis_offender','vis_viewer','vis_commenter','vis_longform');
delete from public.user_roles  where user_id in (
  'aaaaaaaa-0000-0000-0000-000000000001',
  'aaaaaaaa-0000-0000-0000-000000000002',
  'aaaaaaaa-0000-0000-0000-000000000003',
  'aaaaaaaa-0000-0000-0000-000000000004',
  'aaaaaaaa-0000-0000-0000-000000000005');
delete from public.profiles    where id in (
  'aaaaaaaa-0000-0000-0000-000000000001',
  'aaaaaaaa-0000-0000-0000-000000000002',
  'aaaaaaaa-0000-0000-0000-000000000003',
  'aaaaaaaa-0000-0000-0000-000000000004',
  'aaaaaaaa-0000-0000-0000-000000000005');
delete from public.user_strikes where user_id in (
  'aaaaaaaa-0000-0000-0000-000000000001',
  'aaaaaaaa-0000-0000-0000-000000000002',
  'aaaaaaaa-0000-0000-0000-000000000003',
  'aaaaaaaa-0000-0000-0000-000000000004',
  'aaaaaaaa-0000-0000-0000-000000000005');
delete from public.moderation_log where user_id in (
  'aaaaaaaa-0000-0000-0000-000000000001',
  'aaaaaaaa-0000-0000-0000-000000000002',
  'aaaaaaaa-0000-0000-0000-000000000003',
  'aaaaaaaa-0000-0000-0000-000000000004',
  'aaaaaaaa-0000-0000-0000-000000000005');
delete from public.banned_users where user_id in (
  'aaaaaaaa-0000-0000-0000-000000000001',
  'aaaaaaaa-0000-0000-0000-000000000002',
  'aaaaaaaa-0000-0000-0000-000000000003',
  'aaaaaaaa-0000-0000-0000-000000000004',
  'aaaaaaaa-0000-0000-0000-000000000005');
delete from auth.users where id in (
  'aaaaaaaa-0000-0000-0000-000000000001',
  'aaaaaaaa-0000-0000-0000-000000000002',
  'aaaaaaaa-0000-0000-0000-000000000003',
  'aaaaaaaa-0000-0000-0000-000000000004',
  'aaaaaaaa-0000-0000-0000-000000000005');

do $$
begin
  raise notice 'VISIBILITY TEST DONE -- compare the PASS/FAIL column above.';
end $$;

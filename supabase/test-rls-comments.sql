-- ============================================================================
-- RLS PROOF: a normal logged-in user comments "pussy" on a test video.
-- Must: (1) insert succeed, (2) be hidden, (3) not appear in the public feed,
-- (4) appear in Admin > Hidden / Taken Down, (5) be restorable.
-- Run as a NON-owner, NON-admin user with RLS enforced.
-- ============================================================================
\set ON_ERROR_STOP on

-- ---- fixtures (run as superuser) -------------------------------------------
insert into public.profiles (id, handle, display_name, bio) values
  ('11111111-1111-4111-8111-111111111111', 'drewmclawhorn3', 'Owner', 'owner'),
  ('22222222-2222-4222-8222-222222222222', 'testuser', 'Test User', 'hi'),
  ('33333333-3333-4333-8333-333333333333', 'viewer', 'Viewer', 'hi')
on conflict (id) do nothing;

insert into public.user_roles (user_id, role)
values ('11111111-1111-4111-8111-111111111111', 'admin')
on conflict do nothing;

insert into public.videos (id, user_id, caption, video_url, likes_count, views_count)
values ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
        '33333333-3333-4333-8333-333333333333',
        'test video', 'https://x/t.mp4', 7, 120)
on conflict (id) do nothing;

-- ---- act as the normal user ------------------------------------------------
create or replace function auth.uid() returns uuid language sql stable as
$$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;

grant usage on schema public to authenticated;
grant select, insert on public.comments to authenticated;
grant select, insert on public.videos to authenticated;
grant execute on function public.is_admin_uid(uuid) to authenticated;
grant execute on function public.is_owner_uid(uuid) to authenticated;

set role authenticated;
set request.jwt.claim.sub = '22222222-2222-4222-8222-222222222222';

\echo '--- 1. INSERT ... RETURNING as a normal user (the exact thing that used to fail) ---'
insert into public.comments (video_id, username, user_id, body)
values ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'testuser',
        '22222222-2222-4222-8222-222222222222', 'pussy')
returning id, body, hidden, hidden_reason, banned_by;

\echo '--- 2. Public feed as a DIFFERENT user: must NOT see it ---'
set request.jwt.claim.sub = '33333333-3333-4333-8333-333333333333';
select count(*) as visible_to_public from public.comments
 where video_id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

\echo '--- 3. The author still sees their own row ---'
set request.jwt.claim.sub = '22222222-2222-4222-8222-222222222222';
select count(*) as visible_to_author from public.comments
 where video_id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

\echo '--- 4. Admin sees it in Admin > Hidden / Taken Down ---'
set request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';
select content_type, username, reason, banned_by
  from public.admin_hidden_content(50)
 where content_type = 'comment';

\echo '--- 5. Audit mirror row exists ---'
reset role;
select content_type, username, reason, restored_at is null as still_hidden
  from public.hidden_content where content_type = 'comment';

\echo '--- 6. Restore puts it back on the feed ---'
select public.admin_restore_hidden('comment',
  (select id from public.comments where body = 'pussy' limit 1)) as restore;

set role authenticated;
set request.jwt.claim.sub = '33333333-3333-4333-8333-333333333333';
select count(*) as visible_after_restore from public.comments
 where video_id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

reset role;
\echo '--- 7. Nothing was deleted ---'
select count(*) as comments_total from public.comments;

\echo '--- 8. Same fix on VIDEOS: a normal user posts a flagged video ---'
set role authenticated;
set request.jwt.claim.sub = '22222222-2222-4222-8222-222222222222';
insert into public.videos (id, user_id, caption, video_url)
values ('ffffffff-ffff-4fff-8fff-ffffffffffff',
        '22222222-2222-4222-8222-222222222222', 'free porn nudes', 'https://x/bad.mp4')
returning id, hidden, hidden_reason, banned_by;

\echo '--- 9. Public feed does not see that video ---'
set request.jwt.claim.sub = '33333333-3333-4333-8333-333333333333';
select count(*) as visible_videos from public.videos where id = 'ffffffff-ffff-4fff-8fff-ffffffffffff';

\echo '--- 10. Admin sees it in Hidden / Taken Down ---'
set request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';
select content_type, reason from public.admin_hidden_content(50) where content_type = 'video';

reset role;
\echo '--- 11. Both rows still exist in the database ---'
select (select count(*) from public.comments) as comments,
       (select count(*) from public.videos) as videos,
       (select count(*) from public.hidden_content) as mirrored;

-- Behavioural assertions against the live-like schema (no full_videos, no safety funcs).
\set ON_ERROR_STOP on
create or replace function auth.uid() returns uuid language sql stable as
$$ select '11111111-1111-4111-8111-111111111111'::uuid $$;

insert into public.profiles (id,handle,display_name,bio) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','baduser','Bad','hi'),
 ('11111111-1111-4111-8111-111111111111','drewmclawhorn3','Owner','owner');
insert into public.user_roles (user_id,role) values ('11111111-1111-4111-8111-111111111111','admin');

-- 1. Auto Ban hides a bad video (soft delete, row survives)
insert into public.videos (id,user_id,caption,video_url,likes_count,views_count)
values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','free porn nudes here','https://x/v.mp4',42,900);
select 'video_hidden' as check, hidden, hidden_reason, banned_by, likes_count, views_count
  from public.videos where id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

-- 2. Bad comment is inserted but hidden (not deleted)
insert into public.comments (id,video_id,user_id,username,body)
values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','baduser','kill yourself loser');
select 'comment_hidden' as check, hidden, hidden_reason, banned_by from public.comments where id='cccccccc-cccc-4ccc-8ccc-cccccccccccc';

-- 3. Owner is exempt
insert into public.videos (id,user_id,caption,video_url)
values ('dddddddd-dddd-4ddd-8ddd-dddddddddddd','11111111-1111-4111-8111-111111111111','free porn nudes','https://x/o.mp4');
select 'owner_exempt' as check, hidden from public.videos where id='dddddddd-dddd-4ddd-8ddd-dddddddddddd';

-- 4. Admin list sees it
select 'admin_list' as check, content_type, username, reason, banned_by, likes, views
  from public.admin_hidden_content(50) where content_id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

-- 5. Restore video
select 'restore' as check, public.admin_restore_hidden('video','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
select 'restored_row' as check, hidden, hidden_reason, banned_by, likes_count, views_count
  from public.videos where id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
select 'allowlisted' as check, public.safety_is_allowlisted('video','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
select 'notification' as check, type, text from public.notifications where target_user_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

-- 6. Allow-list prevents re-ban on caption edit
update public.videos set caption='free porn nudes again' where id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
select 'allowlist_prevents_reban' as check, hidden from public.videos where id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

-- 7. Warning ladder: 3rd strike = 24h, 4th = 7d
select 'strike1' as check, public.auto_moderate('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','baduser','sexual','nudity','none',null)->>'action';
select 'strike2' as check, public.auto_moderate('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','baduser','sexual','nudity','none',null)->>'action';
select 'strike3' as check, public.auto_moderate('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','baduser','sexual','nudity','none',null)->>'action';
select 'ban1_hours' as check, round(extract(epoch from (expires_at-now()))/3600) as hours from public.banned_users where username='baduser';
select 'strike4' as check, public.auto_moderate('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','baduser','sexual','nudity','none',null)->>'action';
select 'ban2_hours' as check, round(extract(epoch from (expires_at-now()))/3600) as hours from public.banned_users where username='baduser';

-- 8. Owner can never be banned
select 'owner_ban' as check, public.auto_moderate('11111111-1111-4111-8111-111111111111','drewmclawhorn3','sexual','nudity','none',null)->>'error';
select 'owner_not_banned' as check, count(*) from public.banned_users where username='drewmclawhorn3';

-- 9. purge is a no-op
select 'purge' as check, public.purge_hidden_videos();

-- 10. restore_all does not un-hide soft deletes
select 'restore_all' as check, public.restore_all_taken_down_content();
select 'still_hidden_comment' as check, hidden from public.comments where id='cccccccc-cccc-4ccc-8ccc-cccccccccccc';

-- 11. No hard delete happened anywhere
select 'rows_intact' as check,
  (select count(*) from public.videos) as videos,
  (select count(*) from public.comments) as comments;

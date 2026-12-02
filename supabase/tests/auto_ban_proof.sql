-- ============================================================================
-- AUTO BAN PROOF  (DESTRUCTIVE — SCRATCH DATABASES ONLY)
-- ----------------------------------------------------------------------------
-- Proves the four required behaviours plus owner-review and RLS visibility:
--   1) nude video   -> hidden + mirrored into hidden_content
--   2) bad comment  -> hidden + mirrored into hidden_content
--   3) nude DM      -> hidden + mirrored into hidden_content
--   4) restore      -> visible again with the same likes/views
-- It DELETEs from videos/comments/messages/profiles. Never point it at prod.
--
-- Run:  select set_config('app.allow_destructive_test','on',false);
--       \i supabase/tests/auto_ban_proof.sql
-- ============================================================================
do $$ begin
  if coalesce(current_setting('app.allow_destructive_test', true), '') <> 'on' then
    raise exception 'Refusing to run: this test deletes data. Set app.allow_destructive_test=on on a scratch DB only.';
  end if;
end $$;

\pset pager off
\set ON_ERROR_STOP on

drop table if exists public._proof;
create table public._proof (step int, requirement text, pass boolean, detail text);
grant all on public._proof to anon, authenticated;
alter table public._proof enable row level security;
create policy proof_all on public._proof as permissive for all to anon, authenticated using (true) with check (true);

delete from public.moderation_allowlist;
delete from public.hidden_content;
delete from public.comments;
delete from public.messages;
delete from public.videos;
delete from public.user_roles;
delete from public.profiles;

insert into public.profiles (id, handle) values
  ('11111111-1111-1111-1111-111111111111','baduser1'),
  ('22222222-2222-2222-2222-222222222222','drewmclawhorn3'),
  ('33333333-3333-3333-3333-333333333333','admin1');
insert into public.user_roles (user_id, role) values ('33333333-3333-3333-3333-333333333333','admin');

grant select on public.messages to anon, authenticated;
drop policy if exists probe_public_read on public.videos;
create policy probe_public_read on public.videos for select to anon, authenticated using (true);
drop policy if exists probe_public_read on public.comments;
create policy probe_public_read on public.comments for select to anon, authenticated using (true);
drop policy if exists probe_public_read on public.messages;
create policy probe_public_read on public.messages for select to anon, authenticated using (true);

-- 1. Nude video
insert into public.videos (id,user_id,username,caption,video_url,thumbnail_url,likes_count,views_count)
values ('aaaaaaaa-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','baduser1',
        'free porn nudes dm me','https://cdn/x.mp4','https://cdn/x.jpg',42,1337);

insert into public._proof
select 1,'Nude video taken down',
       exists(select 1 from public.videos where id='aaaaaaaa-0000-0000-0000-000000000001' and hidden_at is not null),
       (select hidden_reason from public.videos where id='aaaaaaaa-0000-0000-0000-000000000001');
insert into public._proof
select 1,'Nude video in hidden_content',
       exists(select 1 from public.hidden_content where content_id='aaaaaaaa-0000-0000-0000-000000000001' and content_type='video' and status='hidden'),
       (select 'status='||status||', blurred='||thumbnail_blurred from public.hidden_content where content_id='aaaaaaaa-0000-0000-0000-000000000001');

-- 2. Comment
insert into public.comments (id,video_id,user_id,username,body)
values ('bbbbbbbb-0000-0000-0000-000000000002','aaaaaaaa-0000-0000-0000-000000000001',
        '11111111-1111-1111-1111-111111111111','baduser1','send me nudes you slut');
insert into public._proof
select 2,'Bad-word comment taken down',
       exists(select 1 from public.comments where id='bbbbbbbb-0000-0000-0000-000000000002' and hidden_at is not null),
       (select hidden_reason from public.comments where id='bbbbbbbb-0000-0000-0000-000000000002');
insert into public._proof
select 2,'Bad-word comment in hidden_content',
       exists(select 1 from public.hidden_content where content_id='bbbbbbbb-0000-0000-0000-000000000002' and content_type='comment' and status='hidden'),'';

-- 3. DM
insert into public.messages (id,sender_id,recipient_id,message)
values ('cccccccc-0000-0000-0000-000000000003','11111111-1111-1111-1111-111111111111',
        '22222222-2222-2222-2222-222222222222','here are my nudes lol');
insert into public._proof
select 3,'Nude DM taken down',
       exists(select 1 from public.messages where id='cccccccc-0000-0000-0000-000000000003' and hidden_at is not null),
       (select hidden_reason from public.messages where id='cccccccc-0000-0000-0000-000000000003');
insert into public._proof
select 3,'Nude DM in hidden_content',
       exists(select 1 from public.hidden_content where content_id='cccccccc-0000-0000-0000-000000000003' and content_type='message' and status='hidden'),'';

-- Owner
insert into public.videos (id,user_id,username,caption,video_url)
values ('dddddddd-0000-0000-0000-000000000004','22222222-2222-2222-2222-222222222222','drewmclawhorn3','free porn nudes','https://cdn/o.mp4');
insert into public._proof
select 4,'Owner content stays visible',
       exists(select 1 from public.videos where id='dddddddd-0000-0000-0000-000000000004' and hidden_at is null and coalesce(hidden,false)=false),'';
insert into public._proof
select 4,'Owner content flagged for review only',
       exists(select 1 from public.hidden_content where content_id='dddddddd-0000-0000-0000-000000000004' and status='review'),'';

-- Anon visibility
set role anon;
insert into public._proof
select 5,'Stranger cannot see hidden comment',
       (select count(*)=0 from public.comments where id='bbbbbbbb-0000-0000-0000-000000000002'),'';
insert into public._proof
select 5,'Stranger cannot see hidden DM',
       (select count(*)=0 from public.messages where id='cccccccc-0000-0000-0000-000000000003'),'';
insert into public._proof
select 5,'Stranger still sees the live owner video',
       (select count(*)=1 from public.videos where id='dddddddd-0000-0000-0000-000000000004'),'';
reset role;

-- Restore
select set_config('request.jwt.claim.sub','22222222-2222-2222-2222-222222222222',false);
select public.admin_restore_hidden('video','aaaaaaaa-0000-0000-0000-000000000001');
select public.admin_restore_hidden('comment','bbbbbbbb-0000-0000-0000-000000000002');
select public.admin_restore_hidden('message','cccccccc-0000-0000-0000-000000000003');

insert into public._proof
select 6,'Restored video is visible again',
       exists(select 1 from public.videos where id='aaaaaaaa-0000-0000-0000-000000000001' and hidden_at is null and coalesce(hidden,false)=false),'';
insert into public._proof
select 6,'Restored video keeps same likes/views',
       exists(select 1 from public.videos where id='aaaaaaaa-0000-0000-0000-000000000001' and likes_count=42 and views_count=1337),
       (select 'likes='||likes_count||', views='||views_count from public.videos where id='aaaaaaaa-0000-0000-0000-000000000001');
insert into public._proof
select 6,'Restored comment is visible again',
       exists(select 1 from public.comments where id='bbbbbbbb-0000-0000-0000-000000000002' and hidden_at is null),'';
insert into public._proof
select 6,'Restored DM is visible again',
       exists(select 1 from public.messages where id='cccccccc-0000-0000-0000-000000000003' and hidden_at is null),'';
insert into public._proof
select 6,'hidden_content marked restored',
       (select count(*)=3 from public.hidden_content where content_id in
          ('aaaaaaaa-0000-0000-0000-000000000001','bbbbbbbb-0000-0000-0000-000000000002','cccccccc-0000-0000-0000-000000000003')
        and restored_at is not null and status='restored'),'';

\echo ''
\echo '==================== AUTO BAN PROOF ===================='
select step, requirement, case when pass then 'PASS' else 'FAIL' end as result, detail
  from public._proof order by step, requirement;
\echo ''
select case when bool_and(pass) then 'ALL CHECKS PASSED' else 'SOME CHECKS FAILED' end as overall
  from public._proof;

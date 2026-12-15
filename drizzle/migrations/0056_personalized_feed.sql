-- For You order that favors what the viewer watches and searches for.
--
-- Every visible video is still in the list and the order is still random, but
-- videos from creators the viewer watches or likes more, and videos matching
-- their recent searches, and videos that are blowing up right now, are more
-- likely to come up early. Signed-out viewers
-- get a plain shuffle. The list is built by the caller's own permissions, so
-- hidden, private and banned content stays out exactly as before.

create schema if not exists app_private;
grant usage on schema app_private to anon, authenticated, service_role;

-- How much the signed-in viewer favors each creator (their own data only).
create or replace function app_private.my_creator_affinity()
returns table (creator_id uuid, weight numeric)
language sql stable security definer
set search_path = public, pg_temp
as $$
  select s.creator_id,
         least(4.0, least(sum(s.views), 20) * 0.15 + least(sum(s.likes), 10) * 0.4)::numeric
  from (
    select vv.user_id as creator_id, 1 as views, 0 as likes
    from public.video_views vv
    where vv.viewer_id = auth.uid() and vv.user_id is not null
    union all
    select v.user_id, 0, 1
    from public.likes l
    join public.videos v on v.id = l.video_id
    where l.user_id = auth.uid() and v.user_id is not null
  ) s
  where auth.uid() is not null and s.creator_id <> auth.uid()
  group by s.creator_id;
$$;

-- The signed-in viewer's recent searches, reduced to plain words.
create or replace function app_private.my_search_terms()
returns text[]
language sql stable security definer
set search_path = public, pg_temp
as $$
  select coalesce(array_agg(distinct t.term), '{}'::text[])
  from (
    select btrim(regexp_replace(lower(coalesce(h.query_key, h.query, '')), '[^a-z0-9 ]', '', 'g')) as term
    from public.search_history h
    where h.user_id = auth.uid()
      and h.created_at > now() - interval '60 days'
    order by h.created_at desc
    limit 10
  ) t
  where length(t.term) >= 3;
$$;

-- Videos that are blowing up: the most watched and liked over the last 3 days.
-- Only ids and a 0-2.5 boost leave this function; whether the caller may see a
-- video is still decided by the feed query's own permissions.
create or replace function app_private.trending_video_weights()
returns table (video_id uuid, weight numeric)
language sql stable security definer
set search_path = public, pg_temp
as $$
  with scored as (
    select e.video_id, sum(e.points) as score
    from (
      select vv.video_id, 1 as points
      from public.video_views vv
      where vv.created_at > now() - interval '3 days'
      union all
      select l.video_id, 3
      from public.likes l
      where l.created_at > now() - interval '3 days'
    ) e
    group by e.video_id
    having sum(e.points) >= 3
    order by sum(e.points) desc
    limit 60
  )
  select s.video_id, (2.5 * s.score / (select max(score) from scored))::numeric
  from scored s;
$$;

revoke all on function app_private.trending_video_weights() from public;
grant execute on function app_private.trending_video_weights() to anon, authenticated, service_role;

revoke all on function app_private.my_creator_affinity() from public;
revoke all on function app_private.my_search_terms() from public;
grant execute on function app_private.my_creator_affinity() to anon, authenticated, service_role;
grant execute on function app_private.my_search_terms() to anon, authenticated, service_role;

create or replace function public.personalized_feed_ids()
returns uuid[]
language sql volatile security invoker
set search_path = public, pg_temp
as $$
  with aff as materialized (
    select creator_id, weight from app_private.my_creator_affinity()
  ),
  terms as materialized (
    select app_private.my_search_terms() as list
  ),
  hot as materialized (
    select video_id, weight from app_private.trending_video_weights()
  )
  select coalesce(array_agg(s.id order by s.pick desc), '{}'::uuid[])
  from (
    select v.id,
           -- Weighted shuffle: a higher weight makes an early spot more likely
           -- without ever fixing the order.
           power(
             random(),
             1.0 / (
               1.0
               + coalesce(a.weight, 0)
               + coalesce(h.weight, 0)
               + case
                   when exists (
                     select 1
                     from unnest((select list from terms)) q(term)
                     where lower(coalesce(v.caption, '')) like '%' || q.term || '%'
                        or lower(coalesce(v.username, '')) like '%' || q.term || '%'
                   ) then 2.0
                   else 0
                 end
             )
           ) as pick
    from public.videos v
    left join aff a on a.creator_id = v.user_id
    left join hot h on h.video_id = v.id
    where v.hidden = false
      and v.hidden_at is null
      and (coalesce(v.is_private, false) = false or v.user_id = (select auth.uid()))
  ) s;
$$;

revoke all on function public.personalized_feed_ids() from public;
grant execute on function public.personalized_feed_ids() to anon, authenticated, service_role;

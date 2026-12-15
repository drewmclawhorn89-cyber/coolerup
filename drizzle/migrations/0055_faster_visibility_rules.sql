-- Same visibility rules, evaluated once per request instead of once per row.
--
-- The private-account and banned-author checks ran a function for every row a
-- query touched (thousands of calls for one feed request). The lists of
-- accounts the viewer may not see are now built once per statement and each
-- row is compared against them. Who can see what is unchanged.

create schema if not exists app_private;
grant usage on schema app_private to anon, authenticated, service_role;

-- Private accounts the current viewer is NOT allowed to see (by id).
create or replace function app_private.hidden_private_account_ids()
returns uuid[]
language sql stable security definer
set search_path = public, pg_temp
as $$
  select coalesce(array_agg(p.id), '{}'::uuid[])
  from public.profiles p
  where coalesce(p.is_private, false)
    and not public.can_view_account(p.id, null::text, auth.uid());
$$;

-- Same accounts by handle, for rows that only carry a username.
create or replace function app_private.hidden_private_account_handles()
returns text[]
language sql stable security definer
set search_path = public, pg_temp
as $$
  select coalesce(array_agg(lower(p.handle)), '{}'::text[])
  from public.profiles p
  where coalesce(p.is_private, false)
    and p.handle is not null
    and not public.can_view_account(null::uuid, p.handle, auth.uid());
$$;

-- Accounts with an active ban; mirrors public.account_is_banned(uuid).
create or replace function app_private.banned_account_ids()
returns uuid[]
language sql stable security definer
set search_path = public, pg_temp
as $$
  select coalesce(array_agg(x.id), '{}'::uuid[])
  from (
    select b.user_id as id
    from public.banned_users b
    where b.user_id is not null
      and (b.is_permanent or b.expires_at is null or b.expires_at > now())
    union
    select p.id
    from public.profiles p
    join public.banned_users b
      on btrim(coalesce(b.username, '')) <> ''
     and regexp_replace(lower(btrim(b.username)), '^@+', '')
         = regexp_replace(lower(btrim(p.handle)), '^@+', '')
    where (b.is_permanent or b.expires_at is null or b.expires_at > now())
  ) x;
$$;

revoke all on function app_private.hidden_private_account_ids() from public;
revoke all on function app_private.hidden_private_account_handles() from public;
revoke all on function app_private.banned_account_ids() from public;
grant execute on function app_private.hidden_private_account_ids() to anon, authenticated, service_role;
grant execute on function app_private.hidden_private_account_handles() to anon, authenticated, service_role;
grant execute on function app_private.banned_account_ids() to anon, authenticated, service_role;

-- videos ---------------------------------------------------------------------
alter policy "private account videos hidden" on public.videos using (
  case
    when user_id is not null then
      user_id <> all ((select app_private.hidden_private_account_ids())::uuid[])
    else
      coalesce(btrim(username), '') = ''
      or regexp_replace(lower(btrim(username)), '^@+', '')
         <> all ((select app_private.hidden_private_account_handles())::text[])
  end
);

alter policy "banned authors are hidden" on public.videos using (
  user_id is null
  or user_id <> all ((select app_private.banned_account_ids())::uuid[])
  or (select public.has_role((select auth.uid()), 'admin'::public.app_role))
);

alter policy "videos_private_guard" on public.videos using (
  coalesce(is_private, false) = false
  or user_id = (select auth.uid())
  or (select public.is_admin_uid((select auth.uid())))
  or (select public.is_owner_uid((select auth.uid())))
);

-- full_videos ----------------------------------------------------------------
alter policy "private account full_videos hidden" on public.full_videos using (
  case
    when user_id is not null then
      user_id <> all ((select app_private.hidden_private_account_ids())::uuid[])
    else
      coalesce(btrim(username), '') = ''
      or regexp_replace(lower(btrim(username)), '^@+', '')
         <> all ((select app_private.hidden_private_account_handles())::text[])
  end
);

alter policy "banned authors are hidden" on public.full_videos using (
  user_id is null
  or user_id <> all ((select app_private.banned_account_ids())::uuid[])
  or (select public.has_role((select auth.uid()), 'admin'::public.app_role))
);

alter policy "full_videos_private_guard" on public.full_videos using (
  coalesce(is_private, false) = false
  or user_id = (select auth.uid())
  or (select public.is_admin_uid((select auth.uid())))
  or (select public.is_owner_uid((select auth.uid())))
);

-- likes / reposts ------------------------------------------------------------
alter policy "private account likes hidden" on public.likes using (
  user_id is null
  or user_id <> all ((select app_private.hidden_private_account_ids())::uuid[])
);

alter policy "private account reposts hidden" on public.reposts using (
  user_id is null
  or user_id <> all ((select app_private.hidden_private_account_ids())::uuid[])
);

-- comments -------------------------------------------------------------------
alter policy "private account video comments hidden" on public.comments using (
  not exists (
    select 1
    from public.videos v
    where v.id = comments.video_id
      and not (
        case
          when v.user_id is not null then
            v.user_id <> all ((select app_private.hidden_private_account_ids())::uuid[])
          else
            coalesce(btrim(v.username), '') = ''
            or regexp_replace(lower(btrim(v.username)), '^@+', '')
               <> all ((select app_private.hidden_private_account_handles())::text[])
        end
      )
  )
);

alter policy "private account full video comments hidden" on public.full_video_comments using (
  not exists (
    select 1
    from public.full_videos v
    where v.id = full_video_comments.video_id
      and not (
        case
          when v.user_id is not null then
            v.user_id <> all ((select app_private.hidden_private_account_ids())::uuid[])
          else
            coalesce(btrim(v.username), '') = ''
            or regexp_replace(lower(btrim(v.username)), '^@+', '')
               <> all ((select app_private.hidden_private_account_handles())::text[])
        end
      )
  )
);

-- Signed-in "is this caller banned" guards: the answer is the same for every
-- row, so ask once per statement.
do $$
declare
  r record;
begin
  for r in
    select schemaname, tablename, policyname, qual, with_check
    from pg_policies
    where schemaname = 'public'
      and (qual = '(NOT is_banned_uid(auth.uid()))'
           or with_check = '(NOT is_banned_uid(auth.uid()))')
      and coalesce(qual, '(NOT is_banned_uid(auth.uid()))') = '(NOT is_banned_uid(auth.uid()))'
      and coalesce(with_check, '(NOT is_banned_uid(auth.uid()))') = '(NOT is_banned_uid(auth.uid()))'
  loop
    if r.qual is not null then
      execute format(
        'alter policy %I on %I.%I using ((select not public.is_banned_uid((select auth.uid()))))',
        r.policyname, r.schemaname, r.tablename);
    end if;
    if r.with_check is not null then
      execute format(
        'alter policy %I on %I.%I with check ((select not public.is_banned_uid((select auth.uid()))))',
        r.policyname, r.schemaname, r.tablename);
    end if;
  end loop;
end $$;

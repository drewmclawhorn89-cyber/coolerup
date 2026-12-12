-- Mirror of drizzle/migrations/0055_owner_country_test_mode.sql
create table if not exists public.country_test_mode (
  user_id uuid primary key,
  mode text not null default 'off' check (mode in ('off', 'us', 'uk', 'everywhere')),
  updated_at timestamptz not null default now()
);

revoke all on public.country_test_mode from public, anon;
grant select on public.country_test_mode to authenticated;
grant all on public.country_test_mode to service_role;

alter table public.country_test_mode enable row level security;

create or replace function public.can_use_country_test_mode(_uid uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  _is_owner boolean := false;
begin
  if _uid is null then
    return false;
  end if;
  if not public.has_role(_uid, 'admin') then
    return false;
  end if;
  if to_regprocedure('public.is_owner_uid(uuid)') is not null then
    return coalesce(public.is_owner_uid(_uid), false);
  end if;
  if to_regclass('public.profiles') is not null then
    select exists (
      select 1
      from public.profiles p
      where p.id = _uid
        and lower(btrim(coalesce(p.handle, ''))) = 'drewmclawhorn3'
    ) into _is_owner;
  end if;
  return coalesce(_is_owner, false);
end;
$$;

revoke execute on function public.can_use_country_test_mode(uuid) from public, anon;
grant execute on function public.can_use_country_test_mode(uuid) to authenticated, service_role;

drop policy if exists "Owner reads own country test mode" on public.country_test_mode;
create policy "Owner reads own country test mode"
  on public.country_test_mode
  for select
  to authenticated
  using (
    (select auth.uid()) = user_id
    and public.can_use_country_test_mode((select auth.uid()))
  );

create or replace function public.get_owner_country_test_mode(_uid uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when not public.can_use_country_test_mode(_uid) then 'off'
    else coalesce(
      (select m.mode from public.country_test_mode m where m.user_id = _uid),
      'off'
    )
  end;
$$;

revoke execute on function public.get_owner_country_test_mode(uuid) from public, anon;
grant execute on function public.get_owner_country_test_mode(uuid) to authenticated, service_role;

create or replace function public.my_country_test_mode()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select public.get_owner_country_test_mode(auth.uid());
$$;

revoke execute on function public.my_country_test_mode() from public, anon;
grant execute on function public.my_country_test_mode() to authenticated, service_role;

create or replace function public.set_owner_country_test_mode(_mode text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  _uid uuid := auth.uid();
  _clean text := lower(btrim(coalesce(_mode, '')));
begin
  if not public.can_use_country_test_mode(_uid) then
    raise exception 'Owner admin access required (@drewmclawhorn3)';
  end if;
  if _clean not in ('off', 'us', 'uk', 'everywhere') then
    raise exception 'Invalid country test mode';
  end if;

  if _clean = 'off' then
    delete from public.country_test_mode where user_id = _uid;
  else
    insert into public.country_test_mode (user_id, mode, updated_at)
    values (_uid, _clean, now())
    on conflict (user_id) do update
      set mode = excluded.mode,
          updated_at = excluded.updated_at;
  end if;

  return _clean;
end;
$$;

revoke execute on function public.set_owner_country_test_mode(text) from public, anon;
grant execute on function public.set_owner_country_test_mode(text) to authenticated, service_role;

create or replace function public.effective_account_country(_uid uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case public.get_owner_country_test_mode(_uid)
    when 'uk' then 'GB'
    when 'us' then 'US'
    when 'everywhere' then null
    else (
      select r.country_code
      from public.account_access_regions r
      where r.user_id = _uid
    )
  end;
$$;

revoke execute on function public.effective_account_country(uuid) from public, anon;
grant execute on function public.effective_account_country(uuid) to authenticated, service_role;

create or replace function public.account_id_required(_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(public.effective_account_country(_uid) = 'GB', false);
$$;

revoke execute on function public.account_id_required(uuid) from public, anon;
grant execute on function public.account_id_required(uuid) to authenticated, service_role;

notify pgrst, 'reload schema';

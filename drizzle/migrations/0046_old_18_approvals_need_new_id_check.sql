create or replace function public.id_check_started_at()
returns timestamptz
language sql
immutable
set search_path = public
as $$ select timestamptz '2026-12-10 00:00:00+00' $$;

create or replace function public.account_id_approved(_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select _uid is not null and (
    public.has_role(_uid, 'admin')
    or exists (select 1 from public.bot_accounts b where b.user_id = _uid)
    or exists (
      select 1 from public.age_verifications v
      where v.user_id = _uid
        and v.status = 'approved'
        and v.id_date_of_birth is not null
        and v.submitted_at >= public.id_check_started_at()
    )
  );
$$;

revoke execute on function public.account_id_approved(uuid) from public, anon;
grant execute on function public.account_id_approved(uuid) to authenticated, service_role;

create or replace function public.my_account_access()
returns table(
  status text,
  document_type text,
  country text,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  rejection_reason text,
  is_adult boolean,
  exempt boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select
    case
      when v.status = 'approved'
        and (v.id_date_of_birth is null or v.submitted_at < public.id_check_started_at())
        then 'none'
      else coalesce(v.status, 'none')
    end,
    v.document_type,
    v.country,
    v.submitted_at,
    v.reviewed_at,
    v.rejection_reason,
    coalesce(
      v.status = 'approved'
      and v.id_date_of_birth is not null
      and v.submitted_at >= public.id_check_started_at()
      and v.id_date_of_birth <= (current_date - interval '18 years')::date,
      false
    ),
    (
      public.has_role(u.uid, 'admin')
      or exists (select 1 from public.bot_accounts b where b.user_id = u.uid)
    )
  from (select auth.uid() as uid) u
  left join public.age_verifications v on v.user_id = u.uid
  where u.uid is not null;
$$;

revoke execute on function public.my_account_access() from public, anon;
grant execute on function public.my_account_access() to authenticated, service_role;
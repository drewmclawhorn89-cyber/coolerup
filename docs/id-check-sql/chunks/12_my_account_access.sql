-- STEP 12 of 14: One call that reports both approvals, kept strictly separate
-- Run this file on its own, wait for "Success", then run the next one.

-- PART 12. One call that reports both approvals, kept strictly separate
-- ---------------------------------------------------------------------------
-- The return type changes, so the old function has to go. If something still
-- depends on it, fall back to CASCADE instead of failing the whole script.
do $$
begin
  begin
    execute 'drop function if exists public.my_account_access()';
  exception when dependent_objects_still_exist then
    execute 'drop function if exists public.my_account_access() cascade';
    raise notice 'my_account_access() had dependent objects; dropped with CASCADE';
  end;
end $$;

create or replace function public.my_account_access()
returns table (
  status text,
  document_type text,
  country text,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  rejection_reason text,
  is_adult boolean,
  exempt boolean,
  account_approved boolean,
  adult_status text,
  adult_submitted_at timestamptz,
  adult_reviewed_at timestamptz,
  adult_rejection_reason text,
  id_required boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select
    case
      when a.status = 'approved'
        and (a.id_date_of_birth is null or a.submitted_at < public.id_check_started_at())
        then 'none'
      else coalesce(a.status, 'none')
    end,
    a.document_type,
    a.country,
    a.submitted_at,
    a.reviewed_at,
    a.rejection_reason,
    public.adult_id_approved(u.uid),
    (
      public.has_role(u.uid, 'admin')
      or exists (select 1 from public.bot_accounts b where b.user_id = u.uid)
    ),
    coalesce(
      a.status = 'approved'
      and a.id_date_of_birth is not null
      and a.submitted_at >= public.id_check_started_at(),
      false
    ),
    coalesce(d.status, 'none'),
    d.submitted_at,
    d.reviewed_at,
    d.rejection_reason,
    public.account_id_required(u.uid)
  from (select auth.uid() as uid) u
  left join public.age_verifications a on a.user_id = u.uid
  left join public.adult_verifications d on d.user_id = u.uid
  where u.uid is not null;
$$;

revoke execute on function public.my_account_access() from public;
revoke execute on function public.my_account_access() from anon;
grant execute on function public.my_account_access() to authenticated;
grant execute on function public.my_account_access() to service_role;


-- ---------------------------------------------------------------------------

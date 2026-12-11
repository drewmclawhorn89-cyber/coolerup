-- STEP 10 of 14: Account access reads the 16+ check ONLY
-- Run this file on its own, wait for "Success", then run the next one.

-- PART 10. Account access reads the 16+ check ONLY
-- ---------------------------------------------------------------------------
create or replace function public.account_id_approved(_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select _uid is not null and (
    not public.account_id_required(_uid)
    or public.has_role(_uid, 'admin')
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

revoke execute on function public.account_id_approved(uuid) from public;
revoke execute on function public.account_id_approved(uuid) from anon;
grant execute on function public.account_id_approved(uuid) to authenticated;
grant execute on function public.account_id_approved(uuid) to service_role;


-- ---------------------------------------------------------------------------

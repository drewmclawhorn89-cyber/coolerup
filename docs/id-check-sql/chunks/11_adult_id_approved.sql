-- STEP 11 of 14: Adult access reads the 18+ check ONLY
-- Run this file on its own, wait for "Success", then run the next one.

-- PART 11. Adult access reads the 18+ check ONLY
-- ---------------------------------------------------------------------------
create or replace function public.adult_id_approved(_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select _uid is not null and exists (
    select 1
    from public.adult_verifications v
    where v.user_id = _uid
      and v.status = 'approved'
      and v.id_date_of_birth is not null
      and v.id_date_of_birth <= (current_date - interval '18 years')::date
  );
$$;

revoke execute on function public.adult_id_approved(uuid) from public;
revoke execute on function public.adult_id_approved(uuid) from anon;
grant execute on function public.adult_id_approved(uuid) to authenticated;
grant execute on function public.adult_id_approved(uuid) to service_role;

-- 18+ videos and Dating. The account birthday must also say 18+, and the
-- approval must come from the adult table - a 16+ account approval never
-- satisfies this.
create or replace function public.is_age_verified_adult(_user_id uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    _user_id is not null
    and exists (
      select 1
      from public.profiles p
      where p.id = _user_id
        and p.birthday is not null
        and p.birthday <= (current_date - interval '18 years')::date
    )
    and public.adult_id_approved(_user_id);
$$;

revoke all on function public.is_age_verified_adult(uuid) from public;
revoke all on function public.is_age_verified_adult(uuid) from anon;
grant execute on function public.is_age_verified_adult(uuid) to authenticated;


-- ---------------------------------------------------------------------------

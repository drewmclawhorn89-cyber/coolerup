-- STEP 8 of 14: Moderator queues - one per check, never mixed
-- Run this file on its own, wait for "Success", then run the next one.

-- PART 8. Moderator queues - one per check, never mixed
-- ---------------------------------------------------------------------------
create or replace function public.admin_age_verifications(_status text default 'pending')
returns table (
  user_id uuid,
  username text,
  display_name text,
  status text,
  document_type text,
  document_path text,
  selfie_path text,
  country text,
  id_date_of_birth date,
  profile_birthday date,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  rejection_reason text
)
language sql
stable
security definer
set search_path = public
as $$
  select
    v.user_id,
    p.handle as username,
    p.display_name,
    v.status,
    v.document_type,
    v.document_path,
    v.selfie_path,
    v.country,
    v.id_date_of_birth,
    p.birthday as profile_birthday,
    v.submitted_at,
    v.reviewed_at,
    v.rejection_reason
  from public.age_verifications v
  left join public.profiles p on p.id = v.user_id
  where public.has_role(auth.uid(), 'admin')
    and (_status is null or v.status = _status)
  order by v.submitted_at asc
  limit 200;
$$;

revoke all on function public.admin_age_verifications(text) from public;
revoke all on function public.admin_age_verifications(text) from anon;
grant execute on function public.admin_age_verifications(text) to authenticated;

create or replace function public.admin_adult_verifications(_status text default 'pending')
returns table (
  user_id uuid,
  username text,
  display_name text,
  status text,
  document_type text,
  document_path text,
  selfie_path text,
  country text,
  id_date_of_birth date,
  profile_birthday date,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  rejection_reason text
)
language sql
stable
security definer
set search_path = public
as $$
  select
    v.user_id,
    p.handle as username,
    p.display_name,
    v.status,
    v.document_type,
    v.document_path,
    v.selfie_path,
    v.country,
    v.id_date_of_birth,
    p.birthday as profile_birthday,
    v.submitted_at,
    v.reviewed_at,
    v.rejection_reason
  from public.adult_verifications v
  left join public.profiles p on p.id = v.user_id
  where public.has_role(auth.uid(), 'admin')
    and (_status is null or v.status = _status)
  order by v.submitted_at asc
  limit 200;
$$;

revoke all on function public.admin_adult_verifications(text) from public;
revoke all on function public.admin_adult_verifications(text) from anon;
grant execute on function public.admin_adult_verifications(text) to authenticated;


-- ---------------------------------------------------------------------------

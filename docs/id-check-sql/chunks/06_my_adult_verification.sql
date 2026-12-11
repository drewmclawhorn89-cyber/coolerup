-- STEP 6 of 14: The viewer's own 18+ adult status
-- Run this file on its own, wait for "Success", then run the next one.

-- PART 6. The viewer's own 18+ adult status
-- ---------------------------------------------------------------------------
create or replace function public.my_adult_verification()
returns table (
  status text,
  document_type text,
  country text,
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
    v.status,
    v.document_type,
    v.country,
    v.submitted_at,
    v.reviewed_at,
    v.rejection_reason
  from public.adult_verifications v
  where v.user_id = auth.uid();
$$;

revoke all on function public.my_adult_verification() from public;
revoke all on function public.my_adult_verification() from anon;
grant execute on function public.my_adult_verification() to authenticated;


-- ---------------------------------------------------------------------------

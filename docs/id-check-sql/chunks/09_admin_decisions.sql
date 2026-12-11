-- STEP 9 of 14: Moderator decisions - each writes only its own table
-- Run this file on its own, wait for "Success", then run the next one.

-- PART 9. Moderator decisions - each writes only its own table
-- ---------------------------------------------------------------------------
create or replace function public.admin_review_age_verification(
  _user_id uuid,
  _approve boolean,
  _reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  _uid uuid := auth.uid();
  _dob date;
begin
  if _uid is null or not public.has_role(_uid, 'admin') then
    return jsonb_build_object('ok', false, 'error', 'Admins only');
  end if;

  if _user_id is null then
    return jsonb_build_object('ok', false, 'error', 'Missing user');
  end if;

  if _approve then
    select v.id_date_of_birth into _dob
      from public.age_verifications v
     where v.user_id = _user_id;
    if _dob is not null and _dob > (current_date - interval '16 years')::date then
      return jsonb_build_object('ok', false, 'error', 'This ID shows someone under 16');
    end if;
  end if;

  update public.age_verifications
     set status = case when _approve then 'approved' else 'rejected' end,
         reviewed_at = now(),
         reviewed_by = _uid,
         rejection_reason = case
           when _approve then null
           else coalesce(nullif(trim(_reason), ''), 'The ID could not be verified')
         end,
         updated_at = now()
   where user_id = _user_id;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'No verification to review');
  end if;

  return jsonb_build_object('ok', true, 'status',
    case when _approve then 'approved' else 'rejected' end);
end;
$$;

revoke all on function public.admin_review_age_verification(uuid, boolean, text) from public;
revoke all on function public.admin_review_age_verification(uuid, boolean, text) from anon;
grant execute on function public.admin_review_age_verification(uuid, boolean, text) to authenticated;

create or replace function public.admin_review_adult_verification(
  _user_id uuid,
  _approve boolean,
  _reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  _uid uuid := auth.uid();
  _dob date;
begin
  if _uid is null or not public.has_role(_uid, 'admin') then
    return jsonb_build_object('ok', false, 'error', 'Admins only');
  end if;

  if _user_id is null then
    return jsonb_build_object('ok', false, 'error', 'Missing user');
  end if;

  if _approve then
    select v.id_date_of_birth into _dob
      from public.adult_verifications v
     where v.user_id = _user_id;
    if _dob is null or _dob > (current_date - interval '18 years')::date then
      return jsonb_build_object('ok', false, 'error', 'This ID does not show someone 18 or older');
    end if;
  end if;

  update public.adult_verifications
     set status = case when _approve then 'approved' else 'rejected' end,
         reviewed_at = now(),
         reviewed_by = _uid,
         rejection_reason = case
           when _approve then null
           else coalesce(nullif(trim(_reason), ''), 'The ID could not be verified')
         end,
         updated_at = now()
   where user_id = _user_id;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'No adult verification to review');
  end if;

  return jsonb_build_object('ok', true, 'status',
    case when _approve then 'approved' else 'rejected' end);
end;
$$;

revoke all on function public.admin_review_adult_verification(uuid, boolean, text) from public;
revoke all on function public.admin_review_adult_verification(uuid, boolean, text) from anon;
grant execute on function public.admin_review_adult_verification(uuid, boolean, text) to authenticated;


-- ---------------------------------------------------------------------------

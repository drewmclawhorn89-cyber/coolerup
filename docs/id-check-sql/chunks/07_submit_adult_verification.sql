-- STEP 7 of 14: Submit (or resubmit) the 18+ adult check
-- Run this file on its own, wait for "Success", then run the next one.

-- PART 7. Submit (or resubmit) the 18+ adult check
-- ---------------------------------------------------------------------------
create or replace function public.submit_adult_verification(
  _document_type text,
  _document_path text,
  _selfie_path text,
  _country text default null,
  _id_date_of_birth date default null
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  _uid uuid := auth.uid();
begin
  if _uid is null then
    raise exception 'Sign in to verify your ID';
  end if;

  if _document_type not in ('drivers_license', 'passport', 'state_id', 'national_id') then
    raise exception 'Pick a valid ID type';
  end if;

  if _document_path is null or _selfie_path is null then
    raise exception 'Both an ID photo and a selfie are required';
  end if;
  if split_part(_document_path, '/', 1) <> _uid::text
     or split_part(_selfie_path, '/', 1) <> _uid::text then
    raise exception 'Those uploads do not belong to you';
  end if;

  if _id_date_of_birth is null then
    raise exception 'Add the date of birth shown on your ID';
  end if;
  if _id_date_of_birth > (current_date - interval '18 years')::date then
    raise exception 'This ID does not show that you are 18 or older';
  end if;

  insert into public.adult_verifications as v (
    user_id, status, document_type, document_path, selfie_path,
    country, id_date_of_birth, submitted_at, reviewed_at, reviewed_by,
    rejection_reason, updated_at
  )
  values (
    _uid, 'pending', _document_type, _document_path, _selfie_path,
    _country, _id_date_of_birth, now(), null, null, null, now()
  )
  on conflict (user_id) do update set
    status = 'pending',
    document_type = excluded.document_type,
    document_path = excluded.document_path,
    selfie_path = excluded.selfie_path,
    country = excluded.country,
    id_date_of_birth = excluded.id_date_of_birth,
    submitted_at = now(),
    reviewed_at = null,
    reviewed_by = null,
    rejection_reason = null,
    updated_at = now();

  return 'pending';
end;
$$;

revoke all on function public.submit_adult_verification(text, text, text, text, date) from public;
revoke all on function public.submit_adult_verification(text, text, text, text, date) from anon;
grant execute on function public.submit_adult_verification(text, text, text, text, date) to authenticated;


-- ---------------------------------------------------------------------------

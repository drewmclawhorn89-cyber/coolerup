-- STEP 4 of 14: Carry over existing approvals that genuinely proved 18+
-- Run this file on its own, wait for "Success", then run the next one.

-- PART 4. Carry over existing approvals that genuinely proved 18+
-- ---------------------------------------------------------------------------
insert into public.adult_verifications (
  user_id,
  status,
  document_type,
  document_path,
  selfie_path,
  country,
  id_date_of_birth,
  submitted_at,
  reviewed_at,
  reviewed_by,
  rejection_reason,
  updated_at
)
select
  v.user_id,
  'approved',
  v.document_type,
  v.document_path,
  v.selfie_path,
  v.country,
  v.id_date_of_birth,
  v.submitted_at,
  v.reviewed_at,
  v.reviewed_by,
  null,
  now()
from public.age_verifications v
where v.status = 'approved'
  and v.id_date_of_birth is not null
  and v.id_date_of_birth <= (current_date - interval '18 years')::date
  and v.submitted_at >= public.id_check_started_at()
on conflict (user_id) do nothing;


-- ---------------------------------------------------------------------------

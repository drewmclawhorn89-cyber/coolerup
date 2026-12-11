-- STEP 1 of 14: The 18+ adult verification record
-- Run this file on its own, wait for "Success", then run the next one.

-- PART 1. The 18+ adult verification record
-- ---------------------------------------------------------------------------
create table if not exists public.adult_verifications (
  user_id uuid primary key references auth.users (id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  document_type text
    check (document_type in ('drivers_license', 'passport', 'state_id', 'national_id')),
  document_path text,
  selfie_path text,
  country text,
  id_date_of_birth date,
  submitted_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users (id),
  rejection_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.adult_verifications is
  '18+ ADULT ID verification. A separate moderator decision from the 16+ account check in public.age_verifications. Approval unlocks 18+ videos and Dating only; it never grants account access.';

comment on column public.adult_verifications.document_path is
  'Path inside the private age-verification bucket. Never a public URL.';

create index if not exists adult_verifications_pending_idx
  on public.adult_verifications (submitted_at)
  where status = 'pending';

create index if not exists adult_verifications_status_idx
  on public.adult_verifications (status);


-- ---------------------------------------------------------------------------

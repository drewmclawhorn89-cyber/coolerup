-- STEP 0 of 14: Prerequisites (created only if missing, nothing is overwritten)
-- Run this file on its own, wait for "Success", then run the next one.

-- PART 0. Prerequisites (created only if missing, nothing is overwritten)
-- ---------------------------------------------------------------------------

-- 0a. The 16+ table. If it already exists this is a no-op; the ALTERs below
--     then add any columns an older install is missing.
create table if not exists public.age_verifications (
  user_id uuid primary key references auth.users (id) on delete cascade,
  status text not null default 'pending',
  document_type text,
  document_path text,
  selfie_path text,
  country text,
  id_date_of_birth date,
  submitted_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid,
  rejection_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.age_verifications add column if not exists status text default 'pending';
alter table public.age_verifications add column if not exists document_type text;
alter table public.age_verifications add column if not exists document_path text;
alter table public.age_verifications add column if not exists selfie_path text;
alter table public.age_verifications add column if not exists country text;
alter table public.age_verifications add column if not exists id_date_of_birth date;
alter table public.age_verifications add column if not exists submitted_at timestamptz default now();
alter table public.age_verifications add column if not exists reviewed_at timestamptz;
alter table public.age_verifications add column if not exists reviewed_by uuid;
alter table public.age_verifications add column if not exists rejection_reason text;
alter table public.age_verifications add column if not exists created_at timestamptz default now();
alter table public.age_verifications add column if not exists updated_at timestamptz default now();

alter table public.age_verifications enable row level security;

-- 0b. The cut-off that invalidates approvals submitted before the ID
--     programme launched.
create or replace function public.id_check_started_at()
returns timestamptz
language sql
immutable
as $$
  select timestamptz '2026-12-10 00:00:00+00';
$$;

-- 0c. Where the caller was seen. Only the hosting edge writes here, so a user
--     cannot claim to be outside the UK to dodge the check.
create table if not exists public.account_access_regions (
  user_id uuid primary key,
  country_code text not null check (country_code ~ '^[A-Z]{2}$'),
  checked_at timestamptz not null default now()
);

grant select on public.account_access_regions to authenticated;
grant all on public.account_access_regions to service_role;

alter table public.account_access_regions enable row level security;

drop policy if exists "Read own access region" on public.account_access_regions;
create policy "Read own access region"
  on public.account_access_regions
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

-- 0d. Whether an account needs the 16+ check at all.
--     UK ONLY: required exactly when the account has been seen in GB.
create or replace function public.account_id_required(_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.account_access_regions r
    where r.user_id = _uid
      and r.country_code = 'GB'
  );
$$;

-- 0e. Bot accounts are exempt from the account gate.
create table if not exists public.bot_accounts (
  user_id uuid primary key references auth.users (id) on delete cascade
);

-- 0f. Role lookup. Only created when the database has no has_role() at all,
--     so an existing (possibly enum-typed) version is left untouched.
do $$
begin
  if not exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'has_role'
  ) then
    create table if not exists public.user_roles (
      user_id uuid not null references auth.users (id) on delete cascade,
      role text not null,
      primary key (user_id, role)
    );
    execute 'create function public.has_role(_uid uuid, _role text)
             returns boolean language sql stable security definer
             set search_path = public
             as ''select exists (select 1 from public.user_roles r
                                 where r.user_id = _uid and r.role = _role)''';
  end if;
end $$;


-- ---------------------------------------------------------------------------

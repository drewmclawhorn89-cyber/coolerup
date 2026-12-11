-- ============================================================================
-- SCOPE THE 16+ ACCOUNT ID CHECK TO THE UNITED KINGDOM ONLY
-- ============================================================================
-- Paste this ENTIRE file into the Supabase / Lovable SQL editor and press Run.
--
-- What changes
-- ------------
-- The 16+ ACCOUNT check (public.age_verifications) is now required ONLY for
-- accounts whose location is confirmed as the United Kingdom (GB).
--
--   * A caller confirmed in GB must have an owner-approved 16+ ID before the
--     app unlocks.
--   * A caller confirmed anywhere else, or whose location cannot be
--     established, is NOT asked for the 16+ account check.
--
-- The 18+ ADULT check (public.adult_verifications) is UNCHANGED. It still
-- applies everywhere, to everybody: 18+ videos and Dating stay locked until a
-- moderator approves an adult ID. Nothing in this file touches that path.
--
-- The two approvals remain completely separate:
--   account_id_approved()  reads age_verifications   only  -> app access
--   adult_id_approved()    reads adult_verifications only  -> 18+ / Dating
--
-- This file is SELF-CONTAINED and IDEMPOTENT:
--   * it creates anything it depends on, so it works even if the earlier ID
--     migrations (0044-0051) were never applied to this database;
--   * running it twice is safe;
--   * it uses only one level of dollar-quoting, so simple SQL editors that
--     split on semicolons will not mangle it.
-- ============================================================================


-- ---------------------------------------------------------------------------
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

-- 0b. The 18+ table. This file does not change the adult rules; it only makes
--     sure the table exists so my_account_access() below can be created on a
--     database where the split migration was never applied.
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

alter table public.adult_verifications enable row level security;

-- 0c. The cut-off that invalidates approvals submitted before the ID
--     programme launched.
create or replace function public.id_check_started_at()
returns timestamptz
language sql
immutable
as $$
  select timestamptz '2026-12-10 00:00:00+00';
$$;

-- 0d. Bot accounts are exempt from the account gate.
create table if not exists public.bot_accounts (
  user_id uuid primary key references auth.users (id) on delete cascade
);

-- 0e. Role lookup. Only created when the database has no has_role() at all,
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
-- PART 1. Where the caller was seen
-- ---------------------------------------------------------------------------
-- Only the hosting edge may write here. The client cannot set its own country,
-- so "I am not in the UK" is not something a user can claim for themselves.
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


-- ---------------------------------------------------------------------------
-- PART 2. THE CHANGE: the 16+ check is required in the UK only
-- ---------------------------------------------------------------------------
-- Required exactly when the account has been seen in GB. No recorded location,
-- or a recorded location outside GB, means the 16+ check is not required.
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

revoke execute on function public.account_id_required(uuid) from public;
revoke execute on function public.account_id_required(uuid) from anon;
grant execute on function public.account_id_required(uuid) to authenticated;
grant execute on function public.account_id_required(uuid) to service_role;


-- ---------------------------------------------------------------------------
-- PART 3. Account access still reads the 16+ check ONLY
-- ---------------------------------------------------------------------------
-- Re-created so the "not required here" branch is guaranteed to be the UK-only
-- rule above, even on a database that still holds an older copy of this
-- function.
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
-- PART 4. Adult access still reads the 18+ check ONLY (unchanged, worldwide)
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


-- ---------------------------------------------------------------------------
-- PART 5. One call that reports both approvals, plus whether the 16+ check
--         applies to this account at all
-- ---------------------------------------------------------------------------
-- The return type changes (id_required is new), so the old function has to go.
-- If something still depends on it, fall back to CASCADE instead of failing
-- the whole script.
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
-- PART 6. Refresh the API schema cache
-- ---------------------------------------------------------------------------
notify pgrst, 'reload schema';

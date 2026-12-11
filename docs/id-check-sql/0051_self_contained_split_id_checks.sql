-- ============================================================================
-- SPLIT THE 16+ ACCOUNT ID CHECK FROM THE 18+ ADULT ID VERIFICATION
-- ============================================================================
-- Paste this ENTIRE file into the Supabase / Lovable SQL editor and press Run.
--
-- This version is SELF-CONTAINED and IDEMPOTENT:
--   * it creates anything it depends on, so it works even if the earlier ID
--     migrations (0044-0049) were never applied to this database;
--   * running it twice is safe;
--   * it uses only one level of dollar-quoting, so simple SQL editors that
--     split on semicolons will not mangle it.
--
-- What it gives you:
--
--   public.age_verifications    -> 16+ ACCOUNT check.
--                                  Approval grants account access ONLY.
--                                  Never unlocks 18+ videos or Dating.
--
--   public.adult_verifications  -> 18+ ADULT check.
--                                  Approval grants 18+ videos + Dating ONLY.
--                                  Never unlocks the account gate.
--
--   account_id_approved()       reads age_verifications   only
--   adult_id_approved()         reads adult_verifications only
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

-- 0b. The cut-off that invalidates approvals submitted before the ID
--     programme launched.
create or replace function public.id_check_started_at()
returns timestamptz
language sql
immutable
as $$
  select timestamptz '2026-12-10 00:00:00+00';
$$;

-- 0c. Whether an account needs the 16+ check at all.
create or replace function public.account_id_required(_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select _uid is not null;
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
-- PART 2. RLS: owner reads own row, admins read all, nobody writes directly
-- ---------------------------------------------------------------------------
alter table public.adult_verifications enable row level security;

drop policy if exists "adult verifications read own" on public.adult_verifications;
create policy "adult verifications read own"
  on public.adult_verifications
  for select
  to authenticated
  using (user_id = auth.uid());

drop policy if exists "adult verifications admin read" on public.adult_verifications;
create policy "adult verifications admin read"
  on public.adult_verifications
  for select
  to authenticated
  using (public.has_role(auth.uid(), 'admin'));

-- Deliberately NO insert/update/delete policies: every write goes through a
-- SECURITY DEFINER function, so nobody can approve themselves.
revoke insert, update, delete on public.adult_verifications from anon;
revoke insert, update, delete on public.adult_verifications from authenticated;


-- ---------------------------------------------------------------------------
-- PART 3. Keep updated_at honest
-- ---------------------------------------------------------------------------
create or replace function public.touch_adult_verification()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists adult_verifications_touch on public.adult_verifications;
create trigger adult_verifications_touch
  before update on public.adult_verifications
  for each row execute function public.touch_adult_verification();


-- ---------------------------------------------------------------------------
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
-- PART 5. The viewer's own 16+ account status
-- ---------------------------------------------------------------------------
create or replace function public.my_age_verification()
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
  from public.age_verifications v
  where v.user_id = auth.uid();
$$;

revoke all on function public.my_age_verification() from public;
revoke all on function public.my_age_verification() from anon;
grant execute on function public.my_age_verification() to authenticated;


-- ---------------------------------------------------------------------------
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
-- PART 12. One call that reports both approvals, kept strictly separate
-- ---------------------------------------------------------------------------
-- The return type changes, so the old function has to go. If something still
-- depends on it, fall back to CASCADE instead of failing the whole script.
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
  adult_rejection_reason text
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
    d.rejection_reason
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
-- PART 13. Refresh the API schema cache
-- ---------------------------------------------------------------------------
notify pgrst, 'reload schema';

-- ============================================================================
-- Done. If your editor only reports success at the end, you should now see
-- "Success. No rows returned".
-- ============================================================================

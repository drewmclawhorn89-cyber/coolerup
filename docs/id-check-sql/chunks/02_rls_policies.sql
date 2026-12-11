-- STEP 2 of 14: RLS: owner reads own row, admins read all, nobody writes directly
-- Run this file on its own, wait for "Success", then run the next one.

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

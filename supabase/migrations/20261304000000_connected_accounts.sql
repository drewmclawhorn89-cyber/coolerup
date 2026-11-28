-- ===========================================================================
-- 20261304000000 · CONNECTED ACCOUNTS
--
-- Links third-party accounts to ONE Coolerup account, stored by `user_id`
-- (public.profiles.id / auth.users.id) — never on the device — so signing in
-- on a new phone shows the same connected accounts.
--
-- Only public identifiers are stored (email, phone, @handle). No passwords,
-- no secrets, no OAuth tokens. Real OAuth links live in auth.identities,
-- managed by Supabase.
-- ===========================================================================

create table if not exists public.connected_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  provider text not null,
  identifier text,
  connected_at timestamptz not null default now(),
  unique (user_id, provider)
);

create index if not exists connected_accounts_user_idx
  on public.connected_accounts (user_id);

alter table public.connected_accounts enable row level security;

-- A user can only ever see and change their own links.
drop policy if exists "connected_accounts select own" on public.connected_accounts;
create policy "connected_accounts select own"
  on public.connected_accounts for select
  to authenticated
  using (user_id = auth.uid());

drop policy if exists "connected_accounts insert own" on public.connected_accounts;
create policy "connected_accounts insert own"
  on public.connected_accounts for insert
  to authenticated
  with check (user_id = auth.uid());

drop policy if exists "connected_accounts update own" on public.connected_accounts;
create policy "connected_accounts update own"
  on public.connected_accounts for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "connected_accounts delete own" on public.connected_accounts;
create policy "connected_accounts delete own"
  on public.connected_accounts for delete
  to authenticated
  using (user_id = auth.uid());

grant select, insert, update, delete on public.connected_accounts to authenticated;

notify pgrst, 'reload schema';

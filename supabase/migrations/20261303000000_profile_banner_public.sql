-- ===========================================================================
-- 20261303000000 · PROFILE BANNER IS ALWAYS PUBLIC
--
-- The profile cover / background banner is account-level data and must be
-- visible to EVERYONE: owner, followers, non-followers, strangers and
-- logged-out visitors — even when the account is Private (Private only hides
-- videos/lists, never the banner).
--
-- This migration:
--   1. Re-asserts column-level SELECT grants for the banner columns so anon
--      and authenticated visitors can always read them.
--   2. Adds `profiles` to the realtime publication so an owner's banner change
--      reaches every open profile instantly (no refresh, no device cache).
--   3. Never deletes or rewrites existing banner data.
-- ===========================================================================

do $$
begin
  if to_regclass('public.profiles') is not null then
    execute 'grant select (cover_url, cover_hidden, cover_deleted_at) on public.profiles to anon, authenticated';
  end if;
end $$;

-- Realtime banner sync. `alter publication ... add table` is not idempotent,
-- so guard it by checking pg_publication_tables first.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1
       from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'profiles'
     ) then
    execute 'alter publication supabase_realtime add table public.profiles';
  end if;
end $$;

notify pgrst, 'reload schema';

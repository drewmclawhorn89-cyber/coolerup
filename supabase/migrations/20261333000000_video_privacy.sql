-- ---------------------------------------------------------------------------
-- Per-video privacy ("Private") for short-form and long-form videos.
--
-- Until now privacy was account-wide only (`profiles.is_private`). A creator
-- could hide their whole profile, but not a single clip. This adds a per-row
-- switch:
--
--   videos.is_private       short-form posts (the feed)
--   full_videos.is_private  long-form posts (the Videos tab / watch pages)
--
-- Rules:
--   * Default false, so every existing row keeps behaving exactly as it does
--     today. Nothing is retroactively hidden.
--   * A private row is readable by its owner (and admins/owner) only. This is
--     enforced in the database with a RESTRICTIVE select policy, so a private
--     video cannot be read by another account even if the browser is patched.
--     The app also filters client-side so the UI never shows a dead card.
--   * Insert/update/delete are untouched: only the owner could write their own
--     rows before, and that is still true.
--
-- Safe to re-run: columns are added with IF NOT EXISTS and policies are
-- dropped before being recreated.
-- ---------------------------------------------------------------------------

-- 1. Columns ---------------------------------------------------------------

do $$
begin
  if to_regclass('public.videos') is not null then
    alter table public.videos
      add column if not exists is_private boolean not null default false;
  end if;

  if to_regclass('public.full_videos') is not null then
    alter table public.full_videos
      add column if not exists is_private boolean not null default false;
  end if;
end $$;

-- 2. Short-form videos: private rows are owner/admin only ------------------

do $$
begin
  if to_regclass('public.videos') is not null then
    drop policy if exists "videos_private_guard" on public.videos;

    create policy "videos_private_guard" on public.videos
      as restrictive for select to anon, authenticated
      using (
        coalesce(is_private, false) = false
        or user_id = auth.uid()
        or public.is_admin_uid(auth.uid())
        or public.is_owner_uid(auth.uid())
      );
  end if;
end $$;

-- 3. Long-form videos: same rule -------------------------------------------

do $$
begin
  if to_regclass('public.full_videos') is not null then
    drop policy if exists "full_videos_private_guard" on public.full_videos;

    create policy "full_videos_private_guard" on public.full_videos
      as restrictive for select to anon, authenticated
      using (
        coalesce(is_private, false) = false
        or user_id = auth.uid()
        or public.is_admin_uid(auth.uid())
        or public.is_owner_uid(auth.uid())
      );
  end if;
end $$;

-- 4. Keep private rows out of the sitemap ----------------------------------
--
-- /sitemap.xml reads with the publishable (anon) key, so the restrictive
-- policy already hides private rows. This index keeps those reads cheap.

do $$
begin
  if to_regclass('public.videos') is not null then
    create index if not exists videos_public_feed_idx
      on public.videos (created_at desc)
      where coalesce(is_private, false) = false;
  end if;

  if to_regclass('public.full_videos') is not null then
    create index if not exists full_videos_public_idx
      on public.full_videos (created_at desc)
      where coalesce(is_private, false) = false;
  end if;
end $$;

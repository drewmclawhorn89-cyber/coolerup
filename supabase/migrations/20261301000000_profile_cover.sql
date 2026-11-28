-- ===========================================================================
-- 20261301000000 · PROFILE COVER / BACKGROUND BANNER
--
-- Stores each user's Facebook-style profile cover image on their account by
-- `user_id` (`public.profiles.id`), never on-device only, so covers travel
-- across devices and are visible to every profile visitor.
--
-- Includes soft-delete moderation columns (`cover_hidden`, `cover_deleted_at`)
-- so flagged covers trigger a Warning + soft-delete only (never hard-delete)
-- and owner @drewmclawhorn3 is never banned.
-- ===========================================================================

alter table public.profiles
  add column if not exists cover_url text,
  add column if not exists cover_hidden boolean not null default false,
  add column if not exists cover_deleted_at timestamptz;

do $$
begin
  if to_regclass('public.profiles') is not null then
    execute 'grant select (cover_url, cover_hidden, cover_deleted_at) on public.profiles to anon, authenticated';
    execute 'grant update (cover_url, cover_hidden, cover_deleted_at) on public.profiles to authenticated';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Storage bucket `profile-covers` (public read, owner-scoped writes by uid)
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'profile-covers',
  'profile-covers',
  true,
  10485760,
  array[
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'image/avif'
  ]
)
on conflict (id) do update
  set public = true,
      file_size_limit = 10485760;

drop policy if exists "profile-covers public read" on storage.objects;
create policy "profile-covers public read"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id = 'profile-covers');

drop policy if exists "profile-covers owner insert" on storage.objects;
create policy "profile-covers owner insert"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'profile-covers'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "profile-covers owner update" on storage.objects;
create policy "profile-covers owner update"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'profile-covers'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'profile-covers'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "profile-covers owner delete" on storage.objects;
create policy "profile-covers owner delete"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'profile-covers'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

notify pgrst, 'reload schema';

-- 20261329000000_ensure_sounds_bucket.sql
--
-- Fixes "Couldn't upload that song. Check your connection and try again." in
-- the Music tab.
--
-- Root cause found by probing the live project (ojpwnulpmqfmjwqaplwe):
--
--   GET /storage/v1/object/public/sounds/anything  ->  {"code":"NoSuchBucket"}
--   GET /storage/v1/object/public/videos/anything  ->  {"code":"NoSuchKey"}
--
-- The `sounds` bucket itself is missing on the live database, so every
-- `supabase.storage.from('sounds').upload(...)` call fails with "Bucket not
-- found" before RLS is even consulted, and the client showed its generic
-- connection message. `public.sounds` is fine (user_id / source / cover_url all
-- exist), so only the storage half of 20261203000000_fix_sounds_rls.sql is
-- missing.
--
-- This migration is that storage half, written to be safe to run on any state:
-- it creates the bucket if it is absent, repairs its settings if it exists, and
-- re-creates the owner-scoped object policies. Nothing here drops user data.
--
-- Access model (unchanged from 20261203000000_fix_sounds_rls.sql):
--   read   everyone        -> the Music tab streams these files
--   write  {uid}/... only  -> (storage.foldername(name))[1] = auth.uid()

-- ---------------------------------------------------------------------------
-- 1. The bucket
-- ---------------------------------------------------------------------------
-- 25 MB per file, matching MAX_SONG_UPLOAD_BYTES in src/lib/songUpload.ts.
-- `allowed_mime_types` is deliberately left unset: the same bucket holds the
-- optional cover art (image/jpeg, image/png, image/webp) as well as audio, and
-- an allowlist here would reject uploads from browsers that report an unusual
-- audio MIME type. Ownership is enforced by the path policy below instead.

insert into storage.buckets (id, name, public, file_size_limit)
values ('sounds', 'sounds', true, 26214400)
on conflict (id) do update
  set public = true,
      file_size_limit = 26214400;

-- ---------------------------------------------------------------------------
-- 2. Object policies
-- ---------------------------------------------------------------------------

alter table storage.objects enable row level security;

drop policy if exists "public read sounds bucket" on storage.objects;
create policy "public read sounds bucket"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id = 'sounds');

drop policy if exists "users upload their own sounds" on storage.objects;
create policy "users upload their own sounds"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'sounds'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "users update their own sound objects" on storage.objects;
create policy "users update their own sound objects"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'sounds'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'sounds'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "users delete their own sound objects" on storage.objects;
create policy "users delete their own sound objects"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'sounds'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- ---------------------------------------------------------------------------
-- 3. Table policies (re-asserted so this migration alone is enough)
-- ---------------------------------------------------------------------------
-- If the storage half of 20261203000000 was skipped, the table half may have
-- been skipped too. These are the same idempotent statements as
-- 20261204000000_security_hardening.sql, so re-running them is a no-op there.

alter table public.sounds enable row level security;

drop policy if exists "sounds are public" on public.sounds;
drop policy if exists "signed in users create sounds" on public.sounds;
drop policy if exists "creators update own sounds" on public.sounds;

drop policy if exists "public read sounds" on public.sounds;
create policy "public read sounds" on public.sounds
  for select to anon, authenticated
  using (true);

drop policy if exists "owner insert sounds" on public.sounds;
create policy "owner insert sounds" on public.sounds
  for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "owner update sounds" on public.sounds;
create policy "owner update sounds" on public.sounds
  for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "owner delete sounds" on public.sounds;
create policy "owner delete sounds" on public.sounds
  for delete to authenticated
  using (auth.uid() = user_id);

grant select on public.sounds to anon, authenticated;
grant insert, update, delete on public.sounds to authenticated;

notify pgrst, 'reload schema';

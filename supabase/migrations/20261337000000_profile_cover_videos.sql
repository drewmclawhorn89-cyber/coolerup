-- ===========================================================================
-- 20261337000000 · VIDEO PROFILE COVERS / BACKGROUNDS
--
-- Expands `profile-covers` storage bucket to accept video cover loops
-- (MP4, WebM, MOV/QuickTime, M4V, OGG, 3GPP) up to 50 MB so users can put
-- videos as their page background across phone, tablet, and desktop.
-- ===========================================================================

update storage.buckets
set
  file_size_limit = 52428800,
  allowed_mime_types = array[
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'image/avif',
    'video/mp4',
    'video/webm',
    'video/quicktime',
    'video/x-m4v',
    'video/ogg',
    'video/3gpp'
  ]
where id = 'profile-covers';

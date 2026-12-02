# Fix: bad videos are not being hidden

## Root cause
- [x] Text classifier works in the live DB (`safety_check` returns reasons)
- [x] Visual scanner is dead: queue is never drained, `moderate-media` not deployed/scheduled
- [x] `storage:` paths are handed to Sightengine unresolved, so every scan would fail
- [x] Sightengine *video* responses are read from the wrong shape (frames[] ignored)
- [x] Reports never hide content

## Fix
- [x] Server-side scan runner (drains queue, resolves storage URLs, aggregates frames)
- [x] `/api/moderation/scan` route (auth + admin-only sweep)
- [x] Kick a scan right after every upload
- [x] Admin "Safety scan" panel with pending count + Scan now + Scan all existing
- [x] Migration: auto-hide a video after 3 distinct serious reports (works with no API key)
- [x] Fix edge function parity (storage URLs + frame aggregation)
- [x] Tests for URL resolution, frame aggregation, report autohide SQL
- [x] Run typecheck + tests, push branch, open PR

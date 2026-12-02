# Fix: bad videos are not being hidden

## Root cause
- [x] Text classifier works in the live DB (`safety_check` returns reasons)
- [x] Visual scanner was dead: queue never drained, `moderate-media` not deployed/scheduled
- [x] `storage:` paths were handed to Sightengine unresolved, so every scan would fail
- [x] Sightengine *video* responses were read from the wrong shape (frames[] ignored)
- [x] Reports never hid content

## Fix, part 1 (merged in #372)
- [x] Server-side scan runner (drains queue, resolves storage URLs, aggregates frames)
- [x] `/api/moderation/scan` route (auth + admin-only sweep)
- [x] Kick a scan right after every upload
- [x] Admin "Safety scan" panel with pending count + Scan now + Scan all existing
- [x] Migration: auto-hide a video after 3 distinct serious reports
- [x] Fix edge function parity (storage URLs + frame aggregation)
- [x] Tests, typecheck, push, PR — merged to main

## Fix, part 2 — works with no API key at all
- [x] File fingerprint on every upload (SHA-256, head+tail+size)
- [x] Hide any re-upload of a file that was already removed
- [x] Repeat offender: 3 removals hides the rest of the account
- [x] Wider word-boundary text list (sex, tits, naked, onlyfans, …)
- [x] Backfill: hide videos that already have 3+ serious reports
- [x] Tests, typecheck, build, push, PR

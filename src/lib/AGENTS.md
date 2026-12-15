# src/lib rules

- Watermark detection: existingWatermark.ts reads the whole decoded frame (plain and white-isolated) for app names; container metadata only names the app on visibly marked files and is the fallback when frames cannot be decoded, because clean files that passed through TikTok/CapCut must still get the Coolerup mark.
- Community GIF lists (browse and search in gif.ts) page through one client-side shuffle of the public pool so order is random without repeats; per-profile and "my GIFs" shelves stay newest first.
- Coolerup AI text quotas use src/lib/aiMessageLimits.ts for period boundaries and limits; /api/ai/chat counts server-saved user messages across all threads in that period, so paid and trial quotas survive reloads and cannot reset by switching threads.
- New account trials and local trial helpers share TRIAL_MS in src/lib/trial.ts; preserve stored expiry dates so duration changes never restart canceled or used grants.
- Offline video saves use the account's server-returned allowance shared across short/full stores and serialize downloads to prevent concurrent saves exceeding the cap; existing downloads are never silently deleted after a downgrade.
- Offline music downloads and user-file imports use the server-returned music allowance and a separate serialized music lock; music never consumes video slots, and replacing a saved song is allowed at the cap.
- Resolve app purchase price and duration through subscriptionBilling.ts on the server; carry billing in verified payment metadata and default historical purchases to monthly, so a yearly checkout cannot receive only monthly access.
- The download mark is two lines (logo + app name, @username beneath, shrunk to fit) placed via watermarkInsets in both encoders, because phones crop the sides of a video that fills the screen and edge-hugging or one-line marks got cut off.
- A feed open with no cached videos asks for a small random-cursor batch first (fetchVideos fastStart) so the first video never waits on the full id list; later pages skip those ids.
- Opened content players request unmuted autoplay without app-required play/unmute taps; decorative thumbnails and local camera previews are separate. Feed sound is toggled only from ShareMenu via VideoCard.toggleSound, playback requests keep the chosen sound setting after autoplay errors, and the active card autoplays even in Low Data Mode.

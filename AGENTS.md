<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

- Keep phone navigation and video sizing responsive within the existing feed components; use dynamic viewport height and safe-area insets so installed apps and browser controls do not hide actions.
- Account verification uses separate requests and badge tables with database-enforced admin review; never trust editable profile fields for badges, and keep age verification independent.
- The root sign-in dialog prompts once per launch after session hydration for signed-out visitors; keep dismissal and public browsing available without automatic re-prompting on navigation.

- Beta access (/beta) is gated by the admin row in user_roles via has_role, never a username or client-side password; beta flags live in beta_features (admin-only RLS).

- YouTube additions use authenticated server functions and full_videos source fields; play embeds separately from uploaded media so YouTube links are never treated as downloadable files.

- Secrets live in the hosting environment, never in the repo. `.env` is gitignored and untracked; `.env.example` holds blank placeholders only. Anything named `VITE_*` is inlined into the browser bundle and is therefore public, so a secret must never carry that prefix. Rotate a leaked key rather than trying to scrub it — the value stays readable in git history.
- Bind moderation owner permissions to the verified account UUID plus an admin role, never an editable handle; renaming must not transfer ownership.
- Enforce text safety and mute restrictions with database triggers, serialize strikes per account and deduplicate by content ID; browser checks alone are bypassable.
- Keep pending TikTok schema typings in a migration-matched extension of the generated client; this preserves typed queries without modifying generated files or changing authentication.
- Route all video download/share exports through Smart Watermark detection on the source bytes; preserve detected existing watermarks unchanged, otherwise require the moving Coolerup mark, so filenames and captions cannot bypass the rule.
- Installed iPhone app uses an opaque black status bar (apple-mobile-web-app-status-bar-style "black"); translucent pushed page headers under the notch on pages without safe-area padding.
- Home-screen installation uses existing manifest metadata and a Settings guide available signed out; do not add offline caching or alter messaging workers for install-only requests.
- Published phone and desktop experiences must share the same account and content backend; avoid separate user databases so accounts, videos, and messages remain consistent.
- Every route sets staticData.sitemap; /sitemap.xml is a server route that lists public profiles and free, ready full videos via the publishable key, so Google sees new content without edits.
- Per-video privacy is a row flag (`videos.is_private`, `full_videos.is_private`) separate from whole-account `profiles.is_private`: private rows are visible only to their owner (plus admins/owner) via a restrictive select policy, stay out of feeds, public profile grids, counts, related lists, and /sitemap.xml, and default OFF so existing posts are unaffected. On the owner's own profile they live in a dedicated owner-only Private tab, so the Videos tab stays public-only and the two grids never overlap.
- Profile full-length videos have their own tab and reuse the filtered full-video query scoped by account UUID and existing watch cards; this preserves takedowns, privacy, and playback gates.
- Profile GIFs/stickers have their own tab using public GIF rows scoped by account UUID behind the profile privacy gate; private creations stay out of public profiles.
- Creator offers, memberships, and member posts stay separate from app plans; verified paid invoices grant environment-scoped access enforced by database and private-storage policies, never by the browser. Keep live checkout blocked until creator payouts and tax setup are implemented.
- Member media uses the private members-only bucket with short-lived signed URLs; publish through the Members profile tab, preserve owner read access, and enforce mute/bans and caption safety in the database.
- Managed payments use the shared gateway-backed Stripe utility and a signature-verified public webhook; confirm membership payment server-side before unlocking content and retain paid-through dates when canceling renewal.
- Profile media tab totals use the shelf's visibility filters and full pagination; private sections show no visitor count.
- Store profile-only section choices on the account profile, preserving independent whole-account privacy and liked-video visibility; section choices never grant feed access.
- Never paint a status badge over the video picture itself: paid prices and the 18+ label belong on the gate or the shelf, not on the frame, so a creator watching their own paid or mature post sees a clean video.
- Story replies reuse sendDirectMessage for inbox delivery and existing privacy/moderation checks; pause story progression while composing. A story tray is an ordered playlist: tapping the right third advances, the left third rewinds (restarting the first item), videos advance on end, and the last item closes the viewer; the top progress bars track the current item's real playback position.
- Strike ladder lives in the hidden_content trigger (am_strike_ladder): strike = active Auto Ban takedown; 2 = 24h mute enforced by am_mute_guard insert triggers, 3 = ban + identity bans; owner/admins exempt.
- 24/7 TikTok import runs via managed HTTP schedule to /api/public/jobs/tiktok-sync every 15 min; the DB claim (interval_minutes) still throttles runs.
- Coolerup AI text chat: threads in ai_threads/ai_messages (owner RLS), streamed via /api/ai/chat with bearer auth; server writes messages.
- App emails use the server-only managed send helper and protected /lovable/email preview; bypass app middleware for /lovable/* and retain the entities compatibility aliases so rendering and platform callbacks work without an app-owned email queue.
- Coolerup AI voice calls use the /api/live WebSocket relay (src/lib/live-relay.server.ts) that verifies the Supabase token in app.start before opening a paid Gateway session; keeps calls limited to signed-in accounts.
- Account-level settings (notification types, who-comment, allow-download, suggest-account) mirror into public.user_settings via src/lib/accountSettings.ts; push, comments trigger, downloads and suggestions read them there so choices hold across devices and for other viewers.
- Bot accounts are listed in public.bot_accounts (server-written, public read) and the hourly bot-activity App Workflow creates them and has them follow/comment/repost; VerifiedBadge shows the Bot badge from that table so bots are never mistaken for people.
- Account verification and creator subscriptions require 10,000 followers (admin exempt); enforced by DB triggers via public.follower_count, mirrored in src/lib/followerRequirement.ts.
- Coolerup AI text quotas use src/lib/aiMessageLimits.ts for period boundaries and limits; /api/ai/chat counts server-saved user messages across all threads in that period, so paid and trial quotas survive reloads and cannot reset by switching threads.
- The AI video-call face is two stills of the same portrait (mouth closed / mouth open) cross-faded by src/components/AiFace.tsx, driven by src/lib/aiSpeaking.ts reading the playback audio element; the live model has no video input, so never claim the AI sees the caller's camera.
- New account trials and local trial helpers share TRIAL_MS in src/lib/trial.ts; preserve stored expiry dates so duration changes never restart canceled or used grants.
- Creator video ads use full_videos.ad_video_url with database-checked creator-owned storage refs; play them only for Videos-tab visits and never for viewers with ad-free access.
- Video and YouTube posting forms use CreatorAdPicker and finish any selected ad upload before inserting the post, so its initial row already contains the ad ref.
- YouTube watch pages use the official IFrame API through YouTubeEmbed to count first playback and track watch history; iframe loads, pauses and pre-rolls must not count as watching.
- Profile search metadata uses a public, publishable-key SSR query projecting only handle, display name and bio with sitemap visibility filters; nonpublic profiles are noindex and account-private data never enters search metadata.
- Use src/lib/siteIdentity.ts for app identity and outbound public URLs; leaf routes own canonical metadata, while private account screens remain noindex, so preview links and private screens are not promoted to search engines.

- Resolve Stripe checkout mode from the managed build token before legacy public keys, never a hardcoded live fallback; select the matching server connection so preview cannot charge live when both connections exist.
- Derive profile friendship from accepted follows in both directions, never pending requests or a stored friendship flag; this keeps the label aligned with existing follow and privacy rules.
- Manual Venmo orders reuse pending_purchases with server-resolved prices; protected approval updates trigger atomic fulfillment with a fulfillment marker, so proof alone never unlocks purchases and later edits never restore canceled grants.
- Keep browser frame targets separate from visited-address history so in-frame navigation supports Back/Forward without reloading each reported address; Netflix uses an external browser/app for DRM and never a shared proxied login.
- The Browser tab launches validated websites externally via Android Chrome intents, iOS Chrome schemes, or normal desktop links; retain an explicit regular-browser fallback because websites and DRM may reject embedded browsing.
- Offline video saves use the account's server-returned allowance shared across short/full stores and serialize downloads to prevent concurrent saves exceeding the cap; existing downloads are never silently deleted after a downgrade.
- Offline music downloads and user-file imports use the server-returned music allowance and a separate serialized music lock; music never consumes video slots, and replacing a saved song is allowed at the cap.
- Resolve app purchase price and duration through subscriptionBilling.ts on the server; carry billing in verified payment metadata and default historical purchases to monthly, so a yearly checkout cannot receive only monthly access.

# Roadmap

- [x] Hide the next-year Christmas countdown after Christmas Live ends; bring it back on November 1 on the home banner and event page. All 70 focused tests and four preview date checks pass without hydration errors; required package update applied, build OK.
- [x] Remove Firebase and Google Meet: deleted their integrations, packages, configuration, page and navigation; Cloud accounts/data remain in use. Build OK, 41 focused tests passed, and preview checks found no Google Meet page/menu or Firebase/Meet service requests.
- [x] Include 4K Ultra HD with Pro and 8K/4K with VIP only; retired separate Ultra HD add-ons, updated quality gates, checkout and upgrade prompts, and preserved historical payment records. Paid/trial entitlement, plan-screen, playback, capture and historical-payment tests pass; build OK.

- [ ] Repair all sign-in methods: same Cloud accounts on public domains, phone codes, email failures, and installed-app callbacks; verify sign-in and account persistence.

- [x] Restore the earlier sound and mute behavior: feed opens muted, the floating Tap for sound/Mute sound control returns, and Share has no sound control. Uploaded feed video mute/unmute, Share and reload verified on a phone-sized preview; other playback surfaces match the earlier version.

- [x] Apply missing story highlight setup; signed-in creation, reload, viewer opening and deletion verified using only a temporary test highlight.

- [x] Require account ID worldwide with no location bypasses; 44 tests pass and signed-in Home, Settings and Messages show the ID lock. Adult checks, valid approvals and owner/bot exemptions unchanged. Supersedes both UK-only tasks below.

- [x] Fix non-UK accounts incorrectly receiving the UK ID pop-up: only confirmed GB locations require account ID, missing locations no longer count as UK. 44 tests pass; signed-in Home, Settings and Messages open without the pop-up; adult gates unchanged. Real UK edge detection remains unverified.

- [x] Scope account ID popup to UK using server-recorded edge country; adult gates unchanged. Superseded unknown-location lock above: only confirmed GB now requires account ID. Actual UK/non-UK edge location requires publishing and cannot be simulated by browser headers.

- [x] Clean videos whose file only passed through TikTok/CapCut now get the Coolerup mark; only a mark visible in the picture keeps a download unchanged (whole-frame text read incl. faint white marks). Measured on 40 real videos; clean file encoded with mark and sound, TikTok- and Snapchat-marked files byte-identical. Creators' own downloads stay clean. HEVC files could not be decoded in the test browser.
- [x] Show GIFs made on Coolerup mixed in a random order (browse and search in every GIF picker); shuffle tested for no repeats or losses. Not seen in the running app: the test account is behind the update screen.
- [x] Require age 16+ and an owner-approved ID for every account: lock screen for new and existing accounts, database refuses posts, comments, messages, likes, follows, reposts and saves from unapproved accounts, AI chat and calls refuse them, 18+ needs an ID showing 18+. Lock screen and rules tested; 28 accounts are now locked, owner and bots exempt. Not seen in the running app (update screen blocks the test account); phone-number-only sessions unchecked. Takes effect for everyone after publishing.

- [x] Fix watermark exports for new and old videos: real posted TikTok file downloads byte-for-byte unchanged; clean sample exports carry one moving Coolerup mark and sound, verified at 1/4/7 seconds.
- [x] Include existing watermarks on older or mislabeled uploads: inspect before encoding even for Coolerup/false rows; real re-uploaded Coolerup-marked sample remains byte-for-byte unchanged. Already-burned marks are not removed from source files.
- [x] Fix video profile backgrounds: cover storage now accepts video up to 50 MB; fallback uses account-first folders; signed-in upload, reload, and visitor playback verified. Removed only the test post and test background.
- [x] Remove the source question from both posting screens and inspect each uploaded video automatically; phone screens verified without picker, real TikTok source saves on posting, 182 focused tests pass.

- [x] Follow the latest request to keep Google sign-in available; managed provider enabled, six tests pass, phone/desktop button verified, and clicking starts the OAuth flow. Completing Google account consent remains untested.

- [x] Fix "Continue with Google" sign-in: use the managed OAuth helper directly for browser redirects and preview popups, rather than a raw-provider attempt or app-owned frame navigation.

- [x] Add a Facebook tab to the More menu that plays Facebook inside the tab through Coolerup's own proxy (feed, Watch, Reels, saved links) instead of handing off to another app; phone layout, in-tab Reels playback, ?feed=facebook deep link and 4 panel tests verified.

- [x] Add yearly Plus/Pro/VIP subscriptions at $24/$48/$72 alongside monthly billing, with server-resolved card/Google Pay/Venmo prices and 365-day account fulfillment without automatic renewal. 105 focused tests pass; signed-in phone prices and real unpaid Venmo order readback/cancellation verified. No completed live charge tested.

- [x] Increase Pro offline music allowance to 50 songs for subscriptions and trials; database tests and phone card verified, Plus remains 20.
- [x] Remove the offline video count limit for VIP subscriptions and trials; preserve Plus/Pro limits and clarify unlimited count in the app. Server allowance, browser interpretation, boundary tests and signed-in phone card verified.

- [x] Change paid AI text allowances to 100/200/300 per UTC calendar month; free remains 20/day. Server quota boundary tests and signed-in phone plan cards verified.
- [x] Show only included benefits on each subscription, removing excluded-benefit lines; phone cards verified.
- [x] Verify Plus never advertises or grants ad-free viewing; Pro/VIP remain ad-free. Paid and trial entitlement tests pass.

- [x] Switch the Browser tab to external Chrome opening with a regular-browser fallback; launch tests pass, external Wikipedia opens, phone layout verified. Native Chrome launching requires a real phone with Chrome installed.
- [x] Add 20 offline music downloads to Plus subscriptions and trials, separate from videos; enforce allowance on downloads and file imports with concurrency tests. Real Plus trial and saved song readback verified; audio playback was not confirmed in the headless browser.
- [x] Remove the Browser tab from app navigation; More menu verified.
- [x] Remove eBay and Netflix tabs from app navigation; More menu verified.
- [x] Explicitly list and verify VIP ad-free viewing; paid and trial entitlement tests pass.
- [x] Clearly list every app subscription benefit and limit without vague inherited-benefit wording; phone cards verified, unsupported priority-upload promise removed.

- [x] Fix blocked Google-frame searches with existing real web results and a working home search form; verified a result opens, Back/Forward, and phone/desktop search buttons. Sites that reject embedded browsing still need the external browser.

- [x] Limit Plus paid and trial offline libraries to 20 videos across short and full videos; preserve Pro/VIP's 50, serialize concurrent saves, show account allowance in Settings. Server allowance and boundary tests pass; real Plus meter reads 20. 134 focused tests pass.
- [ ] Play Netflix inside the Netflix tab (blocked by Netflix's framing and protected-playback requirements; external app/browser path available).

- [x] Add Venmo alongside existing card payments for app plans and coin packs; manual admin review, real order creation/cancellation verified. Completed card charge remains unverified.
- [x] Verify Venmo appears beside Card on the subscription payment screen; include a paid Venmo alternative on trial screens.
- [x] Fix approved Venmo purchases not unlocking: atomic fulfillment on approval, repeat-grant protection, pending-order refresh, and repair the specific approved Plus order; Active readback verified. Approval safety tests pass.
- [x] Correct browser Back/Forward address history; verified both directions. Netflix opens protected playback in the regular browser/app; search links and mobile layout verified, actual Netflix playback requires the user's Netflix session.
- [x] Show Friends on profiles when both accounts follow each other; verified a real mutual-follow profile and one-way/pending rules. 119 focused tests pass; preview reports build OK.

- [x] Correct Stripe test/live configuration; 58 focused tests pass and the signed-in test payment form opens. No completed charge was tested.
- [ ] Accept real Stripe payments (blocked by pending Stripe account verification; finish any remaining Stripe onboarding requirements).

- [x] Improve Coolerup's public search metadata, canonical links and structured identity; use the public domain for full-video shares. Verified 10 SSR pages and a real copied video link. Existing short-video links remain unchanged because /v has no route. Three focused test files pass; four pre-existing share-layout tests fail. Live metadata requires publishing.
- [ ] Verify Coolerup's ownership in Google Search Console and submit its sitemap (no verified property currently covers the domain; requires owner Google access).

- [x] Make public profiles Google-readable with account-private data excluded; verified public SSR names, canonical URLs, indexing rules and 53 sitemap profile links. Live changes require publishing; Search Console currently reports no verified property covering the domain.

- [x] Attach optional creator ads before publishing uploads and YouTube videos from Videos; verify initial post playback and default ads without an attachment.

- [x] Let creators upload their own ad video in the Videos-tab editor and play it before their video; preserve Pro/VIP ad-free access.
- [x] Keep the existing Videos-tab ads when a creator has not attached their own ad.

- [x] Stop automatic app-plan subscription grants and reset every account to free; cancellation only, no refunds.
- [x] Make the built-in browser load complex sites reliably, support normal navigation/forms, and use a black bar and page edges with white text.
- [x] Add subtle TikTok-style blue and orange side accents to the create/plus button while keeping its pink center.
- [x] Implement test monthly checkout, verified-invoice membership access, cancellation, and private members-only publishing; block live charges pending creator payouts.
- [ ] Verify a completed test checkout and subscriber playback end to end (two browser payment attempts did not complete; manual test purchase needed).
- [x] Show accurate totals on Full videos and GIFs/stickers profile tabs.
- [x] Add account-saved creator subscription switch and monthly price in Settings, showing a Subscribe button only on enabled profiles; verify both states.
- [ ] Monthly paid subscriptions to creators, with creator-chosen prices and exclusive posts (built-in test payments enabled; test checkout, protected Members posts and cancellation implemented; completed payment remains unverified; live creator payouts and tax setup remain blocked).
- [x] Add account-saved public/private choices for profile sections and test visitor visibility.
- [x] Let people reply to stories and verify delivery.
- [x] Show each person's full-length videos on their profile and verify playback links.
- [x] Show each person's GIFs and stickers on their profile.
- [ ] Share live accounts and content with the iPhone experience (isolated draft cannot switch databases; awaiting approval to apply iPhone improvements to the main app).
- [ ] Submit Coolerup to Uptodown for free Android distribution (blocked by developer account access and verification of the signed Android app; not an iPhone store).
- [ ] Submit Coolerup to Apple’s App Store (blocked by Apple Developer enrollment, supported signed iOS packaging, and Apple review).
- [ ] Submit Coolerup to Google Play (requires developer account access, a verified signed Android release, required testing, and store review).
- [x] Verified accounts: user requests, admin review, public badges, and permission/flow tests.
- [x] Open the sign-in dialog automatically on app launch for signed-out users.
- [x] Smart video downloads: preserve existing social marks and verify a moving Coolerup mark and sound on clean video; share, full-video, offline short/full and message exports read and use the shared helper.
- [x] Fix preview type errors in TikTok linking and age verification, then verify app loading.
- [x] Add YouTube links to Videos with embedded playback and verify saving.
- [x] Mark a YouTube video added from the Videos tab as 18+ (is_mature) and verify it.
- [x] FaceTime-style video calls with Coolerup AI in Messages, VIP only (saved-plan loading fixed; VIP and non-VIP paths verified; headless media did not connect, so the existing real-call test remains open).
- [x] Make every advertised plan perk work for both free trials and paid subscriptions, and test each entitlement.
- [x] Watch an ad every 5 videos in the Videos tab, with the ad required before the next video plays.
- [x] YouTube-style ads in the Videos tab only: a short ad before a video with a skip button, plus a sponsored tile in the grid.
- [ ] Review the three currently flagged public comment-like and live-mute read policies (access decision required).
- [x] Offline viewing: save/remove in Share menu, Saved tab, offline banner
- [x] Profile pages (/u/$username) showing all of a user's videos, linked from avatars/usernames
- [ ] Safety bot: activate always-on text enforcement, three strikes, owner protection, reports and warning delivery.
- [ ] Continuous cloud video/image AI review (needs a supported media-scanning service; upload-time visual AI already exists).
- [ ] Edit your profile
- [ ] Real calling from the Messages inbox
- [x] Test the 3-strike auto-ban ladder end to end
- [ ] Finish Google Search Console setup (current diagnostic reports no verified property covering coolerup.lovable.app; requires owner Google access).
- [x] Switch account in Settings
- [x] Add more login methods (Google, Apple, email) in Settings
- [x] Phone number saves to account, not device
- Real (live) payments: waiting on Stripe account verification
- Coolerup AI voice calling: built, needs a real call test by the user

- [x] Labeled bot accounts that follow, comment and repost hourly (runs after publishing)
- [x] Restore everyone's liked videos (reported missing)
- [x] Make the AI show its face during FaceTime calls (VIP-only AI video call screen).
- [x] Stop showing a person's plan badge (Plus/Pro/VIP) on videos.
- [x] Repost button inside the share sheet.
- [x] Coolerup mark on downloads is cut off — show the whole logo and @username
- [x] Show the first video right when the app opens (fast first batch + remembered video links).
- [x] For You feed favors what each person watches most and searches for.
- [x] For You feed also pushes up videos that are blowing up right now.
- [x] Turn off zooming in on every device.
- [ ] Fix the profile page bugs (find what fails on /u/$username, fix and verify in the running app).

- [x] Add a device-only local mode for paused Cloud; imports, real playback, persistence, removal and no Cloud requests verified on desktop and phone.

- [x] Clarify local video posting: device imports are supported; public posts and sharing across accounts still require awake Cloud.

- [ ] Match local mode to the online desktop sidebar and full-height phone video feed; preserve device-only imports and storage.

- [x] Bottom-bar plus button shows red on the left half and orange on the right half, in both online and local mode.
- [x] Plus button shows red on the left, blue in the middle, and orange on the right.
- [x] Point search metadata, sitemap and robots at the current published address (coolerup.lovable.app).
- [x] Restyle the sign-in screen to the TikTok-style layout (black, Coolerup name, no Facebook).

- [ ] Add rightmost Snapchat-style Maps tab, private live device location, and phone/desktop checks.
- [ ] Activate opt-in location sharing with both mutual friends and selected friends (waiting for Cloud access).

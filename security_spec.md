# Security Specification — Coolerup Cloud Firestore Database

## Phase 0: Data Invariants

### Online Status (`user_presence`)
1. **Identity Ownership**: Every `user_presence` document MUST have `uid == request.auth.uid`, and `uid` is immutable after creation.
2. **Temporal Integrity**: Both `createdAt` and `lastActive` MUST equal `request.time`.
3. **Privacy Consistency**: When `showOnline == false`, `isOnline` MUST be `false`, and non-owners cannot read (`get` or `list`) the document.
4. **No PII & No Location**: Only `uid`, `handle`, `isOnline`, `lastActive`, `showOnline`, and `createdAt` are permitted.

### Watch History (`watch_history`, `watch_history_settings`)
1. **Strict Owner-Only Access**: Watch History belongs strictly to the authenticated user (`uid == request.auth.uid`). No peer may `get`, `list`, `create`, `update`, or `delete` another user's watch history or settings.
2. **Temporal Integrity**: `watchedAt` and `createdAt` (and `updatedAt` on settings) MUST equal `request.time`; `createdAt` and `uid` remain immutable on update.
3. **Bounded Payloads**: `source` is strictly allowlisted (`foryou`, `videos`, `youtube`, `tiktok`, `instagram`); strings have explicit `size()` caps matching `firebase-blueprint.json`.

### Profiles & Private Accounts (`profiles`, `private_accounts`)
1. **PII Separation**: Public profiles (`/profiles/{userId}`) NEVER store `email`, `phone`, `birthday`, `settings_json`, or `venmo_handle`. Those live strictly in `/private_accounts/{userId}` with `request.auth.uid == userId`.
2. **Owner-Only Mutations**: Only authenticated, verified/phone users matching `userId == request.auth.uid` may create, update, or delete their own `profiles` document.

### Content & Social Collections (`videos`, `full_videos`, `likes`, `comments`, `reposts`, `follows`, `follow_requests`, `notifications`, `direct_messages`, `saved_items`, `sounds`, `gifs`, `stories`, `groups`, `group_members`, `group_posts`, `blocked_users`, `reports`, `push_subscriptions`, `app_records`)
1. **Closed Default**: Top-level `match /{document=**} { allow read, write: if false; }` rejects any unlisted path.
2. **ID & Schema Enforcement**: Every single-document rule checks `isValidId(docId)` (`^[a-zA-Z0-9_\-]+$`, 1–128 chars) and enforces `keys().hasAll(...) && keys().hasOnly(...)` with explicit type checks and `.size()` caps on every string field.
3. **Privacy & Visibility Queries**: Every `allow list` inspects `resource.data`: public feeds require `is_private == false && hidden == false` or `is_public == true`; private collections (`saved_items`, `blocked_users`, `reports`, `push_subscriptions`, `private_accounts`) allow listing strictly when `resource.data.uid == request.auth.uid`; peer-shared collections (`direct_messages`, `notifications`, `follow_requests`, `follows`) allow listing only when the caller is sender/actor or recipient/target.
4. **Immutable Ownership & Timestamps**: All updates preserve `uid`, `id`, and `created_at` and use `affectedKeys().hasOnly([...])` to restrict mutable fields.

## The "Dirty Dozen" Attack Payloads

1. **Unauthenticated Write**: `request.auth == null` attempting `create` or `update` on `/user_presence/alice`, `/profiles/u1`, or `/videos/v1`. Expected: `PERMISSION_DENIED`.
2. **Identity Spoofing on Create**: User `attacker_uid` creates doc in `/videos/v2` with `uid: "victim_uid"`. Expected: `PERMISSION_DENIED`.
3. **Hostile Takeover on Update**: User `attacker_uid` updates `/videos/v1`, `/profiles/alice`, or `/watch_history/alice_item` owned by `alice_uid`. Expected: `PERMISSION_DENIED`.
4. **UID Mutation**: Owner tries to change `uid`, `id`, or `table_name` during update. Expected: `PERMISSION_DENIED`.
5. **Shadow Key / PII Injection**: Owner sends extra field `isAdmin: true`, `location: "123 Main St"`, or `email` inside `/profiles/{uid}`. Expected: `PERMISSION_DENIED`.
6. **Spoofed Past/Future Timestamp**: Owner sets `lastActive` or `watchedAt` to a forged client timestamp instead of `request.time`. Expected: `PERMISSION_DENIED`.
7. **CreatedAt Tampering**: Owner tries to modify `createdAt` or `created_at` on update. Expected: `PERMISSION_DENIED`.
8. **Privacy Paradox / Private Video Leak**: Non-owner queries `videos` where `is_private == true` or `hidden == true`. Expected: `PERMISSION_DENIED`.
9. **ID Poisoning**: Attacker targets `/videos/../../admin` or `/profiles/invalid.dot`. Expected: `PERMISSION_DENIED`.
10. **Invalid Enum / Payload Overflow**: Video write with `kid_age_group: "arbitrary"` or `caption` > 2000 chars or `payload_json` > 32KB. Expected: `PERMISSION_DENIED`.
11. **Peer Private Read (`get` / `list`)**: Authenticated peer tries to read another user's `/private_accounts/{victimUid}`, `/saved_items/{id}`, or `/direct_messages/{id}`. Expected: `PERMISSION_DENIED`.
12. **Report Status Forgery**: Reporter attempts to create `/reports/{id}` with `status: "reviewed"` or update an existing report. Expected: `PERMISSION_DENIED`.

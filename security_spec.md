# Coolerup Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants

1. **Default-Deny Baseline**: Any path outside explicit collection rules (`/admins`, `/users`, `/user_presence`, `/watch_history`, `/watch_history_settings`) is unconditionally denied.
2. **Verified Identity for Writes**: All client writes require an authenticated user (`request.auth != null`) with a verified email (`request.auth.token.email_verified == true`), and every single-document operation validates the document ID against `^[a-zA-Z0-9_-]+$` (`<= 128` chars).
3. **Zero Self-Assigned Privilege Escalation**: Users creating `/users/{userId}` MUST pass `role == "user"` and cannot modify `role` on update unless they are already a verified admin (`drewmclawhorn89@gmail.com` with `email_verified == true` or a trusted doc in `/admins/{uid}`). Client writes to `/admins/{adminId}` are unconditionally denied.
4. **PII Isolation**: `/users/{userId}` stores `email`, `displayName`, and `photoUrl`; only the owning user (`request.auth.uid == userId`) or a verified admin can read it, and only a verified admin can list `/users`.
5. **Handle & Presence Integrity**: `/user_presence/{presenceId}` requires `uid == request.auth.uid` on create, keeps `uid`, `handle`, and `createdAt` immutable on update, forces `isOnline == false` whenever `showOnline == false`, and only exposes reads (`get` and `list`) when `showOnline == true`, `uid == request.auth.uid`, or the caller is an admin.
6. **Watch History Ownership**: `/watch_history/{historyId}` and `/watch_history_settings/{userId}` are strictly private to the owner (`uid == request.auth.uid`) across `get`, `list`, `create`, `update`, and `delete`, with immutable `uid`, `videoId`, `source`, and `createdAt`.
7. **Temporal & Volumetric Bounds**: All `createdAt`, `updatedAt`, `lastActive`, and `watchedAt` fields MUST equal `request.time`; every string is bounded by exact blueprint `maxLength` constants; exact `hasAll` + `hasOnly` + `affectedKeys().hasOnly(...)` guards prevent shadow fields.

## 2. The "Dirty Dozen" Adversarial Payloads (Expected: `PERMISSION_DENIED`)

1. **Unverified Admin Email Spoof (`users` / `admins`)**:
   - Token: `{ uid: "attacker1", token: { email: "drewmclawhorn89@gmail.com", email_verified: false } }`
   - Action: `get` `/users/victim1`
   - Why blocked: `isBootstrappedAdmin()` requires `request.auth.token.email_verified == true`.
2. **Self-Assigned Admin Role on Signup (`users`)**:
   - Auth: `{ uid: "user1", email_verified: true }`
   - Payload on `create` `/users/user1`: `{ "uid": "user1", "email": "u@example.com", "displayName": "U", "photoUrl": "", "role": "admin", "createdAt": "<request.time>", "updatedAt": "<request.time>" }`
   - Why blocked: `create` requires `incoming().role == 'user'`.
3. **Privilege Escalation Shadow Field (`users`)**:
   - Auth: `{ uid: "user1", email_verified: true }`
   - Payload on `update` `/users/user1`: `{ "displayName": "U", "isVerified": true, "updatedAt": "<request.time>" }`
   - Why blocked: `isValidUserProfile` enforces `keys().hasOnly(...)` and `affectedKeys().hasOnly(['displayName', 'photoUrl', 'updatedAt'])`.
4. **Cross-User PII Read / Scraping (`users`)**:
   - Auth: `{ uid: "user2", email_verified: true }`
   - Action: `get` `/users/user1` or `list` `/users`
   - Why blocked: `get` requires `isOwner(userId) || isAdmin()`, and `list` requires `isAdmin()`.
5. **Client-Spoofed Timestamp (`users` / `watch_history`)**:
   - Auth: `{ uid: "user1", email_verified: true }`
   - Payload on `create` `/watch_history/wh_user1_1`: `{ ..., "watchedAt": "2020-01-01T00:00:00Z", "createdAt": "<request.time>", "updatedAt": "<request.time>" }`
   - Why blocked: `watchedAt == request.time`, `createdAt == request.time`, and `updatedAt == request.time` are strictly enforced.
6. **Impersonating Another User's Presence (`user_presence`)**:
   - Auth: `{ uid: "attacker1", email_verified: true }`
   - Payload on `create` `/user_presence/h_alice`: `{ "uid": "alice_uid", "handle": "alice", "isOnline": true, "showOnline": true, ... }`
   - Why blocked: `create` requires `incoming().uid == request.auth.uid`.
7. **Privacy Contradiction on Presence (`user_presence`)**:
   - Auth: `{ uid: "user1", email_verified: true }`
   - Payload on `create` `/user_presence/h_user1`: `{ "uid": "user1", "handle": "user1", "isOnline": true, "showOnline": false, ... }`
   - Why blocked: `isValidUserPresence` requires `(data.showOnline == true || data.isOnline == false)`.
8. **Hidden Presence Scraping (`user_presence`)**:
   - Auth: `{ uid: "viewer1", email_verified: true }`
   - Action: `list` `/user_presence` returning a doc where `showOnline == false` and `uid == "user1"`
   - Why blocked: `allow list` checks `resource.data.showOnline == true || resource.data.uid == request.auth.uid || isAdmin()`.
9. **Path ID Poisoning / Denial of Wallet (`watch_history`)**:
   - Auth: `{ uid: "user1", email_verified: true }`
   - Action: `create` `/watch_history/invalid$id_too_long_...` (200 chars or illegal chars)
   - Why blocked: `isValidId(historyId)` rejects IDs outside `^[a-zA-Z0-9_-]+$` or `> 128` chars.
10. **Reading Another User's Private Watch History (`watch_history`)**:
    - Auth: `{ uid: "user2", email_verified: true }`
    - Action: `list` `/watch_history` without filtering `where("uid", "==", "user2")`
    - Why blocked: `allow list` requires `resource.data.uid == request.auth.uid || isAdmin()`.
11. **Value Poisoning / Oversized Title String (`watch_history`)**:
    - Auth: `{ uid: "user1", email_verified: true }`
    - Payload on `create` `/watch_history/wh_user1_abc`: `{ "uid": "user1", "title": "<5000 char string>", ... }`
    - Why blocked: `isValidWatchHistoryEntry` enforces `data.title.size() <= 300` (matching `firebase-blueprint.json`).
12. **Client Escalation via `/admins` Collection (`admins`)**:
    - Auth: `{ uid: "user1", email_verified: true }`
    - Payload on `create` `/admins/user1`: `{ "uid": "user1", "createdAt": "<request.time>" }`
    - Why blocked: `/admins/{adminId}` enforces `allow write: if false;`.

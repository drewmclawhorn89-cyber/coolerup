# Firestore Security Specification (`security_spec.md`)

## 1. Data Invariants

1. **Default-Deny Catch-All**: Every undefined path (including `/test/connection` and root collection scans) is explicitly denied via `match /{document=**} { allow read, write: if false; }`.
2. **Master Gate & Parent Ownership**: Every subcollection (`/users/{userId}/private/{docId}`, `/users/{userId}/notes/{noteId}`, `/users/{userId}/bookmarks/{bookmarkId}`) requires the parent `/users/{userId}` document to exist (`get(/databases/$(database)/documents/users/$(userId))`) and match `request.auth.uid == userId` (or verified `isAdmin()`).
3. **PII Isolation**: User email addresses are never stored in `/users/{userId}` and are isolated inside `/users/{userId}/private/info`, readable and writable only by the authenticated verified owner or verified admin.
4. **Verified Identity & Anti-Privilege-Escalation**: All standard client writes require `request.auth.token.email_verified == true`. On `/users/{userId}` create, `role` MUST be `'member'` (self-assigned `'admin'` is forbidden). `isAdmin()` checks `/admins/{uid}` existence or verified bootstrapped admin email (`drewmclawhorn89@gmail.com` with `email_verified == true`) — never client claims.
5. **Immutable Lineage & Server Timestamps**: `uid`, `ownerId`, and `createdAt` are immutable after creation; `createdAt` on create and `updatedAt` on create/update must equal `request.time`.
6. **Terminal State Locking**: Once a `CloudNote` reaches `status == 'archived'`, non-admins cannot update it again (`existing().status != 'archived'`).
7. **Strict Validation Blueprints & Bounded Lists**: Every write enforces `isValidId()`, `isValid[Entity]()`, exact `hasAll`/`hasOnly` keys on create, `affectedKeys().hasOnly(...)` action branches on update, `.size()` bounds on every string, and `tags.size() <= 5` with index element type/length guards.
8. **Query Safety (`allow list`)**: List queries on subcollections bind `userId` and evaluate `resource.data.ownerId == request.auth.uid`; blanket collection listing without resource ownership checks is forbidden.

---

## 2. The "Dirty Dozen" Adversarial Payloads

| # | Target Path | Attack Vector | Payload / Context | Expected Result |
|---|-------------|---------------|-------------------|-----------------|
| 1 | `/users/victim_uid` | **Identity Spoofing (Owner mismatch)** | Signed in as `attacker_uid` (`email_verified: true`), `create` `/users/victim_uid` with `uid: "attacker_uid"` or `uid: "victim_uid"`. | `PERMISSION_DENIED` |
| 2 | `/users/attacker_uid` | **Privilege Escalation (Self-assigned Admin)** | Signed in as `attacker_uid` (`email_verified: true`), `create` `/users/attacker_uid` with `role: "admin"`. | `PERMISSION_DENIED` |
| 3 | `/users/attacker_uid/notes/note_1` | **Shadow / Ghost Field Injection** | Valid note fields plus ghost field `isVerified: true` on `create` or `update`. | `PERMISSION_DENIED` |
| 4 | `/users/attacker_uid` | **Email Spoofing (`email_verified: false`)** | Signed in with `email: "drewmclawhorn89@gmail.com"`, `email_verified: false`, attempting `create`/`update` on `/admins/other_uid` or `/users/attacker_uid`. | `PERMISSION_DENIED` |
| 5 | `/users/victim_uid/private/info` | **PII Blanket / Cross-User Read** | Signed in as `other_uid`, `get` `/users/victim_uid/private/info`. | `PERMISSION_DENIED` |
| 6 | `/users/attacker_uid/notes` | **Unbounded / Unscoped Query Scrape** | Signed in user runs `list` on `/users/victim_uid/notes` without `ownerId == request.auth.uid` or on wrong `userId` path. | `PERMISSION_DENIED` |
| 7 | `/users/attacker_uid/notes/bad!id$with*chars` | **Path Variable ID Poisoning** | `create` with non-alphanumeric or >128 char document ID `noteId`. | `PERMISSION_DENIED` |
| 8 | `/users/attacker_uid/notes/note_1` | **Value / Resource Poisoning (1MB / oversized string)** | `create` or `update` with `body` length > 2000 chars or `tags` length > 5. | `PERMISSION_DENIED` |
| 9 | `/users/attacker_uid/notes/note_1` | **Temporal Integrity Bypass (Spoofed Timestamp)** | `create` with client-supplied past/future `createdAt` instead of `request.time`. | `PERMISSION_DENIED` |
| 10 | `/users/attacker_uid/notes/note_archived` | **Terminal State Bypass** | Non-admin attempts `update` on a `CloudNote` whose existing `status` is `'archived'`. | `PERMISSION_DENIED` |
| 11 | `/users/attacker_uid/notes/note_1` | **Immortal Field Mutation (`ownerId` / `createdAt`)** | Owner attempts `update` changing `ownerId` or `createdAt` alongside `body`. | `PERMISSION_DENIED` |
| 12 | `/users/orphan_uid/bookmarks/bm_1` | **Orphaned Subcollection Write (Missing Parent)** | Signed in as `orphan_uid` without an existing `/users/orphan_uid` parent document, attempting `create` bookmark. | `PERMISSION_DENIED` |

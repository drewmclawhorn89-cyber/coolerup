import type { User } from "firebase/auth";
import {
  collection,
  deleteDoc,
  doc,
  documentId,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
  type Unsubscribe,
} from "firebase/firestore";
import { db, handleFirestoreError, OperationType } from "@/lib/firebase";

// Validation constants synchronized verbatim with firebase-blueprint.json
export const BLUEPRINT_LIMITS = {
  ID_PATTERN: /^[a-zA-Z0-9_-]+$/,
  ID_MAX_LENGTH: 128,
  DISPLAY_NAME_MIN: 1,
  DISPLAY_NAME_MAX: 80,
  PHOTO_URL_MAX: 500,
  PHOTO_URL_PATTERN: /^(https?:\/\/.+)?$/,
  EMAIL_MIN: 3,
  EMAIL_MAX: 254,
  EMAIL_PATTERN: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
  NOTE_TITLE_MIN: 1,
  NOTE_TITLE_MAX: 120,
  NOTE_BODY_MAX: 2000,
  NOTE_TAGS_MAX: 5,
  NOTE_TAG_MAX_LENGTH: 24,
  NOTE_STATUSES: ["draft", "ready", "archived"] as const,
  BOOKMARK_TITLE_MIN: 1,
  BOOKMARK_TITLE_MAX: 120,
  BOOKMARK_URL_MIN: 8,
  BOOKMARK_URL_MAX: 500,
  BOOKMARK_URL_PATTERN: /^https?:\/\/.+/,
  BOOKMARK_NOTE_MAX: 400,
  BOOKMARK_SOURCES: ["drive", "coolerup", "web"] as const,
  QUERY_PAGE_LIMIT: 50,
} as const;

export type NoteStatus = (typeof BLUEPRINT_LIMITS.NOTE_STATUSES)[number];
export type BookmarkSource = (typeof BLUEPRINT_LIMITS.BOOKMARK_SOURCES)[number];

export interface CloudNoteRecord {
  id: string;
  ownerId: string;
  title: string;
  body: string;
  status: NoteStatus;
  tags: string[];
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface CloudBookmarkRecord {
  id: string;
  ownerId: string;
  title: string;
  url: string;
  note: string;
  source: BookmarkSource;
  pinned: boolean;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export function createSafeDocId(prefix: string): string {
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 16) || "item";
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().replace(/-/g, "").slice(0, 16)
      : Math.random().toString(36).slice(2, 12);
  return `${cleanPrefix}_${Date.now().toString(36)}_${rand}`;
}

export function sanitizeNoteTags(raw: string[] | string): string[] {
  const items = Array.isArray(raw) ? raw : raw.split(",");
  const cleaned: string[] = [];
  for (const entry of items) {
    const tag = entry.trim().slice(0, BLUEPRINT_LIMITS.NOTE_TAG_MAX_LENGTH);
    if (tag && !cleaned.includes(tag)) {
      cleaned.push(tag);
    }
    if (cleaned.length >= BLUEPRINT_LIMITS.NOTE_TAGS_MAX) break;
  }
  return cleaned;
}

export function validateNoteInput(input: {
  title: string;
  body: string;
  status: NoteStatus;
  tags: string[];
}): { title: string; body: string; status: NoteStatus; tags: string[] } {
  const title = input.title.trim();
  if (
    title.length < BLUEPRINT_LIMITS.NOTE_TITLE_MIN ||
    title.length > BLUEPRINT_LIMITS.NOTE_TITLE_MAX
  ) {
    throw new Error(
      `Title must be between ${BLUEPRINT_LIMITS.NOTE_TITLE_MIN} and ${BLUEPRINT_LIMITS.NOTE_TITLE_MAX} characters.`,
    );
  }
  const body = input.body.slice(0, BLUEPRINT_LIMITS.NOTE_BODY_MAX);
  if (!BLUEPRINT_LIMITS.NOTE_STATUSES.includes(input.status)) {
    throw new Error("Invalid note status.");
  }
  const tags = sanitizeNoteTags(input.tags);
  return { title, body, status: input.status, tags };
}

export function validateBookmarkInput(input: {
  title: string;
  url: string;
  note: string;
  source: BookmarkSource;
  pinned: boolean;
}): { title: string; url: string; note: string; source: BookmarkSource; pinned: boolean } {
  const title = input.title.trim();
  if (
    title.length < BLUEPRINT_LIMITS.BOOKMARK_TITLE_MIN ||
    title.length > BLUEPRINT_LIMITS.BOOKMARK_TITLE_MAX
  ) {
    throw new Error(
      `Bookmark title must be between ${BLUEPRINT_LIMITS.BOOKMARK_TITLE_MIN} and ${BLUEPRINT_LIMITS.BOOKMARK_TITLE_MAX} characters.`,
    );
  }
  const url = input.url.trim();
  if (
    url.length < BLUEPRINT_LIMITS.BOOKMARK_URL_MIN ||
    url.length > BLUEPRINT_LIMITS.BOOKMARK_URL_MAX ||
    !BLUEPRINT_LIMITS.BOOKMARK_URL_PATTERN.test(url)
  ) {
    throw new Error("Enter a valid http:// or https:// URL (max 500 characters).");
  }
  const note = input.note.trim().slice(0, BLUEPRINT_LIMITS.BOOKMARK_NOTE_MAX);
  if (!BLUEPRINT_LIMITS.BOOKMARK_SOURCES.includes(input.source)) {
    throw new Error("Invalid bookmark source.");
  }
  return { title, url, note, source: input.source, pinned: Boolean(input.pinned) };
}

export async function ensureUserWorkspaceDocs(user: User): Promise<void> {
  if (!BLUEPRINT_LIMITS.ID_PATTERN.test(user.uid)) {
    throw new Error("Invalid user identifier.");
  }
  const userPath = `users/${user.uid}`;
  const userRef = doc(db, "users", user.uid);
  const rawName = (user.displayName || user.email?.split("@")[0] || "Coolerup Creator").trim();
  const displayName = rawName.slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX) || "Coolerup Creator";
  const rawPhoto = (user.photoURL ?? "").trim();
  const photoURL =
    rawPhoto.length <= BLUEPRINT_LIMITS.PHOTO_URL_MAX &&
    BLUEPRINT_LIMITS.PHOTO_URL_PATTERN.test(rawPhoto)
      ? rawPhoto
      : "";

  try {
    const existingProfile = await getDoc(userRef);
    if (!existingProfile.exists()) {
      await setDoc(userRef, {
        uid: user.uid,
        displayName,
        photoURL,
        role: "member",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }

  const email = (user.email ?? "").trim();
  if (
    email.length >= BLUEPRINT_LIMITS.EMAIL_MIN &&
    email.length <= BLUEPRINT_LIMITS.EMAIL_MAX &&
    BLUEPRINT_LIMITS.EMAIL_PATTERN.test(email)
  ) {
    const privatePath = `users/${user.uid}/private/info`;
    const privateRef = doc(db, "users", user.uid, "private", "info");
    try {
      const existingPrivate = await getDoc(privateRef);
      if (!existingPrivate.exists()) {
        await setDoc(privateRef, {
          uid: user.uid,
          email,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, privatePath);
    }
  }
}

export function subscribeToCloudNotes(
  uid: string,
  onNotes: (notes: CloudNoteRecord[]) => void,
  onError: (err: Error) => void,
): Unsubscribe {
  const path = `users/${uid}/notes`;
  const notesQuery = query(
    collection(db, "users", uid, "notes"),
    where("ownerId", "==", uid),
    orderBy("updatedAt", "desc"),
    orderBy(documentId()),
    limit(BLUEPRINT_LIMITS.QUERY_PAGE_LIMIT),
  );
  return onSnapshot(
    notesQuery,
    (snapshot) => {
      const list: CloudNoteRecord[] = snapshot.docs.map((docSnap) => {
        const data = docSnap.data();
        return {
          id: docSnap.id,
          ownerId: String(data["ownerId"] ?? uid),
          title: String(data["title"] ?? ""),
          body: String(data["body"] ?? ""),
          status: (data["status"] as NoteStatus) ?? "draft",
          tags: Array.isArray(data["tags"]) ? data["tags"].map((t) => String(t)) : [],
          createdAt: (data["createdAt"] as Timestamp | undefined) ?? null,
          updatedAt: (data["updatedAt"] as Timestamp | undefined) ?? null,
        };
      });
      onNotes(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export function subscribeToCloudBookmarks(
  uid: string,
  onBookmarks: (bookmarks: CloudBookmarkRecord[]) => void,
  onError: (err: Error) => void,
): Unsubscribe {
  const path = `users/${uid}/bookmarks`;
  const bookmarksQuery = query(
    collection(db, "users", uid, "bookmarks"),
    where("ownerId", "==", uid),
    orderBy("updatedAt", "desc"),
    orderBy(documentId()),
    limit(BLUEPRINT_LIMITS.QUERY_PAGE_LIMIT),
  );
  return onSnapshot(
    bookmarksQuery,
    (snapshot) => {
      const list: CloudBookmarkRecord[] = snapshot.docs.map((docSnap) => {
        const data = docSnap.data();
        return {
          id: docSnap.id,
          ownerId: String(data["ownerId"] ?? uid),
          title: String(data["title"] ?? ""),
          url: String(data["url"] ?? ""),
          note: String(data["note"] ?? ""),
          source: (data["source"] as BookmarkSource) ?? "web",
          pinned: Boolean(data["pinned"]),
          createdAt: (data["createdAt"] as Timestamp | undefined) ?? null,
          updatedAt: (data["updatedAt"] as Timestamp | undefined) ?? null,
        };
      });
      onBookmarks(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export async function createCloudNote(
  uid: string,
  input: { title: string; body: string; status: NoteStatus; tags: string[] },
): Promise<string> {
  const clean = validateNoteInput(input);
  const noteId = createSafeDocId("note");
  const path = `users/${uid}/notes/${noteId}`;
  try {
    await setDoc(doc(db, "users", uid, "notes", noteId), {
      ownerId: uid,
      title: clean.title,
      body: clean.body,
      status: clean.status,
      tags: clean.tags,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return noteId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCloudNote(
  uid: string,
  noteId: string,
  input: { title: string; body: string; status: NoteStatus; tags: string[] },
): Promise<void> {
  const clean = validateNoteInput(input);
  const path = `users/${uid}/notes/${noteId}`;
  try {
    await updateDoc(doc(db, "users", uid, "notes", noteId), {
      title: clean.title,
      body: clean.body,
      status: clean.status,
      tags: clean.tags,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function archiveCloudNote(uid: string, noteId: string): Promise<void> {
  const path = `users/${uid}/notes/${noteId}`;
  try {
    await updateDoc(doc(db, "users", uid, "notes", noteId), {
      status: "archived",
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCloudNote(uid: string, noteId: string): Promise<void> {
  const path = `users/${uid}/notes/${noteId}`;
  try {
    await deleteDoc(doc(db, "users", uid, "notes", noteId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createCloudBookmark(
  uid: string,
  input: { title: string; url: string; note: string; source: BookmarkSource; pinned: boolean },
): Promise<string> {
  const clean = validateBookmarkInput(input);
  const bookmarkId = createSafeDocId("bm");
  const path = `users/${uid}/bookmarks/${bookmarkId}`;
  try {
    await setDoc(doc(db, "users", uid, "bookmarks", bookmarkId), {
      ownerId: uid,
      title: clean.title,
      url: clean.url,
      note: clean.note,
      source: clean.source,
      pinned: clean.pinned,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return bookmarkId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function toggleCloudBookmarkPinned(
  uid: string,
  bookmarkId: string,
  pinned: boolean,
): Promise<void> {
  const path = `users/${uid}/bookmarks/${bookmarkId}`;
  try {
    await updateDoc(doc(db, "users", uid, "bookmarks", bookmarkId), {
      pinned,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCloudBookmark(uid: string, bookmarkId: string): Promise<void> {
  const path = `users/${uid}/bookmarks/${bookmarkId}`;
  try {
    await deleteDoc(doc(db, "users", uid, "bookmarks", bookmarkId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

import type { User } from "firebase/auth";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import {
  auth,
  clampFirebaseString,
  db,
  FIREBASE_SCHEMA_LIMITS,
  handleFirestoreError,
  isValidFirebaseId,
  OperationType,
} from "@/lib/firebase";

export type FirestoreUserProfile = {
  uid: string;
  email: string;
  displayName: string;
  photoUrl: string;
  role: "user" | "admin";
  createdAt?: unknown;
  updatedAt?: unknown;
};

export type FirestorePresenceInput = {
  handle: string;
  isOnline: boolean;
  showOnline: boolean;
};

export type FirestorePresenceDoc = {
  uid: string;
  handle: string;
  isOnline: boolean;
  showOnline: boolean;
  lastActive: number | null;
};

export type FirestoreWatchHistoryInput = {
  docId: string;
  videoId: string;
  source: "foryou" | "videos" | "youtube" | "tiktok" | "instagram";
  title: string;
  creator: string;
  thumbnailUrl: string;
  videoUrl: string;
  sourceUrl: string;
  watchRouteId: string;
  youtubeId: string;
};

export type FirestoreWatchHistoryRecord = FirestoreWatchHistoryInput & {
  uid: string;
  watchedAt: number;
  createdAt: number;
};

function timestampToMs(value: unknown): number | null {
  if (value instanceof Timestamp) return value.toMillis();
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (
    value &&
    typeof value === "object" &&
    "toMillis" in value &&
    typeof (value as { toMillis?: unknown }).toMillis === "function"
  ) {
    return (value as { toMillis: () => number }).toMillis();
  }
  return null;
}

function getVerifiedCurrentUser(): User | null {
  const current = auth.currentUser;
  if (!current || !current.emailVerified || !isValidFirebaseId(current.uid)) return null;
  return current;
}

/**
 * Create or refresh the signed-in user's isolated PII document in `/users/{uid}`
 * matching UserProfile schema in firebase-blueprint.json.
 */
export async function syncFirebaseUserProfile(user: User): Promise<void> {
  if (!user.emailVerified || !isValidFirebaseId(user.uid)) return;
  const path = `users/${user.uid}`;
  const ref = doc(db, "users", user.uid);

  let existingSnap;
  try {
    existingSnap = await getDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  const displayName = clampFirebaseString(
    user.displayName ?? user.email?.split("@")[0] ?? "User",
    FIREBASE_SCHEMA_LIMITS.displayNameMaxLength,
  );
  const photoUrl = clampFirebaseString(
    user.photoURL ?? "",
    FIREBASE_SCHEMA_LIMITS.photoUrlMaxLength,
  );

  if (!existingSnap.exists()) {
    const email = clampFirebaseString(user.email ?? "", FIREBASE_SCHEMA_LIMITS.emailMaxLength);
    try {
      await setDoc(ref, {
        uid: user.uid,
        email,
        displayName,
        photoUrl,
        role: "user",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
    return;
  }

  try {
    await updateDoc(ref, {
      displayName,
      photoUrl,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function fetchFirebaseUserProfile(uid: string): Promise<FirestoreUserProfile | null> {
  if (!isValidFirebaseId(uid)) return null;
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, "users", uid));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      uid: String(data["uid"] ?? uid),
      email: String(data["email"] ?? ""),
      displayName: String(data["displayName"] ?? ""),
      photoUrl: String(data["photoUrl"] ?? ""),
      role: data["role"] === "admin" ? "admin" : "user",
      createdAt: data["createdAt"],
      updatedAt: data["updatedAt"],
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function upsertFirestorePresence(
  presenceId: string,
  input: FirestorePresenceInput,
): Promise<void> {
  const user = getVerifiedCurrentUser();
  if (!user || !isValidFirebaseId(presenceId)) return;

  const handle = clampFirebaseString(
    input.handle.toLowerCase(),
    FIREBASE_SCHEMA_LIMITS.handleMaxLength,
  );
  if (
    handle.length < FIREBASE_SCHEMA_LIMITS.handleMinLength ||
    !FIREBASE_SCHEMA_LIMITS.handlePattern.test(handle)
  ) {
    return;
  }

  const path = `user_presence/${presenceId}`;
  const ref = doc(db, "user_presence", presenceId);
  const showOnline = Boolean(input.showOnline);
  const isOnline = showOnline ? Boolean(input.isOnline) : false;

  let existingSnap;
  try {
    existingSnap = await getDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  if (!existingSnap.exists()) {
    try {
      await setDoc(ref, {
        uid: user.uid,
        handle,
        isOnline,
        showOnline,
        lastActive: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
    return;
  }

  try {
    await updateDoc(ref, {
      isOnline,
      showOnline,
      lastActive: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function fetchFirestorePresenceHandles(
  handles: string[],
  presenceIdForHandle: (handle: string) => string,
): Promise<FirestorePresenceDoc[]> {
  const user = auth.currentUser;
  if (!user || handles.length === 0) return [];

  const cleanedHandles = handles
    .map((h) => clampFirebaseString(h.toLowerCase(), FIREBASE_SCHEMA_LIMITS.handleMaxLength))
    .filter((h) => h.length > 0 && FIREBASE_SCHEMA_LIMITS.handlePattern.test(h))
    .slice(0, 30);

  if (cleanedHandles.length === 0) return [];

  const results: FirestorePresenceDoc[] = [];
  for (const handle of cleanedHandles) {
    const id = presenceIdForHandle(handle);
    if (!isValidFirebaseId(id)) continue;
    const path = `user_presence/${id}`;
    try {
      const snap = await getDoc(doc(db, "user_presence", id));
      if (!snap.exists()) continue;
      const data = snap.data();
      results.push({
        uid: String(data["uid"] ?? ""),
        handle: String(data["handle"] ?? handle),
        isOnline: Boolean(data["isOnline"]),
        showOnline: data["showOnline"] !== false,
        lastActive: timestampToMs(data["lastActive"]),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }
  }
  return results;
}

export async function upsertFirestoreWatchHistory(
  input: FirestoreWatchHistoryInput,
): Promise<void> {
  const user = getVerifiedCurrentUser();
  if (!user || !isValidFirebaseId(input.docId)) return;

  const videoId = clampFirebaseString(input.videoId, FIREBASE_SCHEMA_LIMITS.videoIdMaxLength);
  if (videoId.length < FIREBASE_SCHEMA_LIMITS.videoIdMinLength) return;

  const path = `watch_history/${input.docId}`;
  const ref = doc(db, "watch_history", input.docId);

  let existingSnap;
  try {
    existingSnap = await getDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  const sanitized = {
    title: clampFirebaseString(input.title, FIREBASE_SCHEMA_LIMITS.titleMaxLength),
    creator: clampFirebaseString(input.creator, FIREBASE_SCHEMA_LIMITS.creatorMaxLength),
    thumbnailUrl: clampFirebaseString(input.thumbnailUrl, FIREBASE_SCHEMA_LIMITS.urlMaxLength),
    videoUrl: clampFirebaseString(input.videoUrl, FIREBASE_SCHEMA_LIMITS.urlMaxLength),
    sourceUrl: clampFirebaseString(input.sourceUrl, FIREBASE_SCHEMA_LIMITS.urlMaxLength),
    watchRouteId: clampFirebaseString(
      input.watchRouteId,
      FIREBASE_SCHEMA_LIMITS.watchRouteIdMaxLength,
    ),
    youtubeId: clampFirebaseString(input.youtubeId, FIREBASE_SCHEMA_LIMITS.youtubeIdMaxLength),
  };

  if (!existingSnap.exists()) {
    try {
      await setDoc(ref, {
        uid: user.uid,
        videoId,
        source: input.source,
        ...sanitized,
        watchedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
    return;
  }

  try {
    await updateDoc(ref, {
      ...sanitized,
      watchedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function listFirestoreWatchHistory(
  maxItems = 100,
): Promise<FirestoreWatchHistoryRecord[]> {
  const user = auth.currentUser;
  if (!user || !isValidFirebaseId(user.uid)) return [];

  const path = "watch_history";
  try {
    const q = query(
      collection(db, path),
      where("uid", "==", user.uid),
      orderBy("watchedAt", "desc"),
      limit(Math.max(1, Math.min(maxItems, 200))),
    );
    const snap = await getDocs(q);
    return snap.docs.map((docSnap) => {
      const data = docSnap.data();
      const watchedAt = timestampToMs(data["watchedAt"]) ?? 0;
      const createdAt = timestampToMs(data["createdAt"]) ?? watchedAt;
      return {
        docId: docSnap.id,
        uid: String(data["uid"] ?? user.uid),
        videoId: String(data["videoId"] ?? ""),
        source: data["source"] as FirestoreWatchHistoryInput["source"],
        title: String(data["title"] ?? ""),
        creator: String(data["creator"] ?? ""),
        thumbnailUrl: String(data["thumbnailUrl"] ?? ""),
        videoUrl: String(data["videoUrl"] ?? ""),
        sourceUrl: String(data["sourceUrl"] ?? ""),
        watchRouteId: String(data["watchRouteId"] ?? ""),
        youtubeId: String(data["youtubeId"] ?? ""),
        watchedAt,
        createdAt,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function deleteFirestoreWatchHistoryItem(historyId: string): Promise<void> {
  const user = getVerifiedCurrentUser();
  if (!user || !isValidFirebaseId(historyId)) return;

  const path = `watch_history/${historyId}`;
  try {
    await deleteDoc(doc(db, "watch_history", historyId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function clearFirestoreWatchHistory(): Promise<void> {
  const user = getVerifiedCurrentUser();
  if (!user) return;

  const path = "watch_history";
  let snap;
  try {
    snap = await getDocs(query(collection(db, path), where("uid", "==", user.uid), limit(200)));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }

  if (snap.empty) return;
  try {
    const batch = writeBatch(db);
    for (const docSnap of snap.docs) {
      batch.delete(docSnap.ref);
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchFirestoreWatchHistorySetting(): Promise<boolean | null> {
  const user = auth.currentUser;
  if (!user || !isValidFirebaseId(user.uid)) return null;

  const path = `watch_history_settings/${user.uid}`;
  try {
    const snap = await getDoc(doc(db, "watch_history_settings", user.uid));
    if (!snap.exists()) return null;
    const raw = snap.data()["saveWatchHistory"];
    return typeof raw === "boolean" ? raw : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveFirestoreWatchHistorySetting(enabled: boolean): Promise<void> {
  const user = getVerifiedCurrentUser();
  if (!user) return;

  const path = `watch_history_settings/${user.uid}`;
  const ref = doc(db, "watch_history_settings", user.uid);

  let existingSnap;
  try {
    existingSnap = await getDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  if (!existingSnap.exists()) {
    try {
      await setDoc(ref, {
        uid: user.uid,
        saveWatchHistory: Boolean(enabled),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
    return;
  }

  try {
    await updateDoc(ref, {
      saveWatchHistory: Boolean(enabled),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/** Independent device library: never reads account downloads or sends files to Cloud. */
export type LocalMediaKind = "video" | "photo";

export type LocalVideo = {
  id: string;
  name: string;
  blob: Blob;
  addedAt: number;
  kind?: LocalMediaKind;
  creator?: string;
  soundId?: string;
  isPrivate?: boolean;
};

export type LocalAudioTrack = {
  id: string;
  name: string;
  blob: Blob;
  addedAt: number;
};

export type LocalComment = {
  id: string;
  author: string;
  text: string;
  createdAt: number;
  liked?: boolean;
};

export type LocalVideoMeta = {
  liked?: boolean;
  likesCount?: number;
  saved?: boolean;
  reposted?: boolean;
  repostCount?: number;
  notInterested?: boolean;
  isPrivate?: boolean;
  caption?: string;
  note?: string;
  creator?: string;
  soundId?: string;
  comments?: LocalComment[];
};

export type LocalVideoMetaMap = Record<string, LocalVideoMeta>;

export type LocalNotification = {
  id: string;
  type: "like" | "comment" | "repost" | "follow" | "upload" | "story";
  actor: string;
  text: string;
  videoId?: string;
  createdAt: number;
  read: boolean;
};

export type LocalStory = {
  id: string;
  author: string;
  caption: string;
  mediaKind: LocalMediaKind;
  dataUrl: string;
  createdAt: number;
  expiresAt: number;
};

export type LocalProfile = {
  handle: string;
  displayName: string;
  bio: string;
  avatarUrl?: string;
};

export type LocalNoteMessage = {
  id: string;
  toHandle: string;
  text: string;
  createdAt: number;
};

export type LocalCollection = {
  id: string;
  name: string;
  description: string;
  videoIds: string[];
  createdAt: number;
};

const LOCAL_META_STORAGE_KEY = "coolerup:local-meta:v1";
const LOCAL_HANDLE_STORAGE_KEY = "coolerup:local-handle:v1";
const LOCAL_PROFILE_STORAGE_KEY = "coolerup:local-profile:v1";
const LOCAL_FOLLOWS_STORAGE_KEY = "coolerup:local-follows:v1";
const LOCAL_INBOX_STORAGE_KEY = "coolerup:local-inbox:v1";
const LOCAL_STORIES_STORAGE_KEY = "coolerup:local-stories:v1";
const LOCAL_MESSAGES_STORAGE_KEY = "coolerup:local-messages:v1";
const LOCAL_COLLECTIONS_STORAGE_KEY = "coolerup:local-collections:v1";
const LAST_LOCAL_FIRST_KEY = "coolerup:local-last-first:v1";
const DEFAULT_LOCAL_HANDLE = "device";

/** Everyone gets 1 GB (1,073,741,824 bytes) for local mode uploads on device. */
export const LOCAL_UPLOAD_QUOTA_BYTES = 1024 * 1024 * 1024;
export const LOCAL_UPLOAD_QUOTA_LABEL = "1 GB";

export type LocalStorageUsage = {
  usedBytes: number;
  limitBytes: number;
  remainingBytes: number;
  percentUsed: number;
};

export function validateLocalVideo(file: Pick<File, "name" | "type" | "size">): void {
  if (!file.size) throw new Error("This file is empty. Choose another video.");
  if (
    !file.type.startsWith("video/") &&
    !(file.type === "" && /\.(mp4|mov|webm|m4v|ogv)$/i.test(file.name))
  ) {
    throw new Error("Choose a video file, such as MP4, MOV or WebM.");
  }
}

export function detectLocalMediaKind(file: Pick<File, "name" | "type" | "size">): LocalMediaKind {
  if (!file.size) throw new Error("This file is empty. Choose another file.");
  if (
    file.type.startsWith("image/") ||
    (file.type === "" && /\.(jpg|jpeg|png|webp|gif|avif|heic)$/i.test(file.name))
  ) {
    return "photo";
  }
  if (
    file.type.startsWith("video/") ||
    (file.type === "" && /\.(mp4|mov|webm|m4v|ogv)$/i.test(file.name))
  ) {
    return "video";
  }
  throw new Error("Choose a video or photo file (MP4, MOV, WebM, JPG, PNG).");
}

export function validateLocalAudio(file: Pick<File, "name" | "type" | "size">): void {
  if (!file.size) throw new Error("This audio file is empty.");
  if (
    !file.type.startsWith("audio/") &&
    !(file.type === "" && /\.(mp3|wav|m4a|ogg|aac|flac)$/i.test(file.name))
  ) {
    throw new Error("Choose an audio file, such as MP3, WAV or M4A.");
  }
}

export function cleanLocalVideoTitle(name: string): string {
  const withoutExt = name.replace(
    /\.(mp4|mov|webm|m4v|ogv|mkv|avi|jpg|jpeg|png|webp|mp3|wav|m4a|ogg)$/i,
    "",
  );
  const normalized = withoutExt.replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
  return normalized || name.trim() || "Untitled clip";
}

export function formatLocalBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  if (mb >= 0.1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function computeLocalStorageUsage(
  usedBytes: number,
  limitBytes = LOCAL_UPLOAD_QUOTA_BYTES,
): LocalStorageUsage {
  const safeUsed = Number.isFinite(usedBytes) && usedBytes > 0 ? usedBytes : 0;
  const safeLimit =
    Number.isFinite(limitBytes) && limitBytes > 0 ? limitBytes : LOCAL_UPLOAD_QUOTA_BYTES;
  const remainingBytes = Math.max(0, safeLimit - safeUsed);
  const percentUsed = Math.min(100, Math.round((safeUsed / safeLimit) * 100));
  return {
    usedBytes: safeUsed,
    limitBytes: safeLimit,
    remainingBytes,
    percentUsed,
  };
}

export function assertWithinLocalQuota(
  incomingBytes: number,
  usedBytes: number,
  limitBytes = LOCAL_UPLOAD_QUOTA_BYTES,
): void {
  if (!Number.isFinite(incomingBytes) || incomingBytes < 0) {
    throw new Error("Invalid file size.");
  }
  if (incomingBytes > limitBytes) {
    throw new Error(
      `This file (${formatLocalBytes(incomingBytes)}) exceeds the ${LOCAL_UPLOAD_QUOTA_LABEL} local mode upload limit.`,
    );
  }
  const { remainingBytes } = computeLocalStorageUsage(usedBytes, limitBytes);
  if (incomingBytes > remainingBytes) {
    throw new Error(
      `Local storage limit reached (${LOCAL_UPLOAD_QUOTA_LABEL} max, ${formatLocalBytes(remainingBytes)} free). Remove older clips or tracks to upload more.`,
    );
  }
}

export function formatLocalAddedTime(timestamp: number, now = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour}h`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 7) return `${diffDay}d`;
  try {
    return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(
      new Date(timestamp),
    );
  } catch {
    return `${diffDay}d`;
  }
}

export function normalizeLocalHandle(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^@+/, "")
    .replace(/[^a-zA-Z0-9._-]/g, "")
    .slice(0, 24);
  return cleaned || DEFAULT_LOCAL_HANDLE;
}

export function readLocalHandle(): string {
  if (typeof window === "undefined") return DEFAULT_LOCAL_HANDLE;
  try {
    const raw = window.localStorage.getItem(LOCAL_HANDLE_STORAGE_KEY);
    return raw ? normalizeLocalHandle(raw) : DEFAULT_LOCAL_HANDLE;
  } catch {
    return DEFAULT_LOCAL_HANDLE;
  }
}

export function writeLocalHandle(handle: string): string {
  const normalized = normalizeLocalHandle(handle);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(LOCAL_HANDLE_STORAGE_KEY, normalized);
    } catch {
      /* ignore */
    }
  }
  return normalized;
}

function readJson<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore */
  }
}

export function readLocalProfile(): LocalProfile {
  const fallbackHandle = readLocalHandle();
  const parsed = readJson<Partial<LocalProfile> | null>(LOCAL_PROFILE_STORAGE_KEY, null);
  const handle = normalizeLocalHandle(parsed?.handle ?? fallbackHandle);
  const profile: LocalProfile = {
    handle,
    displayName: parsed?.displayName?.trim() || "Device Creator",
    bio: parsed?.bio?.trim() ?? "Device-only Coolerup library.",
  };
  if (typeof parsed?.avatarUrl === "string" && parsed.avatarUrl) {
    profile.avatarUrl = parsed.avatarUrl;
  }
  return profile;
}

export function writeLocalProfile(next: Partial<LocalProfile>): LocalProfile {
  const current = readLocalProfile();
  const handle = next.handle !== undefined ? writeLocalHandle(next.handle) : current.handle;
  const merged: LocalProfile = {
    handle,
    displayName:
      next.displayName !== undefined
        ? next.displayName.trim() || "Device Creator"
        : current.displayName,
    bio: next.bio !== undefined ? next.bio.trim() : current.bio,
  };
  const avatar = next.avatarUrl !== undefined ? next.avatarUrl : current.avatarUrl;
  if (avatar) merged.avatarUrl = avatar;
  writeJson(LOCAL_PROFILE_STORAGE_KEY, merged);
  return merged;
}

export function readLocalFollows(): string[] {
  const rows = readJson<unknown>(LOCAL_FOLLOWS_STORAGE_KEY, []);
  if (!Array.isArray(rows)) return [];
  return Array.from(
    new Set(rows.filter((x): x is string => typeof x === "string" && x.trim().length > 0)),
  );
}

export function toggleLocalFollow(targetHandle: string): { follows: string[]; following: boolean } {
  const normalized = normalizeLocalHandle(targetHandle);
  const current = readLocalFollows();
  const exists = current.includes(normalized);
  const follows = exists ? current.filter((h) => h !== normalized) : [...current, normalized];
  writeJson(LOCAL_FOLLOWS_STORAGE_KEY, follows);
  return { follows, following: !exists };
}

export function readLocalNotifications(): LocalNotification[] {
  const rows = readJson<unknown>(LOCAL_INBOX_STORAGE_KEY, []);
  if (!Array.isArray(rows)) return [];
  return rows.filter(
    (x): x is LocalNotification =>
      Boolean(x) &&
      typeof x === "object" &&
      typeof (x as LocalNotification).id === "string" &&
      typeof (x as LocalNotification).text === "string",
  );
}

export function pushLocalNotification(
  entry: Omit<LocalNotification, "id" | "createdAt" | "read">,
): LocalNotification[] {
  const current = readLocalNotifications();
  const next: LocalNotification[] = [
    {
      ...entry,
      id:
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random()}`,
      createdAt: Date.now(),
      read: false,
    },
    ...current,
  ].slice(0, 80);
  writeJson(LOCAL_INBOX_STORAGE_KEY, next);
  return next;
}

export function markAllLocalNotificationsRead(): LocalNotification[] {
  const next = readLocalNotifications().map((n) => ({ ...n, read: true }));
  writeJson(LOCAL_INBOX_STORAGE_KEY, next);
  return next;
}

export function readLocalStories(now = Date.now()): LocalStory[] {
  const rows = readJson<unknown>(LOCAL_STORIES_STORAGE_KEY, []);
  if (!Array.isArray(rows)) return [];
  const active = rows.filter(
    (x): x is LocalStory =>
      Boolean(x) &&
      typeof x === "object" &&
      typeof (x as LocalStory).id === "string" &&
      typeof (x as LocalStory).dataUrl === "string" &&
      typeof (x as LocalStory).expiresAt === "number" &&
      (x as LocalStory).expiresAt > now,
  );
  if (active.length !== rows.length) writeJson(LOCAL_STORIES_STORAGE_KEY, active);
  return active.sort((a, b) => b.createdAt - a.createdAt);
}

export function addLocalStory(
  story: Omit<LocalStory, "id" | "createdAt" | "expiresAt">,
): LocalStory[] {
  const now = Date.now();
  const current = readLocalStories(now);
  const created: LocalStory = {
    ...story,
    id:
      typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : `${now}-${Math.random()}`,
    createdAt: now,
    expiresAt: now + 24 * 60 * 60 * 1000,
  };
  const next = [created, ...current].slice(0, 20);
  writeJson(LOCAL_STORIES_STORAGE_KEY, next);
  return next;
}

export function removeLocalStory(id: string): LocalStory[] {
  const next = readLocalStories().filter((s) => s.id !== id);
  writeJson(LOCAL_STORIES_STORAGE_KEY, next);
  return next;
}

export function readLocalMessages(): LocalNoteMessage[] {
  const rows = readJson<unknown>(LOCAL_MESSAGES_STORAGE_KEY, []);
  if (!Array.isArray(rows)) return [];
  return rows.filter(
    (x): x is LocalNoteMessage =>
      Boolean(x) &&
      typeof x === "object" &&
      typeof (x as LocalNoteMessage).id === "string" &&
      typeof (x as LocalNoteMessage).text === "string",
  );
}

export function addLocalMessage(toHandle: string, text: string): LocalNoteMessage[] {
  const trimmed = text.trim();
  if (!trimmed) return readLocalMessages();
  const next: LocalNoteMessage[] = [
    ...readLocalMessages(),
    {
      id:
        typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}`,
      toHandle: normalizeLocalHandle(toHandle),
      text: trimmed,
      createdAt: Date.now(),
    },
  ].slice(-120);
  writeJson(LOCAL_MESSAGES_STORAGE_KEY, next);
  return next;
}

export function readLocalCollections(): LocalCollection[] {
  const rows = readJson<unknown>(LOCAL_COLLECTIONS_STORAGE_KEY, []);
  if (!Array.isArray(rows)) return [];
  return rows.filter(
    (x): x is LocalCollection =>
      Boolean(x) &&
      typeof x === "object" &&
      typeof (x as LocalCollection).id === "string" &&
      typeof (x as LocalCollection).name === "string",
  );
}

export function saveLocalCollection(
  name: string,
  description: string,
  videoIds: string[],
): LocalCollection[] {
  const current = readLocalCollections();
  const created: LocalCollection = {
    id: typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}`,
    name: name.trim() || "Saved Mix",
    description: description.trim(),
    videoIds: Array.from(new Set(videoIds)),
    createdAt: Date.now(),
  };
  const next = [created, ...current];
  writeJson(LOCAL_COLLECTIONS_STORAGE_KEY, next);
  return next;
}

export function readAllLocalMeta(): LocalVideoMetaMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(LOCAL_META_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: LocalVideoMetaMap = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      const entry = value as Record<string, unknown>;
      const meta: LocalVideoMeta = {};
      if (typeof entry["liked"] === "boolean") meta.liked = entry["liked"];
      if (typeof entry["likesCount"] === "number") meta.likesCount = entry["likesCount"];
      if (typeof entry["saved"] === "boolean") meta.saved = entry["saved"];
      if (typeof entry["reposted"] === "boolean") meta.reposted = entry["reposted"];
      if (typeof entry["repostCount"] === "number") meta.repostCount = entry["repostCount"];
      if (typeof entry["notInterested"] === "boolean") meta.notInterested = entry["notInterested"];
      if (typeof entry["isPrivate"] === "boolean") meta.isPrivate = entry["isPrivate"];
      if (typeof entry["caption"] === "string") meta.caption = entry["caption"];
      if (typeof entry["note"] === "string") meta.note = entry["note"];
      if (typeof entry["creator"] === "string") meta.creator = entry["creator"];
      if (typeof entry["soundId"] === "string") meta.soundId = entry["soundId"];
      if (Array.isArray(entry["comments"])) {
        meta.comments = entry["comments"].filter(
          (c): c is LocalComment =>
            Boolean(c) &&
            typeof c === "object" &&
            typeof (c as LocalComment).id === "string" &&
            typeof (c as LocalComment).text === "string",
        );
      }
      out[key] = meta;
    }
    return out;
  } catch {
    return {};
  }
}

function writeAllLocalMeta(map: LocalVideoMetaMap): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LOCAL_META_STORAGE_KEY, JSON.stringify(map));
  } catch {
    /* ignore */
  }
}

export function updateLocalVideoMeta(
  id: string,
  patch: Partial<LocalVideoMeta>,
): LocalVideoMetaMap {
  const current = readAllLocalMeta();
  const prev = current[id] ?? {};
  const nextEntry: LocalVideoMeta = { ...prev };
  if (patch.liked !== undefined) nextEntry.liked = patch.liked;
  if (patch.likesCount !== undefined) nextEntry.likesCount = patch.likesCount;
  if (patch.saved !== undefined) nextEntry.saved = patch.saved;
  if (patch.reposted !== undefined) nextEntry.reposted = patch.reposted;
  if (patch.repostCount !== undefined) nextEntry.repostCount = patch.repostCount;
  if (patch.notInterested !== undefined) nextEntry.notInterested = patch.notInterested;
  if (patch.isPrivate !== undefined) nextEntry.isPrivate = patch.isPrivate;
  if (patch.caption !== undefined) nextEntry.caption = patch.caption;
  if (patch.note !== undefined) nextEntry.note = patch.note;
  if (patch.creator !== undefined) nextEntry.creator = patch.creator;
  if (patch.soundId !== undefined) nextEntry.soundId = patch.soundId;
  if (patch.comments !== undefined) nextEntry.comments = patch.comments;
  const next: LocalVideoMetaMap = { ...current, [id]: nextEntry };
  writeAllLocalMeta(next);
  return next;
}

export function deleteLocalVideoMeta(id: string): LocalVideoMetaMap {
  const current = readAllLocalMeta();
  if (!(id in current)) return current;
  const next: LocalVideoMetaMap = { ...current };
  delete next[id];
  writeAllLocalMeta(next);
  return next;
}

async function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("coolerup-local-videos", 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("videos")) {
        db.createObjectStore("videos", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("audio")) {
        db.createObjectStore("audio", { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(new Error("Device storage is unavailable. Check your browser storage settings."));
  });
}

async function run<T>(
  storeName: "videos" | "audio",
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await database();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(storeName, mode);
      const request = action(transaction.objectStore(storeName));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () =>
        reject(new Error("Couldn't save the change. Your device storage may be full or disabled."));
      transaction.onerror = () => reject(new Error("Couldn't access device storage."));
    });
  } finally {
    db.close();
  }
}

async function requestPersistentLocalStorage(): Promise<void> {
  try {
    if (typeof navigator !== "undefined" && navigator.storage?.persist) {
      await navigator.storage.persist();
    }
  } catch {
    /* ignore */
  }
}

export async function getLocalStorageUsage(): Promise<LocalStorageUsage> {
  const [videos, tracks] = await Promise.all([
    run<LocalVideo[]>("videos", "readonly", (store) => store.getAll()),
    run<LocalAudioTrack[]>("audio", "readonly", (store) => store.getAll()),
  ]);
  const usedBytes =
    videos.reduce((sum, item) => sum + (item.blob?.size ?? 0), 0) +
    tracks.reduce((sum, track) => sum + (track.blob?.size ?? 0), 0);
  return computeLocalStorageUsage(usedBytes, LOCAL_UPLOAD_QUOTA_BYTES);
}

export async function listLocalVideos(): Promise<LocalVideo[]> {
  const videos = await run<LocalVideo[]>("videos", "readonly", (store) => store.getAll());
  return videos.sort((a, b) => b.addedAt - a.addedAt);
}

export async function addLocalVideo(
  file: File,
  options?: { creator?: string; soundId?: string },
): Promise<LocalVideo> {
  validateLocalVideo(file);
  void requestPersistentLocalStorage();
  const usage = await getLocalStorageUsage();
  assertWithinLocalQuota(file.size, usage.usedBytes);
  const item: LocalVideo = {
    id: crypto.randomUUID(),
    name: file.name,
    blob: file,
    addedAt: Date.now(),
    kind: "video",
  };
  if (options?.creator) item.creator = options.creator;
  if (options?.soundId) item.soundId = options.soundId;
  await run("videos", "readwrite", (store) => store.put(item));
  return item;
}

export async function addLocalMediaFile(
  file: File,
  options?: { creator?: string; soundId?: string },
): Promise<LocalVideo> {
  const kind = detectLocalMediaKind(file);
  void requestPersistentLocalStorage();
  const usage = await getLocalStorageUsage();
  assertWithinLocalQuota(file.size, usage.usedBytes);
  const item: LocalVideo = {
    id: crypto.randomUUID(),
    name: file.name,
    blob: file,
    addedAt: Date.now(),
    kind,
  };
  if (options?.creator) item.creator = options.creator;
  if (options?.soundId) item.soundId = options.soundId;
  await run("videos", "readwrite", (store) => store.put(item));
  return item;
}

export async function removeLocalVideo(id: string): Promise<void> {
  await run("videos", "readwrite", (store) => store.delete(id));
  deleteLocalVideoMeta(id);
}

export async function listLocalAudio(): Promise<LocalAudioTrack[]> {
  const tracks = await run<LocalAudioTrack[]>("audio", "readonly", (store) => store.getAll());
  return tracks.sort((a, b) => b.addedAt - a.addedAt);
}

export async function addLocalAudio(file: File): Promise<LocalAudioTrack> {
  validateLocalAudio(file);
  void requestPersistentLocalStorage();
  const usage = await getLocalStorageUsage();
  assertWithinLocalQuota(file.size, usage.usedBytes);
  const track: LocalAudioTrack = {
    id: crypto.randomUUID(),
    name: file.name,
    blob: file,
    addedAt: Date.now(),
  };
  await run("audio", "readwrite", (store) => store.put(track));
  return track;
}

export async function removeLocalAudio(id: string): Promise<void> {
  await run("audio", "readwrite", (store) => store.delete(id));
}

export async function clearAllLocalMedia(): Promise<void> {
  await run("videos", "readwrite", (store) => store.clear());
  await run("audio", "readwrite", (store) => store.clear());
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(LOCAL_META_STORAGE_KEY);
      window.localStorage.removeItem(LOCAL_INBOX_STORAGE_KEY);
      window.localStorage.removeItem(LOCAL_STORIES_STORAGE_KEY);
      window.localStorage.removeItem(LOCAL_MESSAGES_STORAGE_KEY);
      window.localStorage.removeItem(LOCAL_COLLECTIONS_STORAGE_KEY);
      window.localStorage.removeItem(LAST_LOCAL_FIRST_KEY);
    } catch {
      /* ignore */
    }
  }
}

/**
 * Fisher-Yates shuffle across the entire local library, matching the online
 * feed's per-session randomization and avoiding repeating the same opening
 * clip twice in a row across visits.
 */
export function shuffleLocalFeed<T extends { id: string }>(items: readonly T[]): T[] {
  const mixed = [...items];
  for (let i = mixed.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [mixed[i], mixed[j]] = [mixed[j]!, mixed[i]!];
  }
  if (mixed.length > 1 && typeof window !== "undefined") {
    try {
      const lastFirstId = window.localStorage.getItem(LAST_LOCAL_FIRST_KEY);
      if (lastFirstId && mixed[0]?.id === lastFirstId) {
        const swapIdx = 1 + Math.floor(Math.random() * (mixed.length - 1));
        [mixed[0], mixed[swapIdx]] = [mixed[swapIdx]!, mixed[0]!];
      }
      if (mixed[0]?.id) {
        window.localStorage.setItem(LAST_LOCAL_FIRST_KEY, mixed[0].id);
      }
    } catch {
      /* ignore */
    }
  }
  return mixed;
}

/**
 * Filters local items for the active feed tab while preserving the randomized
 * session mix (including Home, For You, Following, Friends, Saved, Liked,
 * and tie-breaks in Explore), matching online feed behavior.
 */
export function filterAndOrderLocalFeed({
  items,
  metaMap,
  tab,
  follows,
  myHandle,
  query,
}: {
  items: readonly LocalVideo[];
  metaMap: LocalVideoMetaMap;
  tab: string;
  follows: readonly string[];
  myHandle: string;
  query: string;
}): LocalVideo[] {
  const q = query.trim().toLowerCase();
  const list = items.filter((item) => {
    const meta = metaMap[item.id];
    if (meta?.notInterested) return false;
    const isPriv = Boolean(meta?.isPrivate ?? item.isPrivate);
    if (isPriv && tab !== "profile") return false;
    const creator = normalizeLocalHandle(meta?.creator ?? item.creator ?? myHandle);

    if (tab === "saved" && !meta?.saved) return false;
    if (tab === "liked" && !meta?.liked) return false;
    if (tab === "following" && !follows.includes(creator)) return false;
    if (tab === "friends" && !follows.includes(creator)) return false;

    if (!q) return true;
    const caption = (meta?.caption ?? cleanLocalVideoTitle(item.name)).toLowerCase();
    const note = (meta?.note ?? "").toLowerCase();
    return (
      item.name.toLowerCase().includes(q) ||
      caption.includes(q) ||
      note.includes(q) ||
      creator.toLowerCase().includes(q)
    );
  });

  if (tab === "explore") {
    return [...list].sort((a, b) => {
      const aScore =
        (metaMap[a.id]?.likesCount ?? (metaMap[a.id]?.liked ? 1 : 0)) +
        (metaMap[a.id]?.repostCount ?? 0);
      const bScore =
        (metaMap[b.id]?.likesCount ?? (metaMap[b.id]?.liked ? 1 : 0)) +
        (metaMap[b.id]?.repostCount ?? 0);
      return bScore - aScore;
    });
  }

  return list;
}

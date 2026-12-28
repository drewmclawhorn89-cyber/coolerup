/** Independent device library: never reads account downloads or sends files to Cloud. */
export type LocalVideo = { id: string; name: string; blob: Blob; addedAt: number };

export type LocalVideoMeta = {
  liked?: boolean;
  saved?: boolean;
  caption?: string;
  note?: string;
};

export type LocalVideoMetaMap = Record<string, LocalVideoMeta>;

const LOCAL_META_STORAGE_KEY = "coolerup:local-meta:v1";
const LOCAL_HANDLE_STORAGE_KEY = "coolerup:local-handle:v1";
const DEFAULT_LOCAL_HANDLE = "device";

export function validateLocalVideo(file: Pick<File, "name" | "type" | "size">): void {
  if (!file.size) throw new Error("This file is empty. Choose another video.");
  if (
    !file.type.startsWith("video/") &&
    !(file.type === "" && /\.(mp4|mov|webm|m4v|ogv)$/i.test(file.name))
  ) {
    throw new Error("Choose a video file, such as MP4, MOV or WebM.");
  }
}

export function cleanLocalVideoTitle(name: string): string {
  const withoutExt = name.replace(/\.(mp4|mov|webm|m4v|ogv|mkv|avi)$/i, "");
  const normalized = withoutExt.replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
  return normalized || name.trim() || "Untitled video";
}

export function formatLocalBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  if (mb >= 0.1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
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
      /* ignore storage errors */
    }
  }
  return normalized;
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
      if (typeof entry["saved"] === "boolean") meta.saved = entry["saved"];
      if (typeof entry["caption"] === "string") meta.caption = entry["caption"];
      if (typeof entry["note"] === "string") meta.note = entry["note"];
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
    /* ignore storage errors */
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
  if (patch.saved !== undefined) nextEntry.saved = patch.saved;
  if (patch.caption !== undefined) nextEntry.caption = patch.caption;
  if (patch.note !== undefined) nextEntry.note = patch.note;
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
    const request = indexedDB.open("coolerup-local-videos", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("videos", { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(new Error("Device storage is unavailable. Check your browser storage settings."));
  });
}

async function run<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await database();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction("videos", mode);
      const request = action(transaction.objectStore("videos"));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () =>
        reject(new Error("Couldn't save the change. Your device storage may be full or disabled."));
      transaction.onerror = () => reject(new Error("Couldn't access device storage."));
    });
  } finally {
    db.close();
  }
}

export async function listLocalVideos(): Promise<LocalVideo[]> {
  const videos = await run<LocalVideo[]>("readonly", (store) => store.getAll());
  return videos.sort((a, b) => b.addedAt - a.addedAt);
}

export async function addLocalVideo(file: File): Promise<LocalVideo> {
  validateLocalVideo(file);
  const item: LocalVideo = {
    id: crypto.randomUUID(),
    name: file.name,
    blob: file,
    addedAt: Date.now(),
  };
  await run("readwrite", (store) => store.put(item));
  return item;
}

export async function removeLocalVideo(id: string): Promise<void> {
  await run("readwrite", (store) => store.delete(id));
  deleteLocalVideoMeta(id);
}

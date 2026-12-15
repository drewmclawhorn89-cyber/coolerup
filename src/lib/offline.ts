import { requireOfflineEntitlement } from "@/lib/offlineEntitlement";
import { canKeepOfflineVideo } from "@/lib/offlineVideoLimit";
import { resolveVideoUrl, type Video } from "./loop";
import { resolveFullVideoUrl, type FullVideo } from "./fullVideos";

type Saved = { id: string; video: Video; blob: Blob; size: number; saved_at: number };
export type SavedFullVideo = {
  id: string;
  video: FullVideo;
  blob: Blob;
  size: number;
  saved_at: number;
};

const DB = "loop-offline";
const STORE = "videos";
const FULL_STORE = "full-videos";

let dbPromise: Promise<IDBDatabase> | null = null;
let savedVideoIds: Set<string> | null = null;

export function hasKnownSavedOffline(id: string): boolean | null {
  if (!savedVideoIds) return null;
  return savedVideoIds.has(id);
}

function open(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((res, rej) => {
    // Version 3 adds the "songs" store used by `offlineSongs.ts`. Both modules
    // share this database, so they must agree on the version number.
    const req = indexedDB.open(DB, 3);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE))
        req.result.createObjectStore(STORE, { keyPath: "id" });
      if (!req.result.objectStoreNames.contains(FULL_STORE))
        req.result.createObjectStore(FULL_STORE, { keyPath: "id" });
      if (!req.result.objectStoreNames.contains("songs"))
        req.result.createObjectStore("songs", { keyPath: "id" });
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        dbPromise = null;
      };
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      res(db);
    };
    req.onerror = () => {
      dbPromise = null;
      rej(req.error);
    };
  });
  return dbPromise;
}

async function tx<T>(
  store: string,
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await open();
  return new Promise((res, rej) => {
    const r = fn(db.transaction(store, mode).objectStore(store));
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

const listeners = new Set<() => void>();
export function onOfflineChange(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
const emit = () => listeners.forEach((f) => f());

export async function getSaved(id: string) {
  const hit = (await tx<Saved | undefined>(STORE, "readonly", (s) => s.get(id))) ?? null;
  if (savedVideoIds) {
    if (hit) savedVideoIds.add(id);
    else savedVideoIds.delete(id);
  }
  return hit;
}

export async function listSaved() {
  const all = await tx<Saved[]>(STORE, "readonly", (s) => s.getAll());
  savedVideoIds = new Set(all.map((row) => row.id));
  return all.sort((a, b) => b.saved_at - a.saved_at);
}

export async function saveOffline(video: Video, onProgress?: (pct: number) => void) {
  return serializeDownload(() => saveShortOffline(video, onProgress));
}

async function saveShortOffline(video: Video, onProgress?: (pct: number) => void) {
  const limit = await requireOfflineEntitlement("video");
  if (!(await canSaveAnother(video.id, limit))) throw new OfflineLimitError(limit);
  const url = await resolveVideoUrl(video.video_url);
  const resp = await fetch(url);
  if (!resp.ok || !resp.body) throw new Error("Download failed");
  const total = Number(resp.headers.get("content-length")) || 0;
  const reader = resp.body.getReader();
  const chunks: BlobPart[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    if (total) onProgress?.(Math.round((got / total) * 100));
  }
  const blob = new Blob(chunks, { type: resp.headers.get("content-type") || "video/mp4" });
  await tx(STORE, "readwrite", (s) =>
    s.put({ id: video.id, video, blob, size: blob.size, saved_at: Date.now() }),
  );
  if (savedVideoIds) savedVideoIds.add(video.id);
  emit();
  return blob.size;
}

/** Download and persist a long-form video in its own IndexedDB store. */
export async function saveFullVideoOffline(video: FullVideo, onProgress?: (pct: number) => void) {
  return serializeDownload(() => saveFullOffline(video, onProgress));
}

async function saveFullOffline(video: FullVideo, onProgress?: (pct: number) => void) {
  const limit = await requireOfflineEntitlement("video");
  if (!(await canSaveAnother(video.id, limit))) throw new OfflineLimitError(limit);
  const url = await resolveFullVideoUrl(video.video_url);
  if (!url) throw new Error("Video is unavailable for download");
  const resp = await fetch(url);
  if (!resp.ok || !resp.body) throw new Error("Download failed");
  const total = Number(resp.headers.get("content-length")) || 0;
  const reader = resp.body.getReader();
  const chunks: BlobPart[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    if (total) onProgress?.(Math.round((got / total) * 100));
  }
  const blob = new Blob(chunks, { type: resp.headers.get("content-type") || "video/mp4" });
  await tx(FULL_STORE, "readwrite", (s) =>
    s.put({ id: video.id, video, blob, size: blob.size, saved_at: Date.now() }),
  );
  emit();
  return blob.size;
}

export async function getSavedFullVideo(id: string) {
  return (await tx<SavedFullVideo | undefined>(FULL_STORE, "readonly", (s) => s.get(id))) ?? null;
}

export async function listSavedFullVideos() {
  const all = await tx<SavedFullVideo[]>(FULL_STORE, "readonly", (s) => s.getAll());
  return all.sort((a, b) => b.saved_at - a.saved_at);
}

export async function removeFullVideoOffline(id: string) {
  await tx(FULL_STORE, "readwrite", (s) => s.delete(id));
  emit();
}

export async function removeOffline(id: string) {
  await tx(STORE, "readwrite", (s) => s.delete(id));
  savedVideoIds?.delete(id);
  emit();
}

export function formatBytes(n: number) {
  return n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1e3)} KB`;
}

/* ------------------------------------------------------------------ */
/* Offline storage budget + meter                                      */
/* ------------------------------------------------------------------ */

/** Hard budget for downloaded videos: 500 MB, matching the offline page. */
export const MAX_OFFLINE_BYTES = 500 * 1024 * 1024;

/**
 * Hard cap on the number of videos kept offline. The cap is shared by the
 * shorts and full-video stores so "50 videos" means 50 in total, not 50 of
 * each. Downloads stop at the cap; existing downloads are never evicted
 * silently \u2014 the user has to remove something first.
 */
export const MAX_OFFLINE_VIDEOS = 50;

/** Thrown when a download would push the offline library past the 50 cap. */
export class OfflineLimitError extends Error {
  constructor(limit = MAX_OFFLINE_VIDEOS) {
    super(`Offline storage is full. You can keep up to ${limit} videos offline. Remove a saved video to download another.`);
    this.name = "OfflineLimitError";
  }
}

/**
 * True when another video can be downloaded. `id` is exempt so re-saving a
 * video that is already offline never trips the cap.
 */
async function canSaveAnother(id: string, limit = MAX_OFFLINE_VIDEOS): Promise<boolean> {
  const [full, shorts] = await Promise.all([
    tx<SavedFullVideo[]>(FULL_STORE, "readonly", (s) => s.getAll()),
    tx<Saved[]>(STORE, "readonly", (s) => s.getAll()),
  ]);
  const saved = full.some((row) => row.id === id) || shorts.some((row) => row.id === id);
  return canKeepOfflineVideo(shorts.length, full.length, saved, limit);
}

let downloadQueue: Promise<unknown> = Promise.resolve();
function serializeDownload<T>(action: () => Promise<T>): Promise<T> {
  if (typeof navigator !== "undefined" && navigator.locks) {
    return navigator.locks.request(
      "coolerup-offline-video-download",
      action,
    ) as unknown as Promise<T>;
  }
  const next = downloadQueue.then(action, action);
  downloadQueue = next.catch(() => {});
  return next;
}

export type OfflineUsage = { used: number; max: number; count: number; videoLimit?: number };

/**
 * Bytes currently taken by downloaded videos, the budget, and how many there
 * are. Both stores are counted so the meter matches what "Clear all" frees.
 */
export async function getOfflineUsage(): Promise<OfflineUsage> {
  try {
    const [full, shorts] = await Promise.all([
      tx<SavedFullVideo[]>(FULL_STORE, "readonly", (s) => s.getAll()),
      tx<Saved[]>(STORE, "readonly", (s) => s.getAll()),
    ]);
    const used = [...full, ...shorts].reduce((sum, row) => sum + (row.size || 0), 0);
    const videoLimit = await requireOfflineEntitlement("video").catch(() => MAX_OFFLINE_VIDEOS);
    return { used, max: MAX_OFFLINE_BYTES, count: full.length + shorts.length, videoLimit };
  } catch {
    return { used: 0, max: MAX_OFFLINE_BYTES, count: 0 };
  }
}

/** Human-readable storage figure for the meter ("200 MB", "1.2 GB"). */
export function formatStorage(n: number): string {
  if (!n || n <= 0) return "0 MB";
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`;
  if (n >= 1024 ** 2) return `${Math.round(n / 1024 ** 2)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

/** Free every download: both metadata stores, in one transaction each. */
export async function clearAllDownloads(): Promise<void> {
  await tx(FULL_STORE, "readwrite", (s) => s.clear());
  await tx(STORE, "readwrite", (s) => s.clear());
  savedVideoIds = new Set();
  emit();
}

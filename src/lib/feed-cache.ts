/**
 * Lightweight feed metadata cache.
 *
 * On a slow connection the first paint used to be an empty "Loading your feed…"
 * screen while a 20-row request travelled over the network. We now keep the last
 * feed page in localStorage so returning users see content immediately, then
 * refresh in the background. Only metadata is cached — video bytes are handled
 * by the offline IndexedDB store.
 */
import type { Video } from "./loop";

// Bumped from v1: v1 entries could contain videos that were taken down after
// they were cached, and they lived for a full day. Old keys are removed on read.
const KEY = "feed-cache:v2";
const LEGACY_KEYS = ["feed-cache:v1"];
// Short enough that a takedown cannot linger in the cache for long, long enough
// that it still helps the first paint on a slow connection.
const DEFAULT_MAX_AGE = 1000 * 60 * 30; // 30 minutes
const MAX_ITEMS = 60;

type CacheShape = { at: number; videos: Video[] };

export function readFeedCache(maxAge = DEFAULT_MAX_AGE): Video[] | null {
  if (typeof localStorage === "undefined") return null;
  try {
    for (const legacy of LEGACY_KEYS) localStorage.removeItem(legacy);
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CacheShape;
    if (!parsed || !Array.isArray(parsed.videos) || parsed.videos.length === 0) return null;
    if (typeof parsed.at !== "number" || Date.now() - parsed.at > maxAge) return null;
    // Defence in depth: never serve a row that was hidden after it was cached.
    const visible = parsed.videos.filter((v) => {
      if (!v) return false;
      const row = v as { hidden?: boolean | null; hidden_at?: string | null };
      return row.hidden !== true && !row.hidden_at;
    });
    if (visible.length === 0) return null;
    return visible;
  } catch {
    return null;
  }
}

export function writeFeedCache(videos: Video[]) {
  if (typeof localStorage === "undefined") return;
  try {
    const trimmed = videos.slice(0, MAX_ITEMS);
    localStorage.setItem(KEY, JSON.stringify({ at: Date.now(), videos: trimmed }));
  } catch {
    /* quota or private mode — caching is best-effort */
  }
}

export function clearFeedCache() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}

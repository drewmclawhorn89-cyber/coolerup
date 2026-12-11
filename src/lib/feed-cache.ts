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
const DEFAULT_MAX_AGE = 1000 * 60 * 60 * 12; // 12 hours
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
    // Defence in depth: never serve a row that was hidden or made private after it was cached.
    const visible = parsed.videos.filter((v) => {
      if (!v) return false;
      const row = v as {
        hidden?: boolean | null;
        hidden_at?: string | null;
        is_private?: boolean | null;
      };
      return row.hidden !== true && !row.hidden_at && row.is_private !== true;
    });
    if (visible.length === 0) return null;
    return visible;
  } catch {
    return null;
  }
}

const LAST_FIRST_KEY = "feed-cache:last-first-id";

/**
 * Shuffle cached videos so returning users get immediate playback without
 * repeating the exact same opening video twice in a row.
 */
export function shuffleCachedFeed(videos: Video[]): Video[] {
  const mixed = [...videos];
  for (let i = mixed.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [mixed[i], mixed[j]] = [mixed[j]!, mixed[i]!];
  }
  if (mixed.length > 1 && typeof localStorage !== "undefined") {
    try {
      const lastFirstId = localStorage.getItem(LAST_FIRST_KEY);
      if (lastFirstId && mixed[0]?.id === lastFirstId) {
        const swapIdx = 1 + Math.floor(Math.random() * (mixed.length - 1));
        [mixed[0], mixed[swapIdx]] = [mixed[swapIdx]!, mixed[0]!];
      }
      if (mixed[0]?.id) {
        localStorage.setItem(LAST_FIRST_KEY, mixed[0].id);
      }
    } catch {
      /* ignore */
    }
  }
  return mixed;
}

export function writeFeedCache(videos: Video[]) {
  if (typeof localStorage === "undefined") return;
  try {
    const existing = readFeedCache() ?? [];
    const seen = new Set<string>();
    const merged: Video[] = [];
    for (const item of [...videos, ...existing]) {
      if (!item || !item.id || seen.has(item.id)) continue;
      const row = item as {
        hidden?: boolean | null;
        hidden_at?: string | null;
        is_private?: boolean | null;
      };
      if (row.hidden === true || row.hidden_at || row.is_private === true) continue;
      seen.add(item.id);
      merged.push(item);
      if (merged.length >= MAX_ITEMS) break;
    }
    localStorage.setItem(KEY, JSON.stringify({ at: Date.now(), videos: merged }));
  } catch {
    /* quota or private mode — caching is best-effort */
  }
}

export function clearFeedCache() {
  try {
    localStorage.removeItem(KEY);
    localStorage.removeItem(LAST_FIRST_KEY);
  } catch {
    /* ignore */
  }
}

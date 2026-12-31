import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { untypedDb } from "./untypedDb";
import { createQualityVersions, qualityColumns } from "./videoQuality";
import { requestOfflineSync } from "./offlineEvents";
import { paidColumns } from "./paidVideos";
import { filterVideosForPrivacy, isVideoOwnerPrivateAndLocked } from "./privateAccount";
import { detectUploadVideoSource, videoSourceColumns, type VideoSourceChoice } from "./videoSource";
import {
  currentViewerId,
  filterPrivateVideos,
  missingPrivateColumn,
  applyPrivacyFilter,
} from "./videoPrivacy";
import { kickMediaScan } from "./safetyScan";
import { isLiteMode } from "./network";
import { isBannedAuthor, loadBannedHandles } from "./safety";
import { getCachedSound, resolveVideoSoundName } from "./sounds";
import {
  getOrCreateMemoryDeviceId,
  safeRandomUUID,
  safeStorageGet,
  safeStorageSet,
} from "./browserSafe";

export type Video = {
  id: string;
  user_id?: string | null;
  username: string;
  title?: string | null;
  caption: string;
  video_url: string;
  likes_count: number;
  comments_count: number;
  shares_count: number;
  views_count?: number | null;
  created_at: string;
  is_live?: boolean | null;
  /** True when the creator marked this video 18+ (mature). */
  is_mature?: boolean | null;
  /**
   * True when the creator marked this one post Private. Private rows are
   * visible only to their owner — the feed, profile and search skip them for
   * everyone else. Independent of the account-wide private switch.
   */
  is_private?: boolean | null;
  /** True when the creator is selling this video. */
  is_paid?: boolean | null;
  /** Price in cents when `is_paid`; null/undefined for a free video. */
  price_cents?: number | null;
  /** Repost count, kept in sync with the `reposts` table. */
  reposts?: number;
  /** Raw column name returned by `select("*")` on the videos table. */
  reposts_count?: number;
  /** Sound this video plays (null/undefined = its own original audio). */
  sound_id?: string | null;
  /** Canonical sound name persisted in DB (song title, source title, or Original sound - @username). */
  sound_name?: string | null;
  /** Embedded sound row when the feed joins `sounds`. */
  sound?: SoundSummary | null;
  /** Quality renditions (4K & 8K play the original upload unless separately transcoded). */
  video_8k_url?: string | null;
  video_4k_url?: string | null;
  video_1080_url?: string | null;
  video_720_url?: string | null;
  video_480_url?: string | null;
  video_360_url?: string | null;
  /** Default playback quality stored on the row ("auto" unless set). */
  quality?: string | null;
  /**
   * Set only on rows that reached the feed through a repost: the handle of the
   * person who reposted it, so the card can show "@name reposted".
   */
  reposted_by?: string | null;
  /**
   * Handle of the uploader, resolved with `videos.user_id → profiles.handle`.
   * The feed renders it big at the bottom-left over the video.
   */
  poster_username?: string | null;
  /** True when the row is hidden (for example, the author is banned). */
  hidden?: boolean | null;
  /** Set by Auto Ban. Any non-null value means normal users must not see it. */
  hidden_at?: string | null;
  /** True for rows pulled in by the 24/7 TikTok sync. */
  is_tiktok?: boolean;
  /** Numeric TikTok post id; playback goes through TikTok's embed player. */
  tiktok_id?: string | null;
  /** Creator handle the clip belongs to, without the leading "@". */
  tiktok_author?: string | null;
  /** External ingestion provider (e.g. "pexels"), when synced from another source. */
  source_provider?: string | null;
  /** Original source page URL for imported clips. */
  source_url?: string | null;
  /** True when the uploaded file already carried a social media watermark. */
  has_external_watermark?: boolean | null;
  /** Origin of the post: "coolerup" | "tiktok" | "youtube" | "other". */
  original_source?: string | null;
  /** True only when an admin explicitly approved this video for Coolerup Kids. */
  kid_safe?: boolean | null;
  /** Kid age tier ('all' | 'younger' | 'older' | 'tween'). */
  kid_age_group?: string | null;
};

/** Minimal sound shape embedded in feed rows. */
export type SoundSummary = {
  id: string;
  /** Null for library sounds (e.g. the Christmas carols) that aren't a video's audio. */
  original_video_id: string | null;
  audio_url: string;
  title: string;
  creator_username: string;
  uses_count: number;
};

export type Song = { id: string; title: string; artist: string };

const SONG_TAG = /\s*\[\[song:([^|\]]+)\|([^|\]]*)\|([^\]]*)\]\]\s*$/;

export function songStreamUrl(id: string) {
  return `https://api.audius.co/v1/tracks/${id}/stream?app_name=coolerup`;
}

export function withSong(caption: string, song?: Song | null) {
  if (!song) return caption;
  const clean = (v: string) => v.replace(/[|[\]]/g, "").slice(0, 80);
  return `${caption}[[song:${song.id}|${clean(song.title)}|${clean(song.artist)}]]`;
}

const FULL_TAG = /\s*\[\[full\]\]\s*$/;
/** Marks a recording whose audio already contains the chosen sound. */
const BAKED_TAG = /\s*\[\[baked\]\]\s*$/;

export function parseCaption(raw: string): {
  text: string;
  song: Song | null;
  full: boolean;
  baked: boolean;
} {
  let caption = raw ?? "";
  const full = FULL_TAG.test(caption);
  if (full) caption = caption.replace(FULL_TAG, "");
  const baked = BAKED_TAG.test(caption);
  if (baked) caption = caption.replace(BAKED_TAG, "");
  const m = caption.match(SONG_TAG);
  if (!m) return { text: caption, song: null, full, baked };
  return {
    text: caption.replace(SONG_TAG, ""),
    song: { id: m[1] ?? "", title: m[2] ?? "", artist: m[3] ?? "" },
    full,
    baked,
  };
}

const STORAGE_PREFIX = "storage:";

/**
 * Per-object cap on the `videos` bucket, mirrored here so the client can reject
 * an oversized file before spending minutes uploading it. Keep in sync with
 * `supabase/migrations/20261122000000_videos_bucket_size_limit.sql`.
 */
export const MAX_FEED_UPLOAD_BYTES = 1024 * 1024 * 1024;
export const MAX_FEED_UPLOAD_MB = Math.round(MAX_FEED_UPLOAD_BYTES / (1024 * 1024));

export function getDeviceId() {
  let id = safeStorageGet("loop-device");
  if (!id) {
    id = getOrCreateMemoryDeviceId();
    safeStorageSet("loop-device", id);
  }
  return id;
}

/**
 * Photo file extensions the feed must render as an <img> instead of a <video>.
 *
 * iPhones upload HEIC/HEIF by default, so those formats are common in the
 * library. Missing them here made the card mount a <video> around a still
 * image, which no browser can decode: the poster never appeared, the element
 * errored, and the card sat blank instead of showing the photo.
 */
const IMAGE_EXTENSION = /\.(jpe?g|jfif|png|apng|webp|gif|avif|heic|heif|bmp|tiff?)(\?|#|$)/i;

/** True when a stored media URL points at a still image rather than a video. */
export function isImageUrl(url: string) {
  return IMAGE_EXTENSION.test(url);
}

const PUBLIC_VIDEOS_MARKER = "/object/public/videos/";
const signedUrlCache = new Map<string, { promise: Promise<string>; at: number }>();
const SIGNED_TTL = 60 * 60 * 6;

/**
 * Signed links are also kept on the device, so reopening the app can start the
 * cached opening video straight away instead of first asking storage for a new
 * link. Entries are reused only inside the same window as the in-memory cache
 * (one hour short of the link's expiry) and dropped as soon as a card reports
 * that one failed.
 */
const SIGNED_STORE_KEY = "coolerup:signed-video-urls:v1";
const SIGNED_STORE_MAX = 24;
const SIGNED_REUSE_MS = (SIGNED_TTL - 3600) * 1000;
type StoredSignedUrls = Record<string, { url: string; at: number }>;

function readSignedStore(): StoredSignedUrls {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(SIGNED_STORE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    return parsed && typeof parsed === "object" ? (parsed as StoredSignedUrls) : {};
  } catch {
    return {};
  }
}

function writeSignedStore(store: StoredSignedUrls): void {
  if (typeof window === "undefined") return;
  try {
    const now = Date.now();
    const fresh = Object.entries(store)
      .filter(([, v]) => v && typeof v.url === "string" && now - v.at < SIGNED_REUSE_MS)
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, SIGNED_STORE_MAX);
    window.localStorage.setItem(SIGNED_STORE_KEY, JSON.stringify(Object.fromEntries(fresh)));
  } catch {
    /* storage full or disabled — the in-memory cache still works */
  }
}

function rememberSignedUrl(rawUrl: string, url: string, at: number): void {
  if (!url) return;
  const store = readSignedStore();
  store[rawUrl] = { url, at };
  writeSignedStore(store);
}

function forgetSignedUrl(rawUrl: string): void {
  const store = readSignedStore();
  if (!(rawUrl in store)) return;
  delete store[rawUrl];
  writeSignedStore(store);
}

let signedStoreLoaded = false;
function loadRememberedSignedUrls(): void {
  if (signedStoreLoaded || typeof window === "undefined") return;
  signedStoreLoaded = true;
  const now = Date.now();
  for (const [rawUrl, entry] of Object.entries(readSignedStore())) {
    if (!entry || typeof entry.url !== "string" || !entry.url) continue;
    if (now - entry.at >= SIGNED_REUSE_MS || signedUrlCache.has(rawUrl)) continue;
    signedUrlCache.set(rawUrl, { promise: Promise.resolve(entry.url), at: entry.at });
  }
}

function extractVideosBucketPath(url: string): string | null {
  if (!url) return null;
  if (url.startsWith(STORAGE_PREFIX)) {
    const raw = url.slice(STORAGE_PREFIX.length).trim();
    return raw || null;
  }
  const idx = url.indexOf(PUBLIC_VIDEOS_MARKER);
  if (idx !== -1) {
    const raw =
      url
        .slice(idx + PUBLIC_VIDEOS_MARKER.length)
        .split("?")[0]
        ?.split("#")[0] ?? "";
    if (!raw) return null;
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return null;
}

/**
 * Photo formats that browsers other than Safari cannot decode.
 *
 * iPhone cameras default to HEIC, so a meaningful slice of the photo library is
 * HEIC/HEIF. Chrome, Firefox and every Android browser refuse to render those,
 * so serving the raw object gives a broken image on most devices. Supabase's
 * image pipeline transcodes them to JPEG on the fly, so those formats are
 * rewritten onto the render endpoint while ordinary web formats keep the plain
 * object URL (no needless re-encoding).
 */
const TRANSCODE_IMAGE_EXTENSION = /\.(heic|heif|tiff?|bmp)$/i;

/** True when the stored file must be transcoded before a browser can show it. */
function needsImageTranscode(storagePath: string): boolean {
  return TRANSCODE_IMAGE_EXTENSION.test(storagePath);
}

/**
 * Point a Supabase Storage URL at the image-rendering endpoint, which returns a
 * browser-safe JPEG for formats like HEIC. Both the signed and the public URL
 * shapes are handled; anything unrecognised is returned untouched.
 */
export function toRenderableImageUrl(url: string, storagePath: string): string {
  if (!url || !needsImageTranscode(storagePath)) return url;
  if (url.includes("/object/sign/")) return url.replace("/object/sign/", "/render/image/sign/");
  if (url.includes("/object/public/")) {
    return url.replace("/object/public/", "/render/image/public/");
  }
  return url;
}

export function invalidateResolvedVideoUrl(url: string): void {
  if (!url) return;
  signedUrlCache.delete(url);
  forgetSignedUrl(url);
}

export function resolveVideoUrl(url: string): Promise<string> {
  const trimmed = typeof url === "string" ? url.trim() : "";
  if (!trimmed) return Promise.resolve("");

  const storagePath = extractVideosBucketPath(trimmed);
  if (!storagePath) return Promise.resolve(trimmed);

  loadRememberedSignedUrls();
  const hit = signedUrlCache.get(trimmed);
  // Reuse for up to 5h so the 6h signed link never expires while cached.
  if (hit && Date.now() - hit.at < (SIGNED_TTL - 3600) * 1000) return hit.promise;
  const signedAt = Date.now();
  const promise = supabase.storage
    .from("videos")
    .createSignedUrl(storagePath, SIGNED_TTL)
    .then(({ data, error }) => {
      const out = data?.signedUrl ?? "";
      if (!out || error) {
        signedUrlCache.delete(trimmed);
        return "";
      }
      const signed = toRenderableImageUrl(out, storagePath);
      rememberSignedUrl(trimmed, signed, signedAt);
      return signed;
    })
    .catch(() => {
      signedUrlCache.delete(trimmed);
      return "";
    });
  signedUrlCache.set(trimmed, { promise, at: signedAt });
  return promise;
}

/**
 * Batch-sign up to 10 storage video URLs in a single Supabase Storage request so
 * `resolveVideoUrl` resolves immediately from `signedUrlCache` during scroll.
 */
export async function prewarmVideoUrls(urls: string[]): Promise<void> {
  if (!Array.isArray(urls) || urls.length === 0 || isLiteMode()) return;
  if (typeof supabase?.storage?.from !== "function") return;
  const bucket = supabase.storage.from("videos") as unknown as {
    createSignedUrls?: (
      paths: string[],
      expiresIn: number,
    ) => Promise<{
      data: Array<{ path?: string | null; signedUrl?: string | null; error?: unknown }> | null;
      error: unknown;
    }>;
  };
  if (typeof bucket?.createSignedUrls !== "function") return;

  loadRememberedSignedUrls();
  const now = Date.now();
  const maxAge = (SIGNED_TTL - 3600) * 1000;
  const pending: Array<{ rawUrl: string; storagePath: string }> = [];
  const seen = new Set<string>();

  for (const raw of urls) {
    const trimmed = typeof raw === "string" ? raw.trim() : "";
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    const existing = signedUrlCache.get(trimmed);
    if (existing && now - existing.at < maxAge) continue;
    const storagePath = extractVideosBucketPath(trimmed);
    if (!storagePath) continue;
    pending.push({ rawUrl: trimmed, storagePath });
  }

  if (pending.length === 0) return;

  const batchPromise = bucket
    .createSignedUrls(
      pending.map((p) => p.storagePath),
      SIGNED_TTL,
    )
    .catch(() => ({ data: null, error: true as unknown }));

  const nowAtCall = Date.now();
  for (let i = 0; i < pending.length; i += 1) {
    const entry = pending[i]!;
    const itemPromise = batchPromise.then(({ data, error }) => {
      if (error || !Array.isArray(data)) {
        signedUrlCache.delete(entry.rawUrl);
        return resolveVideoUrl(entry.rawUrl);
      }
      const match =
        data.find((item) => item?.path === entry.storagePath && item?.signedUrl)?.signedUrl ??
        data[i]?.signedUrl ??
        "";
      if (!match) {
        signedUrlCache.delete(entry.rawUrl);
        return resolveVideoUrl(entry.rawUrl);
      }
      const signed = toRenderableImageUrl(match, entry.storagePath);
      rememberSignedUrl(entry.rawUrl, signed, nowAtCall);
      return signed;
    });
    signedUrlCache.set(entry.rawUrl, {
      promise: itemPromise,
      at: nowAtCall,
    });
  }

  try {
    await batchPromise;
  } catch {
    /* non-fatal — VideoCard falls back to single createSignedUrl */
  }
}

/** Fisher–Yates shuffle, in place. */
function shuffle<T>(list: T[]): T[] {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const a = list[i]!;
    const b = list[j]!;
    list[i] = b;
    list[j] = a;
  }
  return list;
}

/**
 * Shuffled order of every video in the library, built once per app session.
 *
 * The feed used to page through videos newest-first and only shuffle within
 * that single page, so every visit showed the same handful of recent uploads.
 * We now pull every video id (tiny payload), shuffle the whole library, and
 * hand out batches from that order. Reloading the app builds a fresh shuffle,
 * so the mix is different every time you open it.
 */
let feedOrder: string[] | null = null;
let feedOrderPromise: Promise<string[]> | null = null;

const ID_PAGE_SIZE = 1000;

/**
 * How many id pages are fetched at the same time.
 *
 * The library can hold thousands of videos, and PostgREST caps a single
 * response at ~1000 rows, so the id list is always several pages. Fetching
 * those pages one after another made the very first video wait on a chain of
 * sequential round trips (5-10 requests, several seconds on a phone). Running
 * a small batch of pages concurrently turns that chain into two rounds while
 * still letting a short final page end the loop.
 */
const ID_PAGE_CONCURRENCY = 5;

/**
 * The personalized order from the database: still a shuffle of every visible
 * video, but weighted toward creators the viewer watches and likes, their
 * recent searches, and videos that are blowing up. One request instead of
 * several id pages. Returns null when unavailable so the plain shuffle below
 * takes over.
 */
async function loadPersonalizedIds(): Promise<string[] | null> {
  const client = untypedDb as unknown as {
    rpc?: (fn: string) => PromiseLike<{ data: unknown; error: unknown }>;
  };
  if (typeof client.rpc !== "function") return null;
  try {
    const { data, error } = await client.rpc("personalized_feed_ids");
    if (error || !Array.isArray(data) || data.length === 0) return null;
    return data.filter((id): id is string => typeof id === "string");
  } catch {
    return null;
  }
}

async function loadVideoIds(): Promise<string[]> {
  const personalized = await loadPersonalizedIds();
  if (personalized && personalized.length > 0) return personalized;

  const viewerId = await currentViewerId();
  // Private posts are not part of anyone else's feed, so they are left out of
  // the shuffle entirely. If the privacy filter is unsupported by the schema we
  // fall back to the unfiltered query for the rest of the run.
  let privacySupported = true;

  const fetchPage = async (offset: number): Promise<string[]> => {
    const build = (withPrivacy: boolean) => {
      // Only include videos that are not hidden (banned creators' rows are hidden).
      let query = supabase.from("videos").select("id").eq("hidden", false).is("hidden_at", null);
      if (withPrivacy) query = applyPrivacyFilter(query, viewerId);
      return query.order("id", { ascending: true }).range(offset, offset + ID_PAGE_SIZE - 1);
    };
    let { data, error } = await build(privacySupported);
    if (error && privacySupported && missingPrivateColumn(error)) {
      privacySupported = false;
      ({ data, error } = await build(false));
    }
    if (error) throw error;
    return (data ?? []).map((row) => row.id as string);
  };

  const ids: string[] = [];
  for (let base = 0; ; base += ID_PAGE_CONCURRENCY * ID_PAGE_SIZE) {
    const offsets = Array.from({ length: ID_PAGE_CONCURRENCY }, (_, i) => base + i * ID_PAGE_SIZE);
    const pages = await Promise.all(offsets.map((offset) => fetchPage(offset)));
    let reachedEnd = false;
    for (const batch of pages) {
      ids.push(...batch);
      if (batch.length < ID_PAGE_SIZE) {
        reachedEnd = true;
        break;
      }
    }
    if (reachedEnd) break;
  }
  return shuffle(ids);
}

async function getFeedOrder(): Promise<string[]> {
  if (feedOrder) return feedOrder;
  if (!feedOrderPromise) {
    feedOrderPromise = loadVideoIds()
      .then((ids) => {
        feedOrder = ids;
        return ids;
      })
      .finally(() => {
        feedOrderPromise = null;
      });
  }
  return feedOrderPromise;
}

/** Forget the current shuffle so the next fetch builds a new random order. */
export function resetFeedOrder() {
  feedOrder = null;
  feedOrderPromise = null;
  fastStartIds = null;
}

/** True when `id` is present in the latest live non-hidden public feed order. */
export function isVideoInFeedOrder(id: string): boolean {
  return Array.isArray(feedOrder) && feedOrder.includes(id);
}

/**
 * The `videos` select string that last worked against this database.
 *
 * Schemas drift (a migration may not have run yet), and a select that names a
 * missing column fails with a 400. Rather than pay that failed round trip on
 * every feed page, the first successful column set is cached in memory and in
 * localStorage so later loads start from a query that is known to work.
 */
const FEED_SELECT_STORAGE_KEY = "coolerup:feed-select:v1";

function readPreferredFeedSelect(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(FEED_SELECT_STORAGE_KEY);
  } catch {
    return null;
  }
}

function persistPreferredFeedSelect(value: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(FEED_SELECT_STORAGE_KEY, value);
  } catch {
    /* storage disabled — the in-memory cache still helps this session */
  }
}

let preferredFeedSelect: string | null = readPreferredFeedSelect();

/**
 * How many videos the quick opening batch asks for. Small on purpose: it only
 * has to fill the screen while the full shuffled order loads behind it.
 */
const FAST_START_SIZE = 6;

/** Ids already shown by the quick opening batch, so later pages skip them. */
let fastStartIds: Set<string> | null = null;

function randomUuid(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch {
    /* fall through */
  }
  const hex = (n: number) =>
    Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join("");
  return `${hex(8)}-${hex(4)}-4${hex(3)}-8${hex(3)}-${hex(12)}`;
}

type FeedScope =
  | { kind: "ids"; ids: string[] }
  | { kind: "cursor"; cursor: string; limit: number; viewerId: string | null }
  | { kind: "handles"; handles: string[]; viewerId: string | null };

/**
 * First page of the feed.
 *
 * With `fastStart`, the opening batch is a single request for a few videos
 * starting at a random point in the library, while the full shuffled order is
 * built in the background. The first video no longer waits for the whole id
 * list (several requests) before it can appear. Later pages come from the
 * shuffled order and skip what the opening batch already showed.
 */
export async function fetchVideos(page = 0, pageSize = 20, options: { fastStart?: boolean } = {}) {
  const PAGE_SIZE = Math.max(1, Math.min(50, pageSize));

  if (page === 0) fastStartIds = null;
  if (page === 0 && options.fastStart && !feedOrder) {
    // Build the full order in the background; a failure here surfaces on the
    // next page request instead of blocking the opening batch.
    void getFeedOrder().catch(() => undefined);
    try {
      const viewerId = await currentViewerId();
      const quick = await fetchVideoRows({
        kind: "cursor",
        cursor: randomUuid(),
        limit: Math.min(PAGE_SIZE, FAST_START_SIZE),
        viewerId,
      });
      if (quick.length > 0) {
        fastStartIds = new Set(quick.map((v) => v.id));
        return quick;
      }
    } catch {
      /* fall back to the full shuffled order below */
    }
  }

  const fullOrder = await getFeedOrder();
  const shown = fastStartIds;
  const order = shown ? fullOrder.filter((id) => !shown.has(id)) : fullOrder;
  // After a quick opening batch, page 1 is the start of the shuffled order.
  const from = (shown ? Math.max(0, page - 1) : page) * PAGE_SIZE;
  const ids = order.slice(from, from + PAGE_SIZE);
  if (ids.length === 0) return [] as Video[];
  return fetchVideoRows({ kind: "ids", ids });
}

async function fetchVideoRows(scope: FeedScope): Promise<Video[]> {
  type ScopedQuery = PromiseLike<{
    data: unknown[] | null;
    error: { message?: string; details?: string } | null;
  }>;
  const scoped = (select: string): ScopedQuery => {
    const base = untypedDb.from("videos").select(select);
    if (scope.kind === "ids") return base.in("id", scope.ids) as unknown as ScopedQuery;
    if (scope.kind === "handles") {
      const visible = applyPrivacyFilter(
        base.in("username", scope.handles).eq("hidden", false).is("hidden_at", null),
        scope.viewerId,
      );
      return visible.order("created_at", { ascending: false }).limit(50) as unknown as ScopedQuery;
    }
    const visible = applyPrivacyFilter(
      base.eq("hidden", false).is("hidden_at", null),
      scope.viewerId,
    );
    return visible
      .gte("id", scope.cursor)
      .order("id", { ascending: true })
      .limit(scope.limit) as unknown as ScopedQuery;
  };

  // Select only the columns the feed renders (smaller payload, faster parse).
  // The relationship must be named explicitly: `sounds` has two foreign keys to
  // `videos` (videos.sound_id and sounds.original_video_id), so a bare
  // `sounds(...)` embed is ambiguous and PostgREST rejects the whole query with
  // PGRST201 — which surfaced to users as "Couldn't load videos".
  // `is_tiktok` / `tiktok_id` / `tiktok_author` must be selected or the card
  // cannot tell an ingested clip from a normal upload: it would try to play the
  // TikTok share URL as a media file and silently fail.
  const withSound =
    "id, user_id, username, caption, video_url, likes_count, comments_count, shares_count, views_count, reposts_count, created_at, sound_id, sound_name, is_tiktok, tiktok_id, tiktok_author, source_provider, source_url, has_external_watermark, original_source, is_paid, price_cents, is_mature, is_private, sounds!videos_sound_id_fkey(id, original_video_id, audio_url, title, creator_username, uses_count)";
  const withoutSound =
    "id, user_id, username, caption, video_url, likes_count, comments_count, shares_count, views_count, reposts_count, created_at, sound_id, sound_name, is_tiktok, tiktok_id, tiktok_author, source_provider, source_url, has_external_watermark, original_source, is_paid, price_cents, is_mature, is_private";
  // Fallback when views_count migration hasn't been applied to the remote DB yet.
  const withoutViews =
    "id, user_id, username, caption, video_url, likes_count, comments_count, shares_count, reposts_count, created_at, sound_id, sound_name, is_tiktok, tiktok_id, tiktok_author, is_paid, price_cents, is_mature, is_private";
  // Fallback when the per-video privacy migration hasn't been applied yet:
  // without the column every row is public, which is the old behaviour.
  const withoutPrivate =
    "id, user_id, username, caption, video_url, likes_count, comments_count, shares_count, views_count, reposts_count, created_at, sound_id, is_tiktok, tiktok_id, tiktok_author, is_paid, price_cents, is_mature";
  // Used only when the TikTok columns are absent from the database. `is_mature`
  // is kept here on purpose: dropping it would silently un-gate every 18+
  // video, so the feed would play adult content with no lock.
  const LEGACY_COLUMNS =
    "id, username, caption, video_url, likes_count, comments_count, shares_count, reposts_count, created_at, sound_id, is_mature";
  // Truly ancient schema: even the 18+ column is missing, so no row can be
  // marked mature and there is nothing to gate.
  const ANCIENT_COLUMNS =
    "id, username, caption, video_url, likes_count, comments_count, shares_count, reposts_count, created_at, sound_id";

  type FetchedVideoRow = Omit<Video, "reposts" | "sound"> & {
    sounds?: SoundSummary | SoundSummary[] | null;
  };

  let rows: FetchedVideoRow[] = [];
  let error: { message?: string; details?: string } | null = null;
  let usedSelect: string | null = null;

  // A database that is missing one of the newer columns (e.g. `sound_name`)
  // rejects the full select with a 400 on every request, and the fallback
  // cascade then re-discovers the same working column set each time. Remember
  // the set that worked and try it first, so the wasted round trip happens at
  // most once per browser instead of on every feed page.
  if (preferredFeedSelect) {
    const cached = await scoped(preferredFeedSelect);
    if (!cached.error) {
      rows = (cached.data ?? []) as unknown as FetchedVideoRow[];
      usedSelect = preferredFeedSelect;
    }
  }

  if (!usedSelect) {
    const first = await scoped(withSound);
    rows = (first.data ?? []) as unknown as FetchedVideoRow[];
    error = first.error;
    if (!error) usedSelect = withSound;
  }

  // Graceful fallback if sound_name / source_provider / source watermark columns aren't migrated yet,
  // while keeping the `sounds` embed intact.
  if (
    error &&
    /sound_name|source_provider|source_url|has_external_watermark|original_source/i.test(
      error.message ?? "",
    )
  ) {
    const withSoundCompat = withSound
      .replace(", sound_name", "")
      .replace(", source_provider", "")
      .replace(", source_url", "")
      .replace(", has_external_watermark", "")
      .replace(", original_source", "");
    const compat = await scoped(withSoundCompat);
    rows = (compat.data ?? []) as unknown as FetchedVideoRow[];
    error = compat.error;
    if (!error) usedSelect = withSoundCompat;
  }

  // A broken/ambiguous embed must never blank the feed. Retry with the plain
  // columns; the sound is then resolved lazily by the card.
  if (error) {
    const retryCols = withoutSound
      .replace(", sound_name", "")
      .replace(", source_provider", "")
      .replace(", source_url", "")
      .replace(", has_external_watermark", "")
      .replace(", original_source", "");
    const retry = await scoped(retryCols);
    rows = (retry.data ?? []) as unknown as FetchedVideoRow[];
    error = retry.error;
    if (!error) usedSelect = retryCols;
  }

  // Graceful fallback if the per-video privacy column is not present yet.
  if (error && /is_private/i.test(error.message ?? "")) {
    const noPrivate = await scoped(withoutPrivate);
    rows = (noPrivate.data ?? []) as unknown as FetchedVideoRow[];
    error = noPrivate.error;
    if (!error) usedSelect = withoutPrivate;
  }

  // Graceful fallback if views_count column is not present yet.
  if (error && /views_count/i.test(error.message ?? "")) {
    const noViews = await scoped(
      withoutViews.replace(", sound_name", "").replace(", source_provider", ""),
    );
    rows = (noViews.data ?? []) as unknown as FetchedVideoRow[];
    error = noViews.error;
    if (!error)
      usedSelect = withoutViews.replace(", sound_name", "").replace(", source_provider", "");
  }

  // Last resort: the TikTok migration has not been applied yet, so the
  // provenance columns do not exist. Fall back to the pre-TikTok column list
  // rather than breaking the whole feed for every user.
  if (
    error &&
    /is_tiktok|tiktok_id|tiktok_author|is_paid|price_cents|is_mature/i.test(error.message ?? "")
  ) {
    const legacy = await scoped(LEGACY_COLUMNS);
    rows = (legacy.data ?? []) as unknown as FetchedVideoRow[];
    error = legacy.error;
    if (!error) usedSelect = LEGACY_COLUMNS;
  }

  // If `is_mature` itself is missing, no row can be 18+, so the ancient column
  // list is safe and still lets the feed load.
  if (error && /is_mature/i.test(error.message ?? "")) {
    const ancient = await scoped(ANCIENT_COLUMNS);
    rows = (ancient.data ?? []) as unknown as FetchedVideoRow[];
    error = ancient.error;
    if (!error) usedSelect = ANCIENT_COLUMNS;
  }

  if (error) throw error;

  if (usedSelect && usedSelect !== preferredFeedSelect) {
    preferredFeedSelect = usedSelect;
    persistPreferredFeedSelect(usedSelect);
  }

  // `.in()` does not preserve order, so re-apply the shuffled queue order.
  // Skip rows with empty/null video_url (unless they are TikTok embeds) so a
  // broken database row never stalls the feed on a loading screen.
  const byId = new Map(rows.map((v) => [v.id, v]));
  const orderedIds = scope.kind === "ids" ? scope.ids : rows.map((v) => v.id);
  const mapped = orderedIds
    .map((id) => byId.get(id))
    .filter((v): v is FetchedVideoRow => {
      if (!v) return false;
      if (v.is_tiktok && v.tiktok_id) return true;
      return typeof v.video_url === "string" && v.video_url.trim().length > 0;
    })
    .map((v) => ({
      ...v,
      reposts: v.reposts_count ?? 0,
      sound: Array.isArray(v.sounds) ? (v.sounds[0] ?? null) : (v.sounds ?? null),
    })) as Video[];
  // Private posts belong to their owner alone: drop everyone else's before the
  // feed ever renders a card. Start prewarming storage URLs concurrently so the
  // first video is already signed as soon as the feed mounts.
  const nonPrivate = await filterPrivateVideos(mapped);
  void prewarmVideoUrls(
    nonPrivate
      .filter((v) => !(v.is_tiktok && v.tiktok_id))
      .map((v) => v.video_url)
      .slice(0, 10),
  );
  const visible = await filterVideosForPrivacy(nonPrivate);
  return visible;
}

export type FetchVideoByIdResult = {
  video: Video | null;
  privateLocked: boolean;
};

/**
 * Fetch a single short-form video by id for `/v/$id` deep links.
 *
 * Enforces hidden/takedown filtering, banned-author checks, per-video privacy,
 * and whole-account privacy while tolerating older database schemas.
 */
export async function fetchVideoById(rawId: string): Promise<FetchVideoByIdResult> {
  const id = rawId.trim();
  if (!id) return { video: null, privateLocked: false };

  type SingleQuery = PromiseLike<{
    data: unknown[] | null;
    error: { message?: string; details?: string } | null;
  }>;

  const runQuery = (select: string, filterHidden: boolean): SingleQuery => {
    let query = untypedDb.from("videos").select(select).eq("id", id);
    if (filterHidden) {
      query = query.eq("hidden", false).is("hidden_at", null);
    }
    return query.limit(1) as unknown as SingleQuery;
  };

  const withSound =
    "id, user_id, username, caption, video_url, likes_count, comments_count, shares_count, views_count, reposts_count, created_at, sound_id, sound_name, is_tiktok, tiktok_id, tiktok_author, source_provider, source_url, has_external_watermark, original_source, is_paid, price_cents, is_mature, is_private, hidden, hidden_at, sounds!videos_sound_id_fkey(id, original_video_id, audio_url, title, creator_username, uses_count)";
  const withoutSound =
    "id, user_id, username, caption, video_url, likes_count, comments_count, shares_count, views_count, reposts_count, created_at, sound_id, sound_name, is_tiktok, tiktok_id, tiktok_author, source_provider, source_url, has_external_watermark, original_source, is_paid, price_cents, is_mature, is_private, hidden, hidden_at";
  const withoutPrivate =
    "id, user_id, username, caption, video_url, likes_count, comments_count, shares_count, views_count, reposts_count, created_at, sound_id, sound_name, is_tiktok, tiktok_id, tiktok_author, is_paid, price_cents, is_mature, hidden, hidden_at";
  const withoutViews =
    "id, user_id, username, caption, video_url, likes_count, comments_count, shares_count, reposts_count, created_at, sound_id, is_tiktok, tiktok_id, tiktok_author, is_paid, price_cents, is_mature, is_private, hidden, hidden_at";
  const legacyColumns =
    "id, username, caption, video_url, likes_count, comments_count, shares_count, reposts_count, created_at, sound_id, is_mature";
  const ancientColumns =
    "id, username, caption, video_url, likes_count, comments_count, shares_count, reposts_count, created_at, sound_id";

  type RawSingleRow = Omit<Video, "reposts" | "sound"> & {
    sounds?: SoundSummary | SoundSummary[] | null;
  };

  let filterHidden = true;
  let res = await runQuery(withSound, filterHidden);

  if (
    res.error &&
    /sound_name|source_provider|source_url|has_external_watermark|original_source/i.test(
      res.error.message ?? "",
    )
  ) {
    const compat = withSound
      .replace(", sound_name", "")
      .replace(", source_provider", "")
      .replace(", source_url", "")
      .replace(", has_external_watermark", "")
      .replace(", original_source", "");
    res = await runQuery(compat, filterHidden);
  }

  if (res.error) {
    const plain = withoutSound
      .replace(", sound_name", "")
      .replace(", source_provider", "")
      .replace(", source_url", "")
      .replace(", has_external_watermark", "")
      .replace(", original_source", "");
    res = await runQuery(plain, filterHidden);
  }

  if (res.error && missingPrivateColumn(res.error)) {
    res = await runQuery(withoutPrivate.replace(", sound_name", ""), filterHidden);
  }

  if (res.error && /views_count/i.test(res.error.message ?? "")) {
    res = await runQuery(withoutViews, filterHidden);
  }

  if (
    res.error &&
    /is_tiktok|tiktok_id|tiktok_author|is_paid|price_cents|is_mature|hidden/i.test(
      res.error.message ?? "",
    )
  ) {
    if (/hidden/i.test(res.error.message ?? "")) filterHidden = false;
    res = await runQuery(legacyColumns, filterHidden);
  }

  if (res.error && /is_mature/i.test(res.error.message ?? "")) {
    res = await runQuery(ancientColumns, false);
  }

  if (res.error) throw res.error;

  const rows = (res.data ?? []) as unknown as RawSingleRow[];
  const row = rows[0];
  if (!row) return { video: null, privateLocked: false };
  if (row.hidden === true || Boolean(row.hidden_at)) {
    return { video: null, privateLocked: false };
  }
  const hasPlayableUrl =
    (row.is_tiktok && row.tiktok_id) ||
    (typeof row.video_url === "string" && row.video_url.trim().length > 0);
  if (!hasPlayableUrl) {
    return { video: null, privateLocked: false };
  }

  let banned = new Set<string>();
  try {
    banned = await loadBannedHandles();
  } catch {
    banned = new Set<string>();
  }
  if (isBannedAuthor(banned, row.username)) {
    return { video: null, privateLocked: false };
  }

  const video: Video = {
    ...row,
    reposts: row.reposts_count ?? 0,
    sound: Array.isArray(row.sounds) ? (row.sounds[0] ?? null) : (row.sounds ?? null),
  };

  const viewerId = await currentViewerId();
  const nonPrivate = await filterPrivateVideos([video], viewerId);
  if (nonPrivate.length === 0) {
    return { video: null, privateLocked: true };
  }

  const [ownerLocked, accountVisible] = await Promise.all([
    isVideoOwnerPrivateAndLocked(video.id, viewerId, "videos"),
    filterVideosForPrivacy([video]),
  ]);
  if (ownerLocked || accountVisible.length === 0) {
    return { video: null, privateLocked: true };
  }

  if (!(video.is_tiktok && video.tiktok_id)) {
    void prewarmVideoUrls([video.video_url]);
  }

  return { video, privateLocked: false };
}

export type UploadedShortVideosOptions = {
  search?: string;
  limit?: number;
  offset?: number;
  viewerId?: string | null;
};

export type UploadedShortVideosPage = {
  videos: Video[];
  nextOffset: number;
  hasMore: boolean;
};

/**
 * True when a `videos` row is a user-uploaded short-form video (not a
 * synced TikTok embed, external provider clip like Pexels, still photo, or
 * hidden/taken-down row).
 */
export function isUploadedShortVideo(
  video: Pick<
    Video,
    "video_url" | "is_tiktok" | "tiktok_id" | "source_provider" | "hidden" | "hidden_at"
  >,
): boolean {
  if (video.hidden === true || Boolean(video.hidden_at)) return false;
  if (video.is_tiktok === true || Boolean(video.tiktok_id)) return false;
  const provider = (video.source_provider ?? "").trim().toLowerCase();
  if (provider && provider !== "coolerup") return false;
  if (typeof video.video_url !== "string" || !video.video_url.trim()) return false;
  if (isImageUrl(video.video_url)) return false;
  return true;
}

/**
 * Paginated list of uploaded short-form videos for the Videos > Shorts tab.
 *
 * Uses the same privacy, hidden-content, banned-author, and schema-fallback
 * protections as `fetchVideos` and `listFullVideos`.
 */
export async function listUploadedShortVideos(
  opts: UploadedShortVideosOptions = {},
): Promise<UploadedShortVideosPage> {
  const limit = Math.max(1, Math.min(50, opts.limit ?? 12));
  const viewerId = opts.viewerId === undefined ? await currentViewerId() : opts.viewerId;
  const rawSearch = (opts.search ?? "").trim();
  const safeSearch = rawSearch
    .replace(/^[#@]+/, "")
    .replace(/[%_,()\\'"]/g, " ")
    .trim();
  if (rawSearch && !safeSearch) {
    return { videos: [], nextOffset: Math.max(0, opts.offset ?? 0), hasMore: false };
  }

  const withSound =
    "id, user_id, username, caption, video_url, likes_count, comments_count, shares_count, views_count, reposts_count, created_at, sound_id, sound_name, is_tiktok, tiktok_id, tiktok_author, source_provider, source_url, has_external_watermark, original_source, is_paid, price_cents, is_mature, is_private, hidden, hidden_at, sounds!videos_sound_id_fkey(id, original_video_id, audio_url, title, creator_username, uses_count)";
  const withoutSound =
    "id, user_id, username, caption, video_url, likes_count, comments_count, shares_count, views_count, reposts_count, created_at, sound_id, sound_name, is_tiktok, tiktok_id, tiktok_author, source_provider, source_url, has_external_watermark, original_source, is_paid, price_cents, is_mature, is_private, hidden, hidden_at";
  const withoutPrivate =
    "id, user_id, username, caption, video_url, likes_count, comments_count, shares_count, views_count, reposts_count, created_at, sound_id, is_tiktok, tiktok_id, tiktok_author, is_paid, price_cents, is_mature, hidden, hidden_at";
  const withoutViews =
    "id, user_id, username, caption, video_url, likes_count, comments_count, shares_count, reposts_count, created_at, sound_id, is_tiktok, tiktok_id, tiktok_author, is_paid, price_cents, is_mature, is_private, hidden, hidden_at";
  const legacyColumns =
    "id, username, caption, video_url, likes_count, comments_count, shares_count, reposts_count, created_at, sound_id, is_mature";

  type RawRow = Omit<Video, "reposts" | "sound"> & {
    sounds?: SoundSummary | SoundSummary[] | null;
  };
  type QueryResp = PromiseLike<{
    data: unknown[] | null;
    error: { message?: string; details?: string } | null;
  }>;

  let filterPrivacy = true;
  let filterTiktok = true;
  let filterProvider = true;

  const runSelect = async (
    select: string,
    from: number,
    to: number,
  ): Promise<{ data: RawRow[]; error: { message?: string; details?: string } | null }> => {
    let query = untypedDb.from("videos").select(select).eq("hidden", false).is("hidden_at", null);
    if (filterPrivacy) query = applyPrivacyFilter(query, viewerId);
    if (filterTiktok && typeof (query as { or?: unknown }).or === "function") {
      query = query.or("is_tiktok.eq.false,is_tiktok.is.null");
    }
    if (filterProvider && typeof (query as { or?: unknown }).or === "function") {
      query = query.or("source_provider.is.null,source_provider.eq.coolerup");
    }
    if (safeSearch && typeof (query as { or?: unknown }).or === "function") {
      query = query.or(`caption.ilike.%${safeSearch}%,username.ilike.%${safeSearch}%`);
    }
    const resp = await (query
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, to) as unknown as QueryResp);
    return { data: (resp.data ?? []) as RawRow[], error: resp.error };
  };

  let banned: Set<string> = new Set();
  try {
    banned = await loadBannedHandles();
  } catch {
    banned = new Set();
  }

  let cursor = Math.max(0, opts.offset ?? 0);
  const batchSize = Math.max(limit * 2, 24);
  const collected: Video[] = [];
  let hasMore = false;

  for (let round = 0; round < 4 && collected.length < limit; round += 1) {
    let res = await runSelect(withSound, cursor, cursor + batchSize - 1);
    if (
      res.error &&
      /sound_name|source_provider|source_url|has_external_watermark|original_source/i.test(
        res.error.message ?? "",
      )
    ) {
      if (/source_provider/i.test(res.error.message ?? "")) filterProvider = false;
      const compat = withSound
        .replace(", sound_name", "")
        .replace(", source_provider", "")
        .replace(", source_url", "")
        .replace(", has_external_watermark", "")
        .replace(", original_source", "");
      res = await runSelect(compat, cursor, cursor + batchSize - 1);
    }
    if (res.error) {
      const plain = withoutSound
        .replace(", sound_name", "")
        .replace(", source_provider", "")
        .replace(", source_url", "")
        .replace(", has_external_watermark", "")
        .replace(", original_source", "");
      if (/source_provider/i.test(res.error.message ?? "")) filterProvider = false;
      res = await runSelect(plain, cursor, cursor + batchSize - 1);
    }
    if (res.error && missingPrivateColumn(res.error)) {
      filterPrivacy = false;
      res = await runSelect(withoutPrivate, cursor, cursor + batchSize - 1);
    }
    if (res.error && /views_count/i.test(res.error.message ?? "")) {
      res = await runSelect(withoutViews, cursor, cursor + batchSize - 1);
    }
    if (
      res.error &&
      /is_tiktok|tiktok_id|tiktok_author|is_paid|price_cents|is_mature|hidden/i.test(
        res.error.message ?? "",
      )
    ) {
      filterTiktok = false;
      filterProvider = false;
      res = await runSelect(legacyColumns, cursor, cursor + batchSize - 1);
    }
    if (res.error) throw res.error;

    const rawRows = res.data;
    cursor += rawRows.length;
    hasMore = rawRows.length === batchSize;

    const mapped = rawRows
      .filter((row) => isUploadedShortVideo(row))
      .filter((row) => !isBannedAuthor(banned, row.username))
      .map((row) => ({
        ...row,
        reposts: row.reposts_count ?? 0,
        sound: Array.isArray(row.sounds) ? (row.sounds[0] ?? null) : (row.sounds ?? null),
      })) as Video[];

    const nonPrivate = await filterPrivateVideos(mapped, viewerId);
    const visible = await filterVideosForPrivacy(nonPrivate);
    collected.push(...visible);

    if (!hasMore) break;
  }

  void prewarmVideoUrls(collected.map((v) => v.video_url).slice(0, 10));

  return {
    videos: collected,
    nextOffset: cursor,
    hasMore,
  };
}

/**
 * Fresh engagement counters for a set of videos.
 *
 * Offline-saved videos keep a snapshot of the row they were saved from, so
 * their like/repost counts freeze at save time. The saved tab uses this to
 * reconcile those snapshots with the live numbers.
 */
export async function fetchVideoCounts(ids: string[]) {
  const unique = [...new Set(ids)].filter(Boolean);
  const counts = new Map<
    string,
    {
      likes_count: number;
      comments_count: number;
      shares_count: number;
      reposts_count: number;
      views_count: number;
    }
  >();
  if (unique.length === 0) return counts;
  type VideoCountRow = {
    id: string;
    likes_count: number | null;
    comments_count: number | null;
    shares_count: number | null;
    reposts_count: number | null;
    views_count?: number | null;
  };
  const primary = await untypedDb
    .from("videos")
    .select("id, likes_count, comments_count, shares_count, reposts_count, views_count")
    .in("id", unique);
  let rows = (primary.data ?? []) as unknown as VideoCountRow[];
  if (primary.error) {
    const retry = await untypedDb
      .from("videos")
      .select("id, likes_count, comments_count, shares_count, reposts_count")
      .in("id", unique);
    rows = (retry.data ?? []) as unknown as VideoCountRow[];
  }
  for (const row of rows) {
    counts.set(row.id, {
      likes_count: row.likes_count ?? 0,
      comments_count: row.comments_count ?? 0,
      shares_count: row.shares_count ?? 0,
      reposts_count: row.reposts_count ?? 0,
      views_count: row.views_count ?? 0,
    });
  }
  return counts;
}

export async function fetchMyLikes() {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return new Set<string>();
  // Page through every like. Supabase caps a single response at ~1000 rows, so
  // an unpaged select silently dropped a heavy liker's older likes — which made
  // those videos look unliked and then fail with a duplicate-key error on tap.
  const PAGE = 1000;
  const ids = new Set<string>();
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("likes")
      .select("video_id")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .order("video_id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) break;
    const rows = (data ?? []) as { video_id: string }[];
    for (const row of rows) ids.add(row.video_id);
    if (rows.length < PAGE) break;
  }
  return ids;
}

/**
 * Videos a user has liked, most recently liked first (the profile Liked tab).
 *
 * `likes` has a single FK to `videos`, so the embed is unambiguous. Rows whose
 * video was deleted are skipped instead of leaving holes in the grid.
 */
export async function fetchLikedVideos(userId: string, limit?: number): Promise<Video[]> {
  // Paged with `.range()` so a heavy liker isn't truncated at the 1000 row
  // response cap. Pass `limit` only when you genuinely want a short list.
  const PAGE = 500;
  const cap = limit ?? Infinity;
  const out: Video[] = [];
  for (let from = 0; out.length < cap; from += PAGE) {
    const size = Math.min(PAGE, cap - out.length);
    const { data, error } = await supabase
      .from("likes")
      .select("created_at, videos(*)")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .range(from, from + size - 1);
    if (error) throw error;
    const batch = ((data ?? []) as unknown as { videos: Video | null }[]).filter(
      (row) => !!row.videos,
    );
    out.push(
      ...batch.map((row) => ({
        ...(row.videos as Video),
        reposts: row.videos?.reposts_count ?? 0,
      })),
    );
    if ((data ?? []).length < size) break;
  }
  return out;
}

/** How many videos a user has liked (cheap head count for the tab label). */
export async function fetchLikedCount(userId: string): Promise<number> {
  const { count, error } = await supabase
    .from("likes")
    .select("video_id", { count: "exact", head: true })
    .eq("user_id", userId);
  if (error) return 0;
  return count ?? 0;
}

/** Bytes read from each end of a file when fingerprinting it. */
const FINGERPRINT_SLICE_BYTES = 512 * 1024;

/** Fast 32-bit FNV-1a. Used only when Web Crypto is unavailable. */
function fnv32(bytes: Uint8Array, seed: number): string {
  let hash = seed >>> 0;
  for (let i = 0; i < bytes.length; i += 1) {
    hash ^= bytes[i]!;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/** Read a blob slice as bytes, across browsers and older WebViews. */
async function readSlice(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === "function") {
    return new Uint8Array(await blob.arrayBuffer());
  }
  if (typeof FileReader !== "undefined") {
    return await new Promise<Uint8Array>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
      reader.onerror = () => reject(reader.error ?? new Error("read failed"));
      reader.readAsArrayBuffer(blob);
    });
  }
  return new Uint8Array(await new Response(blob).arrayBuffer());
}

/**
 * A stable fingerprint of a media file.
 *
 * Auto Ban uses this to kill re-uploads: once a file has been removed for any
 * reason, the database hides any new upload with the same fingerprint, with no
 * scan and no API key. Hashing the whole file would stall a 1 GB upload in the
 * browser, so this hashes the first and last 512 KB plus the exact byte length.
 * A re-upload or a remux keeps all three; an unrelated video never collides.
 *
 * SHA-256 is used whenever Web Crypto is available (every HTTPS browser). The
 * pure-JS fallback keeps the feature working in non-secure contexts and test
 * runners, where `crypto.subtle` is undefined.
 */
export async function fileFingerprint(file: Blob): Promise<string | null> {
  try {
    if (!file.size) return null;

    const headLength = Math.min(FINGERPRINT_SLICE_BYTES, file.size);
    const tailLength = Math.min(FINGERPRINT_SLICE_BYTES, file.size);
    const head = await readSlice(file.slice(0, headLength));
    const tail = await readSlice(file.slice(Math.max(0, file.size - tailLength)));

    // The size goes into the digest too, so two files that only share a header
    // and a footer cannot collide.
    const buffer = new Uint8Array(head.length + tail.length + 8);
    buffer.set(head, 0);
    buffer.set(tail, head.length);
    new DataView(buffer.buffer).setFloat64(head.length + tail.length, file.size);

    if (globalThis.crypto?.subtle) {
      const digest = await globalThis.crypto.subtle.digest("SHA-256", buffer);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    }

    // 4 independent 32-bit lanes = a 128-bit fingerprint.
    return [
      fnv32(buffer, 0x811c9dc5),
      fnv32(buffer, 0x01000193),
      fnv32(buffer, 0x7fffffff),
      fnv32(buffer, 0x9e3779b9),
    ].join("");
  } catch {
    return null;
  }
}

/**
 * Persist an uploaded video/photo. Returns the new video id.
 *
 * `soundId` attaches a borrowed original sound ("Use this sound"). Every video
 * also gets its own original-sound row via `create_sound_from_video`.
 */
export async function uploadVideo(
  file: File,
  username: string,
  caption: string,
  song?: Song | null,
  full = false,
  soundId?: string | null,
  paid?: { isPaid: boolean; priceCents: number | null } | null,
  /** Creator-marked 18+ video. OFF by default. */
  mature = false,
  /** Creator-marked Coolerup Kids video. OFF by default. */
  kids?: { kidSafe: boolean; kidAgeGroup?: "all" | "younger" | "older" | "tween" } | null,
  /**
   * Private post: only the creator can see it. OFF by default, so every
   * existing caller keeps posting publicly.
   */
  isPrivate = false,
  /** Explicit sound name (e.g. chosenSound.title) to store in `videos.sound_name`. */
  soundTitle?: string | null,
  /**
   * Optional trusted provenance for imports; ordinary uploads inspect the file.
   */
  source?: VideoSourceChoice | null,
): Promise<string | null> {
  const isVideo =
    file.type.startsWith("video/") ||
    (!file.type.startsWith("image/") && /\.(mp4|mov|m4v|webm|ogg|mkv|3gp)$/i.test(file.name));
  // Fail before the bytes leave the device. The `videos` bucket caps objects at
  // 1 GiB (see 20261122000000_videos_bucket_size_limit.sql); without this guard
  // the browser streams the whole file and only then gets a 413, which surfaced
  // as the useless "Upload failed. Try again."
  if (file.size > MAX_FEED_UPLOAD_BYTES) {
    throw new Error(
      `That file is ${(file.size / (1024 * 1024)).toFixed(0)} MB. The limit is ${MAX_FEED_UPLOAD_MB} MB.`,
    );
  }
  if (file.size === 0) {
    throw new Error("That file is empty. Pick another one.");
  }
  const detectedSource = isVideo ? (source ?? (await detectUploadVideoSource(file))) : "coolerup";
  const sourceColumns = detectedSource
    ? videoSourceColumns(detectedSource)
    : { has_external_watermark: null, original_source: null };
  const ext = file.name.split(".").pop() || "mp4";
  const {
    data: { user: uploader },
  } = await supabase.auth.getUser();
  if (!uploader) throw new Error("Sign in to upload");
  const path = `${uploader.id}/${safeRandomUUID()}.${ext}`;
  const { error: upErr } = await supabase.storage
    .from("videos")
    .upload(path, file, { contentType: file.type });
  if (upErr) throw upErr;
  // The upload is the 1080p rendition. Lower qualities reuse it until the
  // transcode-video Edge Function exists, so the selector works today.
  const renditions = isVideo ? await createQualityVersions(STORAGE_PREFIX + path) : null;

  // Fingerprint before the row is written: the database uses it to hide a
  // re-upload of a file that was already removed.
  const fingerprint = await fileFingerprint(file);

  const { isKidsTextSafe } = await import("./kidsMode");
  const allowKidSafe = Boolean(
    isVideo && kids?.kidSafe && !mature && !paid?.isPaid && isKidsTextSafe(caption, username),
  );
  const kidAgeGroup = kids?.kidAgeGroup ?? "all";
  const chosenTitle = soundTitle ?? getCachedSound(soundId)?.title ?? null;
  const resolvedSong = file.type.startsWith("image/") && !soundId ? song : null;
  const soundName =
    chosenTitle || resolvedSong || !soundId
      ? resolveVideoSoundName({
          chosenSoundTitle: chosenTitle,
          song: resolvedSong,
          username,
        })
      : null;

  // Paid videos / mature / smart watermark / kids / sound_name flags add optional columns. If this
  // database hasn't run a migration yet, drop only the missing optional columns rather
  // than stripping unrelated flags or failing the upload.
  const extraRow: Record<string, unknown> = {
    ...paidColumns(paid?.isPaid ?? false, paid?.priceCents ?? null),
    ...(mature ? { is_mature: true } : {}),
    ...(allowKidSafe ? { kid_safe: true, kid_age_group: kidAgeGroup } : {}),
    ...(isPrivate ? { is_private: true } : {}),
    ...(fingerprint ? { content_hash: fingerprint } : {}),
    ...(soundName ? { sound_name: soundName } : {}),
  };
  let kidsColumnsDropped = false;
  const insertVideo = (extra: Record<string, unknown>, includeKidsSelect: boolean) =>
    supabase
      .from("videos")
      .insert({
        // Without user_id the row has no owner: the "owners read own videos"
        // policy can never match it, so the uploader can't see their own video
        // and nobody else can either.
        user_id: uploader.id,
        username,
        caption:
          withSong(caption, file.type.startsWith("image/") && !soundId ? song : null) +
          (full && isVideo ? "[[full]]" : ""),
        video_url: STORAGE_PREFIX + path,
        sound_id: soundId ?? null,
        ...(renditions ? qualityColumns(renditions) : {}),
        ...extra,
        // Always last and never dropped by the retries below: the source is
        // saved in the same write as the video, or the post fails.
        ...sourceColumns,
      })
      .select(includeKidsSelect ? "id, kid_safe" : "id")
      .single();

  const currentExtra = { ...extraRow };
  let { data, error } = await insertVideo(currentExtra, allowKidSafe);
  for (let attempt = 0; attempt < 6 && error; attempt += 1) {
    const errText = `${error.message ?? ""} ${error.details ?? ""}`;
    let changed = false;
    if (
      /kid_safe|kid_age_group/i.test(errText) &&
      ("kid_safe" in currentExtra || "kid_age_group" in currentExtra || !kidsColumnsDropped)
    ) {
      delete currentExtra["kid_safe"];
      delete currentExtra["kid_age_group"];
      kidsColumnsDropped = true;
      changed = true;
    }
    if (
      /is_paid|price_cents/i.test(errText) &&
      ("is_paid" in currentExtra || "price_cents" in currentExtra)
    ) {
      delete currentExtra["is_paid"];
      delete currentExtra["price_cents"];
      changed = true;
    }
    if (/is_mature/i.test(errText) && "is_mature" in currentExtra) {
      delete currentExtra["is_mature"];
      changed = true;
    }
    if (/content_hash/i.test(errText) && "content_hash" in currentExtra) {
      delete currentExtra["content_hash"];
      changed = true;
    }
    if (/is_private/i.test(errText) && "is_private" in currentExtra) {
      delete currentExtra["is_private"];
      changed = true;
    }
    if (/sound_name/i.test(errText) && "sound_name" in currentExtra) {
      delete currentExtra["sound_name"];
      changed = true;
    }
    if (!changed) break;
    ({ data, error } = await insertVideo(currentExtra, allowKidSafe && !kidsColumnsDropped));
  }
  if (error) throw error;
  const savedRow = data as { id?: string; kid_safe?: boolean | null } | null;
  if (allowKidSafe && (kidsColumnsDropped || savedRow?.kid_safe === false)) {
    toast.error(
      "Posted to main feed, but could not add to Coolerup Kids (run the Kids SQL update or check safety rules).",
    );
  }
  const id = savedRow?.id ?? null;
  if (id && isVideo) await ensureOriginalSound(id);
  if (id) void kickMediaScan(id);
  return id;
}

export async function uploadRecording(
  blob: Blob,
  username: string,
  caption: string,
  soundId?: string | null,
  soundBaked = false,
  kids?: { kidSafe: boolean; kidAgeGroup?: "all" | "younger" | "older" | "tween" } | null,
  soundTitle?: string | null,
): Promise<string | null> {
  if (blob.size === 0) {
    throw new Error("That recording is empty. Try recording again.");
  }
  if (blob.size > MAX_FEED_UPLOAD_BYTES) {
    throw new Error(
      `That recording is ${(blob.size / (1024 * 1024)).toFixed(0)} MB. The limit is ${MAX_FEED_UPLOAD_MB} MB.`,
    );
  }
  const contentType = blob.type || "video/webm";
  const ext = contentType.includes("mp4") ? "mp4" : "webm";
  const {
    data: { user: recorder },
  } = await supabase.auth.getUser();
  if (!recorder) throw new Error("Sign in to upload");
  const path = `${recorder.id}/recorded-${Date.now()}.${ext}`;
  const { error: upErr } = await supabase.storage
    .from("videos")
    .upload(path, blob, { contentType });
  if (upErr) throw upErr;

  const { isKidsTextSafe } = await import("./kidsMode");
  const allowKidSafe = Boolean(kids?.kidSafe && isKidsTextSafe(caption, username));
  const kidAgeGroup = kids?.kidAgeGroup ?? "all";
  const fingerprint = await fileFingerprint(blob);
  const chosenTitle = soundTitle ?? getCachedSound(soundId)?.title ?? null;
  const soundName =
    chosenTitle || !soundId
      ? resolveVideoSoundName({
          chosenSoundTitle: chosenTitle,
          username,
        })
      : null;

  const baseRow = {
    // Same as uploadVideo: the row needs an owner or it is unreadable.
    user_id: recorder.id,
    username,
    caption: `${caption}${soundBaked ? "[[baked]]" : ""}`,
    video_url: STORAGE_PREFIX + path,
    sound_id: soundId ?? null,
    ...qualityColumns(await createQualityVersions(STORAGE_PREFIX + path)),
    // Recorded with the Coolerup camera: saved with the video, never dropped.
    ...videoSourceColumns("coolerup"),
  };

  let kidsColumnsDropped = false;
  const extra: Record<string, unknown> = {
    ...(allowKidSafe ? { kid_safe: true, kid_age_group: kidAgeGroup } : {}),
    ...(fingerprint ? { content_hash: fingerprint } : {}),
    ...(soundName ? { sound_name: soundName } : {}),
  };
  let { data, error } = await supabase
    .from("videos")
    .insert({ ...baseRow, ...extra })
    .select(allowKidSafe ? "id, kid_safe" : "id")
    .single();
  for (let attempt = 0; attempt < 5 && error; attempt += 1) {
    const errText = `${error.message ?? ""} ${error.details ?? ""}`;
    let changed = false;
    if (
      /kid_safe|kid_age_group/i.test(errText) &&
      (allowKidSafe || !kidsColumnsDropped) &&
      "kid_safe" in extra
    ) {
      delete extra["kid_safe"];
      delete extra["kid_age_group"];
      kidsColumnsDropped = true;
      changed = true;
    }
    if (/content_hash/i.test(errText) && "content_hash" in extra) {
      delete extra["content_hash"];
      changed = true;
    }
    if (/sound_name/i.test(errText) && "sound_name" in extra) {
      delete extra["sound_name"];
      changed = true;
    }
    if (!changed) break;
    ({ data, error } = await supabase
      .from("videos")
      .insert({ ...baseRow, ...extra })
      .select(!kidsColumnsDropped && allowKidSafe ? "id, kid_safe" : "id")
      .single());
  }
  if (error) throw error;
  const savedRow = data as { id?: string; kid_safe?: boolean | null } | null;
  if (allowKidSafe && (kidsColumnsDropped || savedRow?.kid_safe === false)) {
    toast.error(
      "Posted to main feed, but could not add to Coolerup Kids (run the Kids SQL update or check safety rules).",
    );
  }
  const id = savedRow?.id ?? null;
  if (id) await ensureOriginalSound(id);
  if (id) void kickMediaScan(id);
  return id;
}

/** Ask the database to create this video's own "Original sound" row. */
async function ensureOriginalSound(videoId: string) {
  try {
    await supabase.rpc("create_sound_from_video", { _video_id: videoId });
  } catch {
    // Non-fatal: the INSERT trigger also creates the sound.
  }
}

/** TikTok-style compact counter: 999, 1.2K, 45K, 1.1M. */
export function formatCount(n: number) {
  const safe = Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
  if (safe >= 1_000_000) return `${(safe / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (safe >= 1_000) return `${(safe / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(safe);
}

const POSTED_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

/**
 * TikTok-style posted timestamp from `videos.created_at`:
 * Just now (<1m), 5m ago, 2h ago, 1d ago, 1w ago, Jan 12 / Dec 1 (>1 month).
 */
export function formatPostedTime(
  iso: string | null | undefined,
  nowMs: number = Date.now(),
): string {
  if (!iso) return "";
  const thenDate = new Date(iso);
  const thenMs = thenDate.getTime();
  if (Number.isNaN(thenMs)) return "";

  const diffMs = Math.max(0, nowMs - thenMs);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  const week = 7 * day;
  const month = 30 * day;

  if (diffMs < minute) return "Just now";
  if (diffMs < hour) return `${Math.floor(diffMs / minute)}m ago`;
  if (diffMs < day) return `${Math.floor(diffMs / hour)}h ago`;
  if (diffMs < week) return `${Math.floor(diffMs / day)}d ago`;
  if (diffMs < month) return `${Math.floor(diffMs / week)}w ago`;

  const m = POSTED_MONTHS[thenDate.getMonth()];
  return `${m} ${thenDate.getDate()}`;
}

export async function setVideoSaved(videoId: string, on: boolean) {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;
  if (on) await supabase.from("saved_videos").insert({ user_id: user.id, video_id: videoId });
  else await supabase.from("saved_videos").delete().eq("user_id", user.id).eq("video_id", videoId);
  // Offline Mode mirrors likes/saves; let the watcher pick this one up.
  requestOfflineSync();
}

export async function fetchSavedVideos(userId: string, limit?: number) {
  // Paged, so a large vault isn't cut off at 1000 rows. `limit` lets Offline
  // Mode stop after the handful of videos it can actually store.
  const PAGE = 500;
  const cap = limit ?? Infinity;
  const out: Video[] = [];
  for (let from = 0; out.length < cap; from += PAGE) {
    const size = Math.min(PAGE, cap - out.length);
    const { data } = await supabase
      .from("saved_videos")
      .select("created_at, videos(*)")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .range(from, from + size - 1);
    const batch = ((data ?? []) as unknown as { videos: Video | null }[])
      .map((r) => r.videos)
      .filter((v): v is Video => !!v);
    out.push(...batch);
    if ((data ?? []).length < size) break;
  }
  return out;
}

/** Videos a user has reposted, newest repost first (for the profile Reposts tab). */
export async function fetchRepostedVideos(userId: string) {
  // Paged, so a prolific reposter isn't truncated at 1000 rows.
  const PAGE = 500;
  const out: Video[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data } = await supabase
      .from("reposts")
      .select("created_at, videos(*)")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .range(from, from + PAGE - 1);
    const batch = ((data ?? []) as unknown as { videos: Video | null }[])
      .map((r) => r.videos)
      .filter((v): v is Video => !!v)
      .map((v) => ({ ...v, reposts: v.reposts_count ?? 0 }));
    out.push(...batch);
    if ((data ?? []).length < PAGE) break;
  }
  return out;
}

/** Reposts made by the people a user follows, for the Following feed. */
export async function fetchRepostsByHandles(handles: string[]) {
  if (handles.length === 0) return [] as Video[];
  const { data: profiles } = await supabase
    .from("profiles")
    .select("id, handle")
    .in("handle", handles);
  const profileRows = (profiles ?? []) as { id: string; handle: string | null }[];
  const ids = profileRows.map((p) => p.id);
  if (ids.length === 0) return [] as Video[];
  const handleById = new Map(profileRows.map((p) => [p.id, p.handle ?? ""]));
  const { data } = await supabase
    .from("reposts")
    .select("created_at, user_id, videos(*)")
    .in("user_id", ids)
    .order("created_at", { ascending: false })
    .limit(50);
  const videoRows = ((data ?? []) as unknown as { user_id: string; videos: Video | null }[]).map(
    (r): Video | null =>
      r.videos
        ? {
            ...r.videos,
            reposts: r.videos.reposts_count ?? 0,
            reposted_by: handleById.get(r.user_id) ?? null,
          }
        : null,
  );
  return filterVideosForPrivacy(videoRows.filter((v): v is Video => v !== null));
}

/** Recent public/accessible videos posted by the given handles (e.g. mutual friends). */
export async function fetchVideosByHandles(handles: string[]): Promise<Video[]> {
  const clean = Array.from(new Set(handles.map((h) => h.trim()).filter(Boolean)));
  if (clean.length === 0) return [];
  const viewerId = await currentViewerId();
  return fetchVideoRows({ kind: "handles", handles: clean, viewerId });
}

export async function deleteVideo(video: Video) {
  const { error } = await supabase.from("videos").delete().eq("id", video.id);
  if (error) throw error;
  if (video.video_url.startsWith(STORAGE_PREFIX)) {
    await supabase.storage.from("videos").remove([video.video_url.slice(STORAGE_PREFIX.length)]);
  }
}

/**
 * Rebuild a caption after an edit, keeping the hidden metadata tags that the
 * feed relies on (borrowed song, baked-in audio, full-video marker).
 *
 * Editing a caption must never silently detach a video from its sound or flip a
 * full video back into the Shorts pool, so those tags are carried over from the
 * original row rather than being retyped by the user.
 */
export function rebuildCaption(
  text: string,
  original: string,
  opts?: { song?: Song | null; dropSong?: boolean },
): string {
  const { song, baked, full } = parseCaption(original);
  const nextSong = opts?.dropSong ? null : opts?.song !== undefined ? opts.song : song;
  let next = withSong(text.trim(), nextSong);
  if (baked) next += "[[baked]]";
  if (full) next += "[[full]]";
  return next;
}

/** Every field the post form can set, and therefore the editor can change. */
export type VideoEditPatch = {
  caption?: string;
  username?: string;
  /** Borrowed sound for a video; null = the clip's own original audio. */
  sound_id?: string | null;
  /** Canonical sound name persisted on the video row. */
  sound_name?: string | null;
  is_paid?: boolean;
  price_cents?: number | null;
  kid_safe?: boolean;
  kid_age_group?: string;
  /** Private switch. Omitted means "leave it as it is". */
  is_private?: boolean;
};

type PaidEditColumns = { is_paid?: boolean; price_cents?: number | null };
type KidsEditColumns = { kid_safe?: boolean; kid_age_group?: string };

/** Only the columns that actually exist in this database get sent. */
function paidEditColumns(patch: VideoEditPatch): PaidEditColumns {
  const cols: PaidEditColumns = {};
  if (patch.is_paid !== undefined) cols.is_paid = patch.is_paid;
  if (patch.price_cents !== undefined) cols.price_cents = patch.price_cents;
  return cols;
}

function kidsEditColumns(patch: VideoEditPatch): KidsEditColumns {
  const cols: KidsEditColumns = {};
  if (patch.kid_safe !== undefined) cols.kid_safe = patch.kid_safe;
  if (patch.kid_age_group !== undefined) cols.kid_age_group = patch.kid_age_group;
  return cols;
}

type PrivateEditColumns = { is_private?: boolean };

/** Only sent when the editor actually flipped the Private switch. */
function privateEditColumns(patch: VideoEditPatch): PrivateEditColumns {
  const cols: PrivateEditColumns = {};
  if (patch.is_private !== undefined) cols.is_private = patch.is_private;
  return cols;
}

/**
 * Apply an edit to a video the signed-in user owns.
 *
 * Mirrors `uploadVideo`: the same columns the post form writes are the ones the
 * editor can change. If this database predates optional migrations, missing
 * optional columns are dropped cleanly so edits still land.
 */
export async function updateVideoDetails(videoId: string, patch: VideoEditPatch): Promise<void> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Sign in to edit");

  const base: { caption?: string; username?: string; sound_id?: string | null } = {};
  if (patch.caption !== undefined) base.caption = patch.caption;
  if (patch.username !== undefined) base.username = patch.username;
  if (patch.sound_id !== undefined) base.sound_id = patch.sound_id;

  const currentExtra: Record<string, unknown> = {
    ...paidEditColumns(patch),
    ...kidsEditColumns(patch),
    ...privateEditColumns(patch),
    ...(patch.sound_name !== undefined ? { sound_name: patch.sound_name } : {}),
  };
  let kidsColumnsDropped = false;

  const write = (extra: Record<string, unknown>, includeKidsSelect: boolean) =>
    supabase
      .from("videos")
      .update({ ...base, ...extra })
      .eq("id", videoId)
      .eq("user_id", user.id)
      .select(includeKidsSelect ? "id, kid_safe" : "id")
      .maybeSingle();

  let { data, error } = await write(currentExtra, patch.kid_safe !== undefined);
  for (let attempt = 0; attempt < 4 && error; attempt += 1) {
    const errText = `${error.message ?? ""} ${error.details ?? ""}`;
    let changed = false;
    if (
      /kid_safe|kid_age_group/i.test(errText) &&
      ("kid_safe" in currentExtra || "kid_age_group" in currentExtra || !kidsColumnsDropped)
    ) {
      delete currentExtra["kid_safe"];
      delete currentExtra["kid_age_group"];
      kidsColumnsDropped = true;
      changed = true;
    }
    if (
      /is_paid|price_cents/i.test(errText) &&
      ("is_paid" in currentExtra || "price_cents" in currentExtra)
    ) {
      delete currentExtra["is_paid"];
      delete currentExtra["price_cents"];
      changed = true;
    }
    if (/content_hash/i.test(errText) && "content_hash" in currentExtra) {
      delete currentExtra["content_hash"];
      changed = true;
    }
    if (/is_private/i.test(errText) && "is_private" in currentExtra) {
      delete currentExtra["is_private"];
      changed = true;
    }
    if (/sound_name/i.test(errText) && "sound_name" in currentExtra) {
      delete currentExtra["sound_name"];
      changed = true;
    }
    if (!changed) break;
    ({ data, error } = await write(
      currentExtra,
      patch.kid_safe !== undefined && !kidsColumnsDropped,
    ));
  }
  if (error) throw error;
  const savedRow = data as { id?: string; kid_safe?: boolean | null } | null;
  if (patch.kid_safe === true) {
    if (kidsColumnsDropped) {
      throw new Error(
        "Saved your other edits, but run the Kids SQL update first to send videos to Coolerup Kids.",
      );
    }
    if (savedRow?.kid_safe === false) {
      throw new Error(
        "Saved your other edits, but Kids Mode safety rules blocked sending this video to Coolerup Kids.",
      );
    }
  }
}

/**
 * Upload a re-cut version of a Short and point the existing row at it.
 *
 * The row keeps its id, so every like, comment and share already attached to
 * the video survives the edit. The old object is removed from storage after the
 * update succeeds; a failed cleanup is ignored because the row no longer
 * references it.
 */
export async function replaceVideoFile(
  video: Video,
  file: File,
  patch: VideoEditPatch,
): Promise<{ video_url: string }> {
  if (file.size > MAX_FEED_UPLOAD_BYTES) {
    throw new Error(
      `That file is ${(file.size / (1024 * 1024)).toFixed(0)} MB. The limit is ${MAX_FEED_UPLOAD_MB} MB.`,
    );
  }
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Sign in to edit");

  const ext = file.name.split(".").pop() || "mp4";
  const path = `${user.id}/${safeRandomUUID()}.${ext}`;
  const { error: upErr } = await supabase.storage
    .from("videos")
    .upload(path, file, { contentType: file.type || "video/mp4" });
  if (upErr) throw upErr;

  const renditions = await createQualityVersions(STORAGE_PREFIX + path);
  const nextUrl = STORAGE_PREFIX + path;

  const base: { video_url: string; caption?: string; username?: string; sound_id?: string | null } =
    {
      video_url: nextUrl,
      ...qualityColumns(renditions),
    };
  if (patch.caption !== undefined) base.caption = patch.caption;
  if (patch.username !== undefined) base.username = patch.username;
  if (patch.sound_id !== undefined) base.sound_id = patch.sound_id;

  // Only a mark visible in the replacement's picture changes the saved source;
  // container metadata alone must not switch off the Coolerup mark.
  const replacementSource = await detectUploadVideoSource(file);
  const replacementIsExternal = replacementSource !== null && replacementSource !== "coolerup";

  // A replaced file needs a fresh fingerprint so the known-bad check applies.
  const replacementFingerprint = await fileFingerprint(file);

  const currentExtra: Record<string, unknown> = {
    ...paidEditColumns(patch),
    ...kidsEditColumns(patch),
    ...privateEditColumns(patch),
    ...(patch.sound_name !== undefined ? { sound_name: patch.sound_name } : {}),
    // Keep the creator's saved source unless the new file clearly carries
    // another app's mark; a clean scan must never undo a TikTok/YouTube choice.
    ...(replacementIsExternal
      ? { has_external_watermark: true, original_source: replacementSource }
      : {}),
    ...(replacementFingerprint ? { content_hash: replacementFingerprint } : {}),
  };
  let kidsColumnsDropped = false;

  const write = (extra: Record<string, unknown>, includeKidsSelect: boolean) =>
    supabase
      .from("videos")
      .update({ ...base, ...extra })
      .eq("id", video.id)
      .eq("user_id", user.id)
      .select(includeKidsSelect ? "id, kid_safe" : "id")
      .maybeSingle();

  let { data, error } = await write(currentExtra, patch.kid_safe !== undefined);
  for (let attempt = 0; attempt < 6 && error; attempt += 1) {
    const errText = `${error.message ?? ""} ${error.details ?? ""}`;
    let changed = false;
    if (
      /kid_safe|kid_age_group/i.test(errText) &&
      ("kid_safe" in currentExtra || "kid_age_group" in currentExtra || !kidsColumnsDropped)
    ) {
      delete currentExtra["kid_safe"];
      delete currentExtra["kid_age_group"];
      kidsColumnsDropped = true;
      changed = true;
    }
    if (
      /is_paid|price_cents/i.test(errText) &&
      ("is_paid" in currentExtra || "price_cents" in currentExtra)
    ) {
      delete currentExtra["is_paid"];
      delete currentExtra["price_cents"];
      changed = true;
    }
    if (/content_hash/i.test(errText) && "content_hash" in currentExtra) {
      delete currentExtra["content_hash"];
      changed = true;
    }
    if (/is_private/i.test(errText) && "is_private" in currentExtra) {
      delete currentExtra["is_private"];
      changed = true;
    }
    if (/sound_name/i.test(errText) && "sound_name" in currentExtra) {
      delete currentExtra["sound_name"];
      changed = true;
    }
    if (!changed) break;
    ({ data, error } = await write(
      currentExtra,
      patch.kid_safe !== undefined && !kidsColumnsDropped,
    ));
  }
  if (error) {
    // Don't leave an orphan behind if the row update is rejected.
    await supabase.storage
      .from("videos")
      .remove([path])
      .catch(() => {});
    throw error;
  }

  if (video.video_url.startsWith(STORAGE_PREFIX)) {
    const oldPath = video.video_url.slice(STORAGE_PREFIX.length);
    if (oldPath !== path) {
      await supabase.storage
        .from("videos")
        .remove([oldPath])
        .catch(() => {});
    }
  }

  const savedRow = data as { id?: string; kid_safe?: boolean | null } | null;
  if (patch.kid_safe === true && (kidsColumnsDropped || savedRow?.kid_safe === false)) {
    toast.error(
      "Saved trimmed video, but could not add to Coolerup Kids (run the Kids SQL update or check safety rules).",
    );
  }

  return { video_url: nextUrl };
}

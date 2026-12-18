import { supabase } from "@/integrations/supabase/client";
import { isValidPaidPriceCents } from "@/lib/paidVideos";
import { resolveSupabaseUrl } from "@/integrations/supabase/project";
import { requestOfflineSync } from "./offlineEvents";
import { untypedDb } from "@/lib/untypedDb";
import { isBannedAuthor, loadBannedHandles } from "@/lib/safety";
import { filterVideosForPrivacy } from "@/lib/privateAccount";
import { filterPrivateVideos } from "@/lib/videoPrivacy";
import { videoSourceColumns, type VideoSourceChoice } from "@/lib/videoSource";
import { isFacebookVideoUrl } from "@/lib/facebook";

/**
 * Long-form ("YouTube style") videos.
 *
 * These are deliberately separate from `videos` in lib/loop.ts: that table
 * drives the vertical TikTok feed, this one drives the horizontal grid at
 * /videos and the watch page at /watch/:id. Different limits (60 minutes vs
 * 60 seconds), different player, different layout.
 *
 * The generated Supabase types don't know about these tables yet, so queries
 * go through a loosely typed handle — same approach as lib/groups.ts.
 */
const db = untypedDb;

/**
 * Drop anything by a banned author. RLS already refuses these rows; this is the
 * belt-and-braces pass for lists that were fetched before the ban landed.
 */
/**
 * Drop rows Auto Ban has taken down. The database already blocks these for
 * everyone except the author, so this only matters when the author is browsing
 * their own feed — a hidden video must never be recommended or auto-played.
 */
/**
 * Keep only enabled, un-hidden, non-failed/draft `full_videos` rows.
 */
export function isEnabledFullVideo(row: FullVideo): boolean {
  if (
    row.hidden === true ||
    Boolean((row as FullVideo & { hidden_at?: string | null }).hidden_at)
  ) {
    return false;
  }
  if (row.status === "failed" || row.status === "draft") {
    return false;
  }
  return true;
}

function withoutHidden(rows: FullVideo[]): FullVideo[] {
  return rows.filter(isEnabledFullVideo);
}

async function withoutBannedAuthors(rows: FullVideo[]): Promise<FullVideo[]> {
  if (rows.length === 0) return rows;
  let banned: Set<string>;
  try {
    banned = await loadBannedHandles();
  } catch {
    return rows;
  }
  if (banned.size === 0) return rows;
  return rows.filter((row) => !isBannedAuthor(banned, row.username));
}

/** Videos up to 60 seconds (plus YouTube Shorts / Facebook Reels) belong in the Shorts tab. */
export const MAX_SHORT_FULL_VIDEO_SECONDS = 60;

const YOUTUBE_SHORT_URL_RE = /youtube\.com\/shorts\//i;
const FACEBOOK_REEL_URL_RE = /facebook\.com\/(?:reel|reels|share\/r)\//i;

/**
 * True when a `full_videos` entry is short-form (60 seconds or under,
 * YouTube Shorts link, or Facebook Reel link).
 */
export function isShortFormFullVideo(
  video: Pick<FullVideo, "duration" | "video_url" | "facebook_url">,
): boolean {
  if (
    typeof video.duration === "number" &&
    video.duration > 0 &&
    video.duration <= MAX_SHORT_FULL_VIDEO_SECONDS
  ) {
    return true;
  }
  const url = video.facebook_url || video.video_url || "";
  return YOUTUBE_SHORT_URL_RE.test(video.video_url || "") || FACEBOOK_REEL_URL_RE.test(url);
}

/** Hard cap for a full-length upload: 60 minutes, like YouTube's default. */
export const MAX_FULL_VIDEO_SECONDS = 60 * 60;

/** Storage bucket used for both the video file and its thumbnail. */
export const FULL_VIDEO_BUCKET = "videos";

export type FullVideo = {
  id: string;
  user_id: string;
  username: string;
  title: string;
  description: string;
  video_url: string;
  thumbnail_url: string | null;
  is_youtube?: boolean;
  youtube_id?: string | null;
  is_facebook?: boolean;
  facebook_url?: string | null;
  duration: number;
  views: number;
  category: string;
  tags: string[];
  video_8k_url?: string | null;
  video_4k_url?: string | null;
  video_1080_url?: string | null;
  video_720_url?: string | null;
  video_480_url?: string | null;
  /**
   * `processing` means the row exists but the file is still being uploaded.
   * The uploader plays their own copy from disk; everyone else waits for it to
   * flip to `ready`. `failed` means the upload died and will never finish on
   * its own — the owner can retry or delete it. Older rows predate the column,
   * so it is optional.
   */
  status?: "processing" | "ready" | "failed" | "draft";
  /** Why the upload failed. Only meaningful when `status` is `failed`. */
  upload_error?: string | null;
  /** Size the finished file should be, used to detect a completed upload. */
  expected_bytes?: number | null;
  created_at: string;
  /** True for rows pulled in by the 24/7 TikTok sync. */
  is_tiktok?: boolean;
  /** Numeric TikTok post id; playback goes through TikTok's embed player. */
  tiktok_id?: string | null;
  /** Creator handle the clip belongs to, without the leading "@". */
  tiktok_author?: string | null;
  /** True when the creator marked this video 18+ (mature). */
  is_mature?: boolean | null;
  /**
   * True when the creator marked this video Private. Only the owner (and
   * admins) can read it — the Videos tab, search, related rail and sitemap
   * skip it for everyone else.
   */
  is_private?: boolean | null;
  /** Creator-uploaded pre-roll, shown only when opened from Videos. */
  ad_video_url?: string | null;
  /** True when the creator is selling this video. */
  is_paid?: boolean | null;
  /** Price in cents when `is_paid`; null/undefined for a free video. */
  price_cents?: number | null;
  /** External ingestion provider (e.g. "pexels"), if synced. */
  source_provider?: string | null;
  /** True when the uploaded file already carried a social media watermark. */
  has_external_watermark?: boolean | null;
  /** Origin of the post: "coolerup" | "tiktok" | "youtube" | "other". */
  original_source?: string | null;
  /**
   * Set by Auto Ban when the title/description tripped the safety classifier.
   * RLS already hides these rows from everyone but the author, but the author's
   * own feed still needs to skip them so a taken-down video never plays.
   */
  /** Canonical sound title (e.g. YouTube video/song title). */
  sound_name?: string | null;
  hidden?: boolean | null;
};

export type FullVideoComment = {
  id: string;
  video_id: string;
  user_id: string | null;
  username: string;
  body: string;
  created_at: string;
  /** Optional GIF attached to the comment (Giphy or user-made URL). */
  gif_url: string | null;
  /** "Made by @handle" for user-made GIFs; null for Giphy. */
  gif_credit: string | null;
  /** Set on a reply; points at the top-level comment it answers. */
  parent_id: string | null;
  /** How many people liked this comment. */
  like_count: number;
  /** Whether the current viewer has liked it. */
  liked_by_me: boolean;
};

export type Reaction = "like" | "dislike";

/** Category chips shown above the grid, in order. */
export const FULL_VIDEO_CATEGORIES = [
  "All",
  "Music",
  "Gaming",
  "Christmas",
  "Funny",
  "LIVE Replays",
  "TV",
  "VIDEOS",
] as const;

export type FullVideoCategory = (typeof FULL_VIDEO_CATEGORIES)[number];

export const STORAGE_PREFIX = "storage:";

/* ------------------------------------------------------------------ */
/* Formatting                                                          */
/* ------------------------------------------------------------------ */

/** 3725 -> "1:02:05", 754 -> "12:34". */
export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds || 0));
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const seconds = s % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
}

export function formatViews(n: number): string {
  const v = Number(n) || 0;
  if (v >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(1).replace(/\.0$/, "")}B views`;
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1).replace(/\.0$/, "")}M views`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1).replace(/\.0$/, "")}K views`;
  return `${v} ${v === 1 ? "view" : "views"}`;
}

/** "2 days ago" — the compact relative stamp YouTube shows under a title. */
export function timeAgo(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const diff = Math.max(0, Date.now() - then);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  const week = 7 * day;
  const month = 30 * day;
  const year = 365 * day;

  if (diff < minute) return "just now";
  if (diff < hour) {
    const n = Math.floor(diff / minute);
    return `${n} ${n === 1 ? "minute" : "minutes"} ago`;
  }
  if (diff < day) {
    const n = Math.floor(diff / hour);
    return `${n} ${n === 1 ? "hour" : "hours"} ago`;
  }
  if (diff < week) {
    const n = Math.floor(diff / day);
    return `${n} ${n === 1 ? "day" : "days"} ago`;
  }
  if (diff < month) {
    const n = Math.floor(diff / week);
    return `${n} ${n === 1 ? "week" : "weeks"} ago`;
  }
  if (diff < year) {
    const n = Math.floor(diff / month);
    return `${n} ${n === 1 ? "month" : "months"} ago`;
  }
  const n = Math.floor(diff / year);
  return `${n} ${n === 1 ? "year" : "years"} ago`;
}

/* ------------------------------------------------------------------ */
/* Reads                                                               */
/* ------------------------------------------------------------------ */

export type ListOptions = {
  /** Limit a creator's profile shelf to their account, not an editable handle. */
  authorId?: string;
  category?: string;
  search?: string;
  limit?: number;
  /** Rows to skip. Used for paging the grid a screenful at a time. */
  offset?: number;
  /**
   * Who is looking. Rows still in `processing` have no playable object in
   * storage yet, so they are hidden from everyone except their owner — there
   * is nothing worse than clicking a video and getting a dead player.
   */
  viewerId?: string | null;
};

/**
 * PostgREST filter that hides in-flight uploads from strangers while keeping
 * them visible to the person who uploaded them. `status` is nullable because
 * rows created before the column existed are all finished uploads.
 */
function readyOrMine(viewerId?: string | null): string {
  const base = "status.eq.ready,status.is.null";
  if (!viewerId) return base;
  // UUIDs are safe in a PostgREST `or` expression; no commas or parens.
  return `${base},user_id.eq.${viewerId}`;
}
/**
 * True when PostgREST is complaining that `status` doesn't exist, which means
 * the owner hasn't run `instant_publish_sql.sql` yet. In that case every row is
 * a finished upload anyway, so dropping the filter is safe and keeps the page
 * working instead of blowing up.
 */
function missingStatusColumn(error: { message?: string; details?: string } | null): boolean {
  if (!error) return false;
  const text = `${error.message ?? ""} ${error.details ?? ""}`.toLowerCase();
  return text.includes("status") && (text.includes("does not exist") || text.includes("column"));
}

export type FullVideoLengthFilter = "all" | "long" | "short";

export type FullVideosPage = {
  videos: FullVideo[];
  nextOffset: number;
  hasMore: boolean;
};

async function fetchEnabledFullVideosSlice(opts: ListOptions): Promise<{
  rawCount: number;
  visible: FullVideo[];
}> {
  const { authorId, category, search, limit = 10, offset = 0, viewerId } = opts;

  const build = (hideInFlight: boolean) => {
    let query = db
      .from("full_videos")
      .select("*")
      .order("created_at", { ascending: false })
      // Paged: only the rows this screenful needs ever cross the wire.
      .range(offset, offset + limit - 1);

    if (authorId) query = query.eq("user_id", authorId);
    if (hideInFlight) query = query.or(readyOrMine(viewerId));
    if (category && category !== "All") query = query.eq("category", category);

    const term = search?.trim();
    if (term) {
      // Escape PostgREST's `or` separators so a comma in the query can't break it.
      const safe = term.replace(/[%,()]/g, " ").trim();
      if (safe) {
        query = query.or(
          `title.ilike.%${safe}%,username.ilike.%${safe}%,description.ilike.%${safe}%`,
        );
      }
    }
    return query;
  };

  let { data, error } = await build(true);
  if (missingStatusColumn(error)) ({ data, error } = await build(false));

  if (error) throw error;
  const raw = (data ?? []) as FullVideo[];
  const visible = await withoutBannedAuthors(withoutHidden(raw));
  // Private long-form videos belong to their owner alone.
  const filtered = await filterPrivateVideos(await filterVideosForPrivacy(visible), viewerId);
  return { rawCount: raw.length, visible: filtered };
}

/**
 * Grid query. Category "All" (or empty) means no category filter. Search runs
 * across title, username and description with a single ilike OR clause.
 */
export async function listFullVideos(opts: ListOptions = {}): Promise<FullVideo[]> {
  const { visible } = await fetchEnabledFullVideosSlice(opts);
  return visible;
}

/**
 * Paginated query partitioned by long-form vs short-form inside `full_videos`.
 * Scans batches until at least `limit` matching enabled videos are collected
 * or the end of `full_videos` is reached.
 */
export async function listFullVideosPage(
  opts: ListOptions & { lengthFilter?: FullVideoLengthFilter; includeMature?: boolean } = {},
): Promise<FullVideosPage> {
  const lengthFilter = opts.lengthFilter ?? "all";
  const includeMature = opts.includeMature ?? true;
  const limit = Math.max(1, opts.limit ?? 10);
  let cursor = Math.max(0, opts.offset ?? 0);

  if (lengthFilter === "all" && includeMature) {
    const { rawCount, visible } = await fetchEnabledFullVideosSlice({
      ...opts,
      limit,
      offset: cursor,
    });
    return {
      videos: visible,
      nextOffset: cursor + rawCount,
      hasMore: rawCount === limit,
    };
  }

  const batchSize = Math.max(limit * 3, 30);
  const collected: FullVideo[] = [];
  let hasMore = false;

  for (let round = 0; round < 6 && collected.length < limit; round += 1) {
    const { rawCount, visible } = await fetchEnabledFullVideosSlice({
      ...opts,
      limit: batchSize,
      offset: cursor,
    });
    cursor += rawCount;
    hasMore = rawCount === batchSize;

    const matched = visible.filter((video) => {
      if (!includeMature && video.is_mature) return false;
      if (lengthFilter === "short") return isShortFormFullVideo(video);
      if (lengthFilter === "long") return !isShortFormFullVideo(video);
      return true;
    });
    collected.push(...matched);

    if (!hasMore) break;
  }

  return {
    videos: collected,
    nextOffset: cursor,
    hasMore,
  };
}

export async function getFullVideo(id: string): Promise<FullVideo | null> {
  const { data, error } = await db.from("full_videos").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  const [video] = await withoutBannedAuthors(data ? withoutHidden([data as FullVideo]) : []);
  if (!video) return null;
  // A private video has no public watch page: only its owner can open it.
  const [visible] = await filterPrivateVideos([video]);
  return visible ?? null;
}

/**
 * Fetch several full videos by id in one round trip. Used by Offline Mode to
 * pull the rows behind a user's liked and saved ids before downloading them.
 * Missing/deleted rows are simply absent from the result.
 */
export async function listFullVideosByIds(ids: string[]): Promise<FullVideo[]> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return [];
  const { data, error } = await db.from("full_videos").select("*").in("id", unique);
  if (error) throw error;
  return filterPrivateVideos(
    await withoutBannedAuthors(withoutHidden((data ?? []) as FullVideo[])),
  );
}

/** Related videos for the "Up Next" rail: same category first, then recent. */
export async function listRelatedVideos(video: FullVideo, limit = 10): Promise<FullVideo[]> {
  const build = (hideInFlight: boolean) => {
    let query = db
      .from("full_videos")
      .select("*")
      .neq("id", video.id)
      .order("created_at", { ascending: false })
      .limit(limit * 2);
    // Never recommend something that isn't playable yet.
    if (hideInFlight) query = query.or("status.eq.ready,status.is.null");
    return query;
  };

  let { data, error } = await build(true);
  if (missingStatusColumn(error)) ({ data, error } = await build(false));
  if (error) throw error;

  const bannedFiltered = await withoutBannedAuthors(withoutHidden((data ?? []) as FullVideo[]));
  const rows = await filterPrivateVideos(await filterVideosForPrivacy(bannedFiltered));
  // Same-category matches float to the top, keeping recency within each group.
  return [...rows]
    .sort((a, b) => {
      const aMatch = a.category === video.category ? 0 : 1;
      const bMatch = b.category === video.category ? 0 : 1;
      return aMatch - bMatch;
    })
    .slice(0, limit);
}

export async function listMyFullVideos(userId: string): Promise<FullVideo[]> {
  const { data, error } = await db
    .from("full_videos")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as FullVideo[];
}

/* ------------------------------------------------------------------ */
/* Views                                                               */
/* ------------------------------------------------------------------ */

/**
 * Fire-and-forget view bump. Uses a SECURITY DEFINER RPC so signed-out viewers
 * can increment the counter without being able to edit the row.
 */
export async function incrementFullVideoViews(videoId: string): Promise<boolean> {
  try {
    const { error } = await db.rpc("increment_full_video_views", { video_id: videoId });
    return !error;
  } catch {
    /* A missed view is not worth breaking the page for. */
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Likes / dislikes                                                    */
/* ------------------------------------------------------------------ */

export type ReactionCounts = { likes: number; dislikes: number };

export async function getReactionCounts(videoId: string): Promise<ReactionCounts> {
  const { data, error } = await db
    .from("full_video_likes")
    .select("reaction")
    .eq("video_id", videoId);
  if (error) throw error;
  const rows = (data ?? []) as { reaction: Reaction }[];
  return {
    likes: rows.filter((r) => r.reaction === "like").length,
    dislikes: rows.filter((r) => r.reaction === "dislike").length,
  };
}

export async function getMyReaction(videoId: string, userId: string): Promise<Reaction | null> {
  const { data, error } = await db
    .from("full_video_likes")
    .select("reaction")
    .eq("video_id", videoId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return (data as { reaction: Reaction } | null)?.reaction ?? null;
}

/**
 * Toggle a reaction. Tapping the same button twice clears it; tapping the other
 * one switches. Returns the resulting state so the caller can update the UI.
 */
export async function setReaction(
  videoId: string,
  userId: string,
  next: Reaction | null,
): Promise<void> {
  if (!next) {
    const { error } = await db
      .from("full_video_likes")
      .delete()
      .eq("video_id", videoId)
      .eq("user_id", userId);
    if (error) throw error;
    requestOfflineSync();
    return;
  }
  const { error } = await db
    .from("full_video_likes")
    .upsert(
      { video_id: videoId, user_id: userId, reaction: next },
      { onConflict: "video_id,user_id" },
    );
  if (error) throw error;
  requestOfflineSync();
}

/* ------------------------------------------------------------------ */
/* Comments                                                            */
/* ------------------------------------------------------------------ */

/**
 * Every comment on a video, newest first, with reply targets and like state.
 *
 * Likes are fetched in one extra query and folded in here rather than per-row,
 * so a thread with a hundred comments still costs two round trips.
 */
export async function listComments(
  videoId: string,
  viewerId?: string | null,
  opts: { limit?: number; offset?: number } = {},
): Promise<FullVideoComment[]> {
  const limit = Math.max(1, opts.limit ?? 10);
  const offset = Math.max(0, opts.offset ?? 0);
  const { data, error } = await db
    .from("full_video_comments")
    .select("*")
    .eq("video_id", videoId)
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) throw error;

  const rows = (data ?? []) as Omit<FullVideoComment, "like_count" | "liked_by_me">[];
  if (rows.length === 0) return [];

  const ids = rows.map((r) => r.id);
  const { data: likeRows, error: likeError } = await db
    .from("full_video_comment_likes")
    .select("comment_id, user_id")
    .in("comment_id", ids);
  // A missing likes table (migration not run yet) should not blank the thread.
  if (likeError) {
    return rows.map((r) => ({
      ...r,
      parent_id: r.parent_id ?? null,
      like_count: 0,
      liked_by_me: false,
    }));
  }

  const likes = (likeRows ?? []) as { comment_id: string; user_id: string }[];
  const counts = new Map<string, number>();
  const mine = new Set<string>();
  for (const like of likes) {
    counts.set(like.comment_id, (counts.get(like.comment_id) ?? 0) + 1);
    if (viewerId && like.user_id === viewerId) mine.add(like.comment_id);
  }

  return rows.map((r) => ({
    ...r,
    parent_id: r.parent_id ?? null,
    like_count: counts.get(r.id) ?? 0,
    liked_by_me: mine.has(r.id),
  }));
}

export async function addComment(
  videoId: string,
  userId: string,
  username: string,
  body: string,
  parentId?: string | null,
  gifUrl?: string | null,
  gifCredit?: string | null,
): Promise<FullVideoComment> {
  const { data, error } = await db
    .from("full_video_comments")
    .insert({
      video_id: videoId,
      user_id: userId,
      username,
      body: body.trim(),
      parent_id: parentId ?? null,
      gif_url: gifUrl ?? null,
      gif_credit: gifCredit ?? null,
    })
    .select("*")
    .single();
  if (error) throw error;
  return {
    ...(data as FullVideoComment),
    parent_id: (data as FullVideoComment).parent_id ?? null,
    gif_url: (data as FullVideoComment).gif_url ?? null,
    gif_credit: (data as FullVideoComment).gif_credit ?? null,
    like_count: 0,
    liked_by_me: false,
  };
}

/**
 * Toggle a like on a comment. Returns the new state so the caller can settle
 * its optimistic update on the real value.
 */
export async function toggleCommentLike(
  commentId: string,
  userId: string,
  liked: boolean,
): Promise<{ liked: boolean; like_count: number }> {
  if (liked) {
    const { error } = await db
      .from("full_video_comment_likes")
      .delete()
      .eq("comment_id", commentId)
      .eq("user_id", userId);
    if (error) throw error;
  } else {
    const { error } = await db
      .from("full_video_comment_likes")
      .insert({ comment_id: commentId, user_id: userId });
    // A duplicate insert means it was already liked; treat as success.
    if (error && error.code !== "23505") throw error;
  }

  const { count, error: countError } = await db
    .from("full_video_comment_likes")
    .select("id", { count: "exact", head: true })
    .eq("comment_id", commentId);
  if (countError) throw countError;

  return { liked: !liked, like_count: count ?? 0 };
}

/* ------------------------------------------------------------------ */
/* Editing an existing upload                                          */
/* ------------------------------------------------------------------ */

export type FullVideoEdit = {
  title: string;
  description: string;
  category: string;
  tags: string[];
  /** New `storage:` ref (or plain URL) when the thumbnail was replaced. */
  thumbnailUrl?: string | null;
  adVideoUrl?: string | null;
  /**
   * The paid switch. Omitted means "don't touch the price" — which is what
   * every caller did before paid videos existed. `false` clears the price.
   */
  isPaid?: boolean;
  priceCents?: number | null;
  /** Private switch. Omitted means "leave it as it is". */
  isPrivate?: boolean;
};

/**
 * Update the editable fields of a video the signed-in user owns.
 *
 * RLS already restricts this to the owner (`auth.uid() = user_id`), so a
 * crafted request can't touch someone else's row — the `.eq("user_id", ...)`
 * below is belt-and-braces so a bad actor gets zero rows instead of an error
 * that leaks whether the video exists.
 */
export async function updateFullVideo(
  id: string,
  userId: string,
  patch: FullVideoEdit,
): Promise<FullVideo> {
  const title = patch.title.trim();
  if (title.length < 3) throw new Error("Give your video a title of at least 3 characters.");
  if (title.length > 100) throw new Error("Titles can be at most 100 characters.");

  const row: Record<string, unknown> = {
    title,
    description: patch.description.trim().slice(0, 5000),
    category: patch.category,
    tags: patch.tags.slice(0, 8),
  };
  if (patch.thumbnailUrl !== undefined) row["thumbnail_url"] = patch.thumbnailUrl;
  if (patch.adVideoUrl !== undefined) {
    if (patch.adVideoUrl) {
      const table = db.from("full_videos") as unknown as {
        select?: (cols: string) => {
          eq?: (
            c: string,
            v: string,
          ) => {
            maybeSingle?: () => Promise<{
              data?: {
                is_youtube?: boolean | null;
                youtube_id?: string | null;
                original_source?: string | null;
              } | null;
            }>;
          };
        };
      };
      if (typeof table?.select === "function") {
        const existing = await table
          .select("is_youtube, youtube_id, original_source, source_provider, video_url")
          .eq?.("id", id)
          ?.maybeSingle?.();
        const rowData = existing?.data as
          | {
              is_youtube?: boolean | null;
              youtube_id?: string | null;
              original_source?: string | null;
              source_provider?: string | null;
              video_url?: string | null;
            }
          | null
          | undefined;
        if (
          rowData &&
          (rowData.is_youtube || rowData.youtube_id || rowData.original_source === "youtube")
        ) {
          throw new Error("Ads cannot be added to YouTube videos.");
        }
        if (
          rowData &&
          (rowData.original_source === "facebook" ||
            rowData.source_provider === "facebook" ||
            isFacebookVideoUrl(rowData.video_url))
        ) {
          throw new Error("Ads cannot be added to Facebook videos.");
        }
      }
    }
    row["ad_video_url"] = patch.adVideoUrl;
  }
  if (patch.isPrivate !== undefined) row["is_private"] = patch.isPrivate;

  if (patch.isPaid !== undefined) {
    if (patch.isPaid) {
      if (!isValidPaidPriceCents(patch.priceCents ?? null)) {
        throw new Error("Pick a price between $0.50 and $1,000.");
      }
      row["is_paid"] = true;
      row["price_cents"] = patch.priceCents;
    } else {
      // Free again: the check constraint wants the price gone, not zero.
      row["is_paid"] = false;
      row["price_cents"] = null;
    }
  }

  // Same tolerance as the insert path: if this database predates the paid
  // columns, save everything else instead of failing the whole edit.
  for (let attempt = 0; attempt < OPTIONAL_COLUMNS.length + 1; attempt += 1) {
    const { data, error } = await db
      .from("full_videos")
      .update(row)
      .eq("id", id)
      .eq("user_id", userId)
      .select("*")
      .single();
    if (!error) return data as FullVideo;
    if (!dropUnknownColumn(row, error)) throw error;
  }
  throw new Error("Could not save your changes. Try again.");
}

/** Remove a video the user owns. Storage objects are left alone (cheap, safe). */
export async function deleteFullVideo(id: string, userId: string): Promise<void> {
  const { error } = await db.from("full_videos").delete().eq("id", id).eq("user_id", userId);
  if (error) throw error;
}

/** Upload a replacement thumbnail image and return its `storage:` ref. */
export async function uploadFullVideoThumbnail(blob: Blob, userId: string): Promise<string> {
  const path = `${userId}/full/${Date.now()}-thumb.jpg`;
  const { error } = await supabase.storage
    .from(FULL_VIDEO_BUCKET)
    .upload(path, blob, { contentType: "image/jpeg", upsert: true });
  if (error) throw error;
  return `${STORAGE_PREFIX}${path}`;
}

/* ------------------------------------------------------------------ */
/* Upload                                                              */
/* ------------------------------------------------------------------ */

/** Signed URL for a `storage:` reference; plain URLs pass straight through. */
export async function resolveFullVideoUrl(url: string | null | undefined): Promise<string> {
  if (!url) return "";
  if (!url.startsWith(STORAGE_PREFIX)) return url;
  const { data } = await supabase.storage
    .from(FULL_VIDEO_BUCKET)
    .createSignedUrl(url.slice(STORAGE_PREFIX.length), 60 * 60 * 6);
  return data?.signedUrl ?? "";
}

/** Read duration (seconds) and dimensions from a local file without uploading. */
export function probeVideo(
  file: File,
): Promise<{ duration: number; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const el = document.createElement("video");
    el.preload = "metadata";
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      fn();
    };
    // Some codecs (HEVC .mov from an iPhone, for one) load without ever firing
    // an event. Without this the picker would hang forever.
    const timer = setTimeout(
      () => finish(() => reject(new Error("That video took too long to read. Try MP4 or WebM."))),
      20_000,
    );
    el.onloadedmetadata = () =>
      finish(() =>
        resolve({
          duration: Math.round(el.duration || 0),
          width: el.videoWidth || 0,
          height: el.videoHeight || 0,
        }),
      );
    el.onerror = () => finish(() => reject(new Error("That file could not be read as a video.")));
    el.src = url;
  });
}

/** Grab a poster frame from the video so uploads always have a thumbnail. */
export function captureThumbnail(file: File, atSeconds = 1): Promise<Blob | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const el = document.createElement("video");
    el.preload = "metadata";
    el.muted = true;
    el.playsInline = true;

    let settled = false;
    const done = (blob: Blob | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      resolve(blob);
    };

    // A poster frame is a nicety, never a blocker. If the codec won't decode or
    // seeking stalls, give up after a few seconds and upload without one —
    // otherwise this promise never resolves and the upload never even starts.
    const timer = setTimeout(() => done(null), 8_000);

    el.onloadeddata = () => {
      el.currentTime = Math.min(atSeconds, Math.max(0, (el.duration || 1) - 0.1));
    };
    el.onseeked = () => {
      try {
        // Cap the long edge at 1920px so 4K/8K videos still get sharp thumbnails
        // without bloating JPEG storage.
        const srcW = el.videoWidth || 1920;
        const srcH = el.videoHeight || 1080;
        const scale = Math.min(1, 1920 / Math.max(srcW, srcH));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(srcW * scale));
        canvas.height = Math.max(1, Math.round(srcH * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) return done(null);
        ctx.drawImage(el, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => done(blob), "image/jpeg", 0.85);
      } catch {
        done(null);
      }
    };
    el.onerror = () => done(null);
    el.src = url;
  });
}

/**
 * Above this size we prefer the resumable path. Below it, one PUT is faster:
 * the browser streams the body over a single HTTP/2 connection instead of
 * paying a round trip per 6 MB chunk.
 *
 * Supabase's own docs recommend resumable uploads past 6 MB; 25 MB is the
 * point where a single request stops being reliably cheaper than chunking.
 */
/**
 * Above this size we prefer the resumable path. Below it, one PUT is faster:
 * the browser streams the body over a single HTTP/2 connection instead of
 * paying a round trip per 6 MB chunk.
 */
const RESUMABLE_THRESHOLD = 25 * 1024 * 1024;

/**
 * Hard ceiling we refuse to even attempt. This mirrors the `videos` bucket's
 * `file_size_limit` set in `20261122000000_videos_bucket_size_limit.sql`
 * (1 GiB). Failing in 50 ms beats uploading for twenty minutes and then
 * getting a 413 from the last chunk.
 */
const MAX_UPLOAD_BYTES = 1024 * 1024 * 1024;

/**
 * Supabase's tus endpoint requires every PATCH to be a multiple of 6 MB, so
 * "5 MB chunks" is not actually allowed — 6 MB is the smallest legal chunk and
 * is what we send. Each chunk is retried up to five times in place, so a
 * dropped connection mid-video resumes from the last confirmed offset instead
 * of starting the 500 MB over.
 */
const TUS_CHUNK_SIZE = 6 * 1024 * 1024;

/** How long a single chunk may stall before we abort and retry it. */
const CHUNK_STALL_MS = 90_000;

/** Attempts per chunk before the whole upload is declared dead. */
const CHUNK_ATTEMPTS = 5;

export type UploadProgress = {
  /** Bytes confirmed on the server. */
  loaded: number;
  total: number;
  /** Smoothed throughput, bytes/second. */
  bytesPerSecond: number;
  /** Seconds remaining, or null while the estimate is still settling. */
  etaSeconds: number | null;
};

export type ProgressHandler = (percent: number, info?: UploadProgress) => void;

/** An upload failure that carries the HTTP status, so callers can react to it. */
class UploadError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "UploadError";
    this.status = status;
  }
}

/** Turn a 413 into something a human can act on. */
function tooLargeMessage(file: File): string {
  const mb = (file.size / (1024 * 1024)).toFixed(1);
  return (
    `This video is ${mb} MB, which is over your Supabase project's storage limit. ` +
    `Raise it in Supabase → Storage → Settings (Global file size limit) and set the ` +
    `"videos" bucket's own limit to 1 GB (run 20261122000000_videos_bucket_size_limit.sql), ` +
    `or let Coolerup compress it to 720p first.`
  );
}

/** Exponential backoff that also honours a Retry-After header when present. */
function backoffMs(attempt: number, retryAfterSeconds?: number | null): number {
  if (retryAfterSeconds && retryAfterSeconds > 0) {
    return Math.min(retryAfterSeconds * 1000, 30_000);
  }
  return Math.min(1000 * 2 ** attempt, 15_000);
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Tracks throughput and ETA so a long upload can show "3.2 MB/s · 4 min left"
 * instead of a bar that appears frozen.
 */
class Speedometer {
  private samples: { at: number; loaded: number }[] = [];
  private lastEmit = 0;

  constructor(private total: number) {}

  /** Returns the info object, or null if it is too soon to report again. */
  sample(loaded: number): UploadProgress | null {
    const now = Date.now();
    this.samples.push({ at: now, loaded });
    // Keep a 15s window so the estimate reacts to a connection that changes.
    while (this.samples.length > 2 && now - this.samples[0]!.at > 15_000) this.samples.shift();

    if (now - this.lastEmit < 400) return null;
    this.lastEmit = now;

    const first = this.samples[0]!;
    const elapsed = (now - first.at) / 1000;
    const moved = loaded - first.loaded;
    const bytesPerSecond = elapsed > 0.5 && moved > 0 ? moved / elapsed : 0;
    const remaining = this.total - loaded;
    return {
      loaded,
      total: this.total,
      bytesPerSecond,
      etaSeconds: bytesPerSecond > 0 ? Math.round(remaining / bytesPerSecond) : null,
    };
  }
}

/**
 * Upload a file to Supabase Storage and report 0-100 progress.
 *
 * Small files go up as a **single signed PUT** — one request, one round trip.
 * Anything larger uses tus resumable chunks, which is also the fallback when a
 * PUT is rejected.
 *
 * Every network operation retries with backoff and a stall timeout. That is the
 * difference between "a 15-minute video finishes" and "a 15-minute video dies
 * at 60% because one of its 150 chunks hit a hiccup".
 */
export async function uploadWithProgress(
  bucket: string,
  path: string,
  file: File,
  onProgress: ProgressHandler,
  opts: { preferResumable?: boolean } = {},
): Promise<void> {
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error(
      `That file is ${(file.size / (1024 * 1024 * 1024)).toFixed(1)} GB. The limit is 5 GB.`,
    );
  }

  const contentType = file.type || "application/octet-stream";
  const resumable = opts.preferResumable === true || file.size > RESUMABLE_THRESHOLD;

  if (!resumable) {
    try {
      await singlePut(bucket, path, file, contentType, onProgress);
      return;
    } catch (err) {
      // A hard auth failure is worth surfacing; anything else (flaky network,
      // timeout, size rejection) is exactly what the resumable path is for.
      if (err instanceof Error && /signed in/i.test(err.message)) throw err;
      onProgress(0);
    }
  }

  try {
    await resumableUpload(bucket, path, file, contentType, onProgress);
  } catch (err) {
    if (err instanceof UploadError && err.status === 413) throw new Error(tooLargeMessage(file));
    throw err;
  }
}

/** One signed PUT, progress from XHR's upload events, retried once on failure. */
async function singlePut(
  bucket: string,
  path: string,
  file: File,
  contentType: string,
  onProgress: ProgressHandler,
): Promise<void> {
  const { data: signed, error: signErr } = await supabase.storage
    .from(bucket)
    .createSignedUploadUrl(path);
  if (signErr || !signed?.signedUrl) {
    throw signErr ?? new Error("Could not start the upload.");
  }

  const speedo = new Speedometer(file.size);

  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", signed.signedUrl, true);
    xhr.setRequestHeader("x-upsert", "true");
    xhr.setRequestHeader("cache-control", "3600");
    xhr.setRequestHeader("content-type", contentType);
    xhr.upload.onprogress = (e) => {
      if (!e.lengthComputable) return;
      const info = speedo.sample(e.loaded);
      onProgress(Math.min(99, Math.round((e.loaded / e.total) * 100)), info ?? undefined);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        resolve();
      } else {
        // Supabase puts a readable reason in the body ("The object exceeded the
        // maximum allowed size"); keep it rather than a bare status code.
        let detail = "";
        try {
          const parsed = JSON.parse(xhr.responseText) as { message?: string; error?: string };
          detail = parsed.message ?? parsed.error ?? "";
        } catch {
          detail = xhr.responseText.slice(0, 200);
        }
        reject(
          new UploadError(
            detail ? `Upload failed (${xhr.status}): ${detail}` : `Upload failed (${xhr.status}).`,
            xhr.status,
          ),
        );
      }
    };
    xhr.onerror = () => reject(new Error("Upload failed. Check your connection."));
    xhr.onabort = () => reject(new Error("Upload cancelled."));
    xhr.send(file);
  });
}

/** base64 for tus `Upload-Metadata` values (btoa can't handle raw UTF-8). */
function b64(value: string): string {
  return btoa(unescape(encodeURIComponent(value)));
}

async function supabaseAccessToken(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("You need to be signed in to upload.");
  return token;
}

/**
 * Where an in-flight upload is parked so it can be resumed.
 *
 * Keyed by the reserved object path, which is unique per upload. A 15-minute
 * video can outlive a page refresh; without this, closing the tab at 80% means
 * starting from zero.
 */
type ResumeState = { url: string; offset: number };

function resumeKey(bucket: string, path: string): string {
  return `coolerup:upload:${bucket}:${path}`;
}

function readResume(bucket: string, path: string): ResumeState | null {
  try {
    const raw = sessionStorage.getItem(resumeKey(bucket, path));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ResumeState;
    return typeof parsed.url === "string" && typeof parsed.offset === "number" ? parsed : null;
  } catch {
    return null;
  }
}

function writeResume(bucket: string, path: string, state: ResumeState): void {
  try {
    sessionStorage.setItem(resumeKey(bucket, path), JSON.stringify(state));
  } catch {
    // Private mode / quota — resuming is a nicety, not a requirement.
  }
}

function clearResume(bucket: string, path: string): void {
  try {
    sessionStorage.removeItem(resumeKey(bucket, path));
  } catch {
    /* ignore */
  }
}

/** Ask the server how many bytes it already has for this upload URL. */
async function serverOffset(url: string, token: string): Promise<number | null> {
  try {
    const res = await fetch(url, {
      method: "HEAD",
      headers: { "Tus-Resumable": "1.0.0", Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    const raw = res.headers.get("Upload-Offset");
    const n = raw ? Number(raw) : NaN;
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

/** Resumable tus 1.0.0 upload — the path every real video takes. */
async function resumableUpload(
  bucket: string,
  path: string,
  file: File,
  contentType: string,
  onProgress: ProgressHandler,
): Promise<void> {
  const supabaseUrl = resolveSupabaseUrl(
    import.meta.env["VITE_SUPABASE_URL"] || process.env["SUPABASE_URL"] || "",
  );

  if (!supabaseUrl) throw new Error("Storage is not configured.");

  const token = await supabaseAccessToken();
  const speedo = new Speedometer(file.size);

  /* ---- 1. Resume an upload that was interrupted, or create a new one ---- */

  let uploadUrl: string | null = null;
  let offset = 0;

  const parked = readResume(bucket, path);
  if (parked) {
    const confirmed = await serverOffset(parked.url, token);
    if (confirmed !== null && confirmed <= file.size) {
      uploadUrl = parked.url;
      offset = confirmed;
      if (offset > 0) {
        const info = speedo.sample(offset);
        onProgress(Math.min(99, Math.round((offset / file.size) * 100)), info ?? undefined);
      }
    } else {
      clearResume(bucket, path);
    }
  }

  if (!uploadUrl) {
    const metadata = [
      `bucketName ${b64(bucket)}`,
      `objectName ${b64(path)}`,
      `contentType ${b64(contentType)}`,
      `cacheControl ${b64("3600")}`,
    ].join(",");

    let create: Response | null = null;
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < CHUNK_ATTEMPTS; attempt += 1) {
      try {
        create = await fetch(`${supabaseUrl}/storage/v1/upload/resumable`, {
          method: "POST",
          headers: {
            "Tus-Resumable": "1.0.0",
            "Upload-Length": String(file.size),
            "Upload-Metadata": metadata,
            "x-upsert": "true",
            Authorization: `Bearer ${token}`,
          },
        });
        if (create.status === 201) break;
        if (create.status === 413) throw new UploadError("Payload too large", 413);
        if (create.status < 500 && create.status !== 429) break;
      } catch (err) {
        if (err instanceof UploadError) throw err;
        lastErr = err;
      }
      await sleep(backoffMs(attempt));
    }

    if (!create)
      throw lastErr instanceof Error ? lastErr : new Error("Could not start the upload.");
    if (create.status !== 201) {
      throw new UploadError(`Could not start the upload (${create.status}).`, create.status);
    }

    const location = create.headers.get("Location");
    if (!location) throw new Error("Could not start the upload.");

    uploadUrl = location.startsWith("http")
      ? location
      : `${supabaseUrl}/storage/v1${location.startsWith("/") ? "" : "/"}${location}`;
    offset = 0;
    writeResume(bucket, path, { url: uploadUrl, offset });
  }

  /* ---- 2. Push the remaining bytes, retrying each chunk in place ---- */

  while (offset < file.size) {
    const end = Math.min(offset + TUS_CHUNK_SIZE, file.size);
    const chunk = file.slice(offset, end);

    let ok = false;
    let lastErr: unknown = null;

    for (let attempt = 0; attempt < CHUNK_ATTEMPTS && !ok; attempt += 1) {
      const controller = new AbortController();
      // A stalled chunk is worse than a failed one: abort so it can be retried
      // rather than sitting at 62% forever.
      const watchdog = setTimeout(() => controller.abort(), CHUNK_STALL_MS);
      try {
        const patch = await fetch(uploadUrl, {
          method: "PATCH",
          headers: {
            "Tus-Resumable": "1.0.0",
            "Upload-Offset": String(offset),
            "Content-Type": "application/offset+octet-stream",
            Authorization: `Bearer ${token}`,
          },
          body: chunk,
          signal: controller.signal,
        });

        if (patch.status === 204) {
          ok = true;
          break;
        }
        if (patch.status === 413) throw new UploadError("Payload too large", 413);
        if (patch.status === 409) {
          // Offset drifted (a previous attempt actually landed). Re-sync.
          const confirmed = await serverOffset(uploadUrl, token);
          if (confirmed !== null) {
            offset = confirmed;
            writeResume(bucket, path, { url: uploadUrl, offset });
            ok = true;
            break;
          }
        }
        lastErr = new UploadError(`Chunk upload failed (${patch.status}).`, patch.status);
        // 4xx other than 408/429 will not get better by retrying.
        if (
          patch.status >= 400 &&
          patch.status < 500 &&
          patch.status !== 408 &&
          patch.status !== 429
        ) {
          throw lastErr;
        }
      } catch (err) {
        if (err instanceof UploadError && err.status === 413) throw err;
        lastErr = err;
      } finally {
        clearTimeout(watchdog);
      }

      if (!ok) await sleep(backoffMs(attempt));
    }

    if (!ok) {
      throw lastErr instanceof Error
        ? lastErr
        : new Error("The upload kept failing. Check your connection and try again.");
    }

    if (offset < end) offset = end;
    writeResume(bucket, path, { url: uploadUrl, offset });
    const info = speedo.sample(offset);
    onProgress(Math.min(99, Math.round((offset / file.size) * 100)), info ?? undefined);
  }

  clearResume(bucket, path);
  onProgress(100);
}

/**
 * Columns added by the optional migration files. If the owner hasn't run
 * `instant_publish_sql.sql` / `upload_recovery_sql.sql` yet these don't exist,
 * and PostgREST rejects the *whole* write — which would break posting videos
 * entirely. Every write below retries without the unknown column instead, so
 * the app keeps working on an un-migrated database.
 */
const OPTIONAL_COLUMNS = [
  "status",
  "expected_bytes",
  "upload_error",
  "is_paid",
  "price_cents",
  "is_mature",
  "is_private",
  "sound_name",
  "is_facebook",
  "facebook_url",
  "source_provider",
] as const;

type PgError = { message?: string; details?: string; hint?: string; code?: string } | null;

/**
 * Remove one optional column from `payload` if PostgREST is complaining that
 * it doesn't exist. Returns true when something was removed, meaning the write
 * is worth retrying.
 */
function dropUnknownColumn(payload: Record<string, unknown>, error: PgError): boolean {
  if (!error) return false;
  const text = `${error.message ?? ""} ${error.details ?? ""} ${error.hint ?? ""}`.toLowerCase();
  // PostgREST says: "Could not find the 'expected_bytes' column of
  // 'full_videos' in the schema cache".
  const missingColumn =
    text.includes("column") || text.includes("schema cache") || error.code === "PGRST204";
  if (!missingColumn) return false;

  for (const col of OPTIONAL_COLUMNS) {
    if (text.includes(col) && col in payload) {
      delete payload[col];
      // A paid row without its price violates the check constraint, so drop
      // both together if the price column is the one missing.
      if (col === "price_cents") delete payload["is_paid"];
      return true;
    }
  }
  return false;
}

/** `status = 'failed'` needs the widened check constraint to exist. */
function isStatusConstraintError(error: PgError): boolean {
  if (!error) return false;
  const text = `${error.message ?? ""} ${error.details ?? ""}`.toLowerCase();
  return error.code === "23514" || text.includes("status_check");
}

export type CreateFullVideoInput = {
  userId: string;
  username: string;
  title: string;
  description: string;
  category: string;
  tags: string[];
  duration: number;
  videoUrl: string;
  thumbnailUrl: string | null;
  /** Defaults to `ready`; pass `processing` when the bytes are still moving. */
  status?: "processing" | "ready" | "failed" | "draft";
  /** Size of the file being uploaded, so a finished upload can be detected. */
  expectedBytes?: number | null;
  /** Sell this video. Omitted/false leaves it free. */
  isPaid?: boolean;
  /** Price in cents, required when `isPaid` is true. */
  priceCents?: number | null;
  /** Mark this video 18+. Omitted/false leaves it safe for everyone. */
  isMature?: boolean;
  /** Publish this video Private: only the creator can see it. */
  isPrivate?: boolean;
  /** File-inspected provenance; null preserves unknown legacy/unreadable media. */
  source: VideoSourceChoice | null;
  /** Uploaded and validated before the initial post is created. */
  adVideoUrl?: string | null;
  /** Canonical sound name persisted on the video row. */
  soundName?: string | null;
};

export async function createFullVideo(input: CreateFullVideoInput): Promise<FullVideo> {
  const payload: Record<string, unknown> = {
    user_id: input.userId,
    username: input.username,
    title: input.title.trim(),
    description: input.description.trim(),
    category: input.category,
    tags: input.tags,
    duration: Math.min(input.duration, MAX_FULL_VIDEO_SECONDS),
    video_url: input.videoUrl,
    thumbnail_url: input.thumbnailUrl,
    status: input.status ?? "ready",
    expected_bytes: input.expectedBytes ?? null,
    // Saved in the same write as the video and never dropped by the retries.
    ...(input.source
      ? videoSourceColumns(input.source)
      : { has_external_watermark: null, original_source: null }),
  };

  // Only write the paid columns when the video is actually for sale, so a free
  // upload never touches a column this database might not have yet.
  if (input.isPaid) {
    payload["is_paid"] = true;
    payload["price_cents"] = input.priceCents ?? null;
  }

  // Same rule for 18+: only write the column when the creator opted in.
  if (input.isMature) payload["is_mature"] = true;
  // And for Private: a public upload never writes the column at all.
  if (input.isPrivate) payload["is_private"] = true;
  if (input.adVideoUrl) payload["ad_video_url"] = input.adVideoUrl;
  if (input.soundName?.trim()) payload["sound_name"] = input.soundName.trim().slice(0, 140);

  // Retry without any column this database doesn't have yet, so posting still
  // works before the migrations are run.
  for (let attempt = 0; attempt < OPTIONAL_COLUMNS.length + 1; attempt += 1) {
    const { data, error } = await db.from("full_videos").insert(payload).select("*").single();
    if (!error) return data as FullVideo;
    if (!dropUnknownColumn(payload, error)) throw error;
  }
  throw new Error("Could not save this video. Try again.");
}

/**
 * Mark a video as finished once its bytes have landed.
 *
 * Publishing inserts the row first (so it shows up instantly) and calls this
 * when the upload completes, which is what flips `processing` to `ready` and
 * points `video_url` at the real object.
 */
/** Apply an update, dropping any column this database doesn't have yet. */
async function updateTolerant(
  id: string,
  patch: Record<string, unknown>,
): Promise<{ error: PgError }> {
  for (let attempt = 0; attempt < OPTIONAL_COLUMNS.length + 1; attempt += 1) {
    const { error } = await db.from("full_videos").update(patch).eq("id", id);
    if (!error) return { error: null };
    if (!dropUnknownColumn(patch, error)) return { error };
  }
  return { error: null };
}

export async function finalizeFullVideo(
  id: string,
  patch: { videoUrl: string; thumbnailUrl: string | null },
): Promise<void> {
  const { error } = await updateTolerant(id, {
    video_url: patch.videoUrl,
    thumbnail_url: patch.thumbnailUrl,
    status: "ready",
  });
  if (error) throw error;
}

/**
 * Record that an upload will never finish on its own.
 *
 * Without this the row sat on `processing` forever: invisible to everyone
 * else, unplayable for the owner, and with no way to retry or remove it. Now
 * it becomes `failed` with a reason the owner can act on.
 */
export async function markFullVideoFailed(id: string, reason: string): Promise<void> {
  const trimmed = reason.slice(0, 500);
  const { error } = await updateTolerant(id, { status: "failed", upload_error: trimmed });

  // If the database still has the old check constraint, `failed` is rejected.
  // Record the reason anyway so the owner can see it, rather than losing it.
  if (isStatusConstraintError(error)) {
    await updateTolerant(id, { upload_error: trimmed });
    return;
  }
  if (error) throw error;
}

/** Put a failed video back into `processing` before a retry upload starts. */
export async function reopenFullVideo(id: string): Promise<void> {
  const { error } = await updateTolerant(id, {
    status: "processing",
    upload_error: null,
  });
  if (error) throw error;
}

/**
 * How many bytes of an object are actually in storage, or `null` if there is
 * no such object yet.
 *
 * Supabase's tus endpoint creates the object when the upload starts, so a
 * partially-uploaded file shows up here with a size smaller than the source.
 * Comparing that against `expected_bytes` is what lets the app tell "still
 * moving" apart from "finished, but the row never got updated".
 */
export async function storageObjectSize(path: string): Promise<number | null> {
  const slash = path.lastIndexOf("/");
  const dir = slash === -1 ? "" : path.slice(0, slash);
  const name = slash === -1 ? path : path.slice(slash + 1);

  const { data, error } = await supabase.storage
    .from(FULL_VIDEO_BUCKET)
    .list(dir, { search: name, limit: 100 });
  if (error) return null;

  const hit = (data ?? []).find((entry) => entry.name === name);
  if (!hit) return null;

  // Supabase exposes the size under `metadata.size` on the storage API.
  const size = (hit as { metadata?: { size?: number } }).metadata?.size;
  return typeof size === "number" ? size : null;
}

/**
 * Where an upload will live in storage.
 *
 * Computed *before* the upload starts so the row can be inserted — and the
 * video shown — while the bytes are still in flight.
 */
export function fullVideoObjectPath(userId: string, fileName: string): string {
  const safe = fileName.replace(/[^a-zA-Z0-9._-]/g, "_");
  return `${userId}/full/${Date.now()}-${safe}`;
}

/**
 * Upload the chosen video and thumbnail and return their `storage:` refs.
 *
 * The thumbnail is a few hundred KB and the video can be hundreds of MB, so
 * they go up **at the same time** — waiting for the video before starting a
 * 200 KB image wasted a whole round trip on every publish.
 */
export async function uploadFullVideoFiles(
  file: File,
  thumbnail: Blob | null,
  userId: string,
  onProgress: ProgressHandler,
  opts: { videoPath?: string } = {},
): Promise<{ videoUrl: string; thumbnailUrl: string | null }> {
  const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
  const stamp = Date.now();
  // The caller may have reserved a path before inserting the row, so the row
  // and the upload agree on where the file will end up.
  const videoPath = opts.videoPath ?? `${userId}/full/${stamp}-${safe}`;

  const thumbPromise: Promise<string | null> = thumbnail
    ? supabase.storage
        .from(FULL_VIDEO_BUCKET)
        .upload(`${userId}/full/${stamp}-thumb.jpg`, thumbnail, {
          contentType: "image/jpeg",
          upsert: true,
        })
        .then(({ error }) => (error ? null : `${STORAGE_PREFIX}${userId}/full/${stamp}-thumb.jpg`))
        .catch(() => null)
    : Promise.resolve(null);

  const [, thumbnailUrl] = await Promise.all([
    uploadWithProgress(FULL_VIDEO_BUCKET, videoPath, file, onProgress),
    thumbPromise,
  ]);

  return { videoUrl: `${STORAGE_PREFIX}${videoPath}`, thumbnailUrl };
}

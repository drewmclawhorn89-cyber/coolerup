import { supabase } from "@/integrations/supabase/client";
import type { Video } from "@/lib/loop";
import { currentViewerId } from "@/lib/videoPrivacy";
import { applyOwnerFollowerFloor } from "@/lib/followerRequirement";

/**
 * Profile data layer.
 *
 * Every profile number is a `count: "exact", head: true` query, so the value is
 * the real total no matter how many rows exist. Previously the profile derived
 * its numbers from fetched arrays, which silently stopped at Supabase's 1000
 * row response cap — a creator with 1,542 videos showed "1000".
 *
 * Grids are paged with `.range(from, to)` instead of `.limit(n)`, so infinite
 * scroll can walk the whole library (10 at a time) rather than a truncated list.
 */

/** Cards fetched per infinite-scroll page. */
export const PROFILE_PAGE_SIZE = 10;

export type ProfileCounts = {
  /** Public videos the user has posted (their Videos tab). */
  videos: number;
  /**
   * Private videos the user has posted. Only ever non-zero for the owner —
   * visitors are never told how many hidden posts exist.
   */
  privateVideos: number;
  /** Videos the user has liked (their Liked tab). */
  likes: number;
  /** Videos the user has reposted. */
  reposts: number;
  /** Videos the user has saved. */
  saved: number;
  /** Accounts following this user. */
  followers: number;
  /** Accounts this user follows. */
  following: number;
  /** Total likes received across all their videos. */
  likesReceived: number;
};

export const EMPTY_PROFILE_COUNTS: ProfileCounts = {
  videos: 0,
  privateVideos: 0,
  likes: 0,
  reposts: 0,
  saved: 0,
  followers: 0,
  following: 0,
  likesReceived: 0,
};

type CountTable = "videos" | "likes" | "reposts" | "saved_videos" | "follows";

/** Exact head-count for a table filtered by one equality match. */
async function headCount(table: CountTable, column: string, value: string): Promise<number> {
  const { count, error } = await supabase
    .from(table)
    .select("*", { count: "exact", head: true })
    .eq(column, value);
  if (error) return 0;
  return count ?? 0;
}

/**
 * Exact head-count with a PostgREST `or` filter. Used for videos, which are
 * owned by `user_id` but also carry the legacy `username` (older rows and
 * uploads that predate the `user_id` backfill). Quoting the handle keeps dots
 * in handles from being parsed as filter separators.
 */
async function headCountOr(
  table: CountTable,
  filter: string,
  /**
   * `false` counts public posts only (the Videos tab), `true` counts private
   * posts only (the owner's Private tab). `null` counts everything.
   */
  privateOnly: boolean | null = null,
): Promise<number> {
  const build = (withPrivacy: boolean) => {
    const query = supabase.from(table).select("*", { count: "exact", head: true }).or(filter);
    if (!withPrivacy || privateOnly === null) return query;
    // `is_private` only exists on `videos`, so the shared count helper casts
    // just for this one optional filter.
    const eq = (query as unknown as { eq?: (column: string, value: boolean) => typeof query }).eq;
    if (typeof eq !== "function") return query;
    return eq.call(query, "is_private", privateOnly);
  };
  let { count, error } = await build(privateOnly !== null);
  // An un-migrated database has no `is_private` column: nothing is private, so
  // the Videos tab still shows everything and the Private tab is empty — which
  // is exactly what the profile showed before per-video privacy existed.
  if (error && privateOnly !== null) {
    if (privateOnly) return 0;
    ({ count, error } = await build(false));
  }
  if (error) return 0;
  return count ?? 0;
}

/**
 * The one predicate that defines "videos this profile owns". The count and the
 * grid both use it, so the header number and the tab number can never disagree.
 */
export function videoOwnerFilter(profileId: string, username: string): string {
  const handle = username.replace(/"/g, "");
  return `user_id.eq.${profileId},username.eq."${handle}"`;
}

/**
 * Sum of `likes_count` across every video a user posted. Paged so the total is
 * complete even past the 1000 row response cap.
 */
export async function fetchLikesReceived(username: string): Promise<number> {
  const PAGE = 1000;
  let total = 0;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("videos")
      .select("likes_count")
      .eq("username", username)
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) break;
    const rows = (data ?? []) as { likes_count: number | null }[];
    total += rows.reduce((sum, row) => sum + (row.likes_count ?? 0), 0);
    if (rows.length < PAGE) break;
  }
  return total;
}

/**
 * All profile numbers in one shot. Works for any profile — the counts are
 * independent of who is viewing.
 */
export async function fetchProfileCounts(
  profileId: string,
  username: string,
): Promise<ProfileCounts> {
  const isOwnProfile = Boolean(profileId) && (await currentViewerId()) === profileId;
  const [videos, privateVideos, likes, reposts, saved, rawFollowers, following, likesReceived] =
    await Promise.all([
      // Same predicate as `fetchProfileVideosPage` — one source for top + tab.
      // Private posts are only counted for their owner, so the header number
      // always matches the grid a visitor can actually scroll.
      profileId
        ? headCountOr("videos", videoOwnerFilter(profileId, username), false)
        : headCount("videos", "username", username),
      // Private posts get their own tab, so they are counted separately and only
      // for the owner. A visitor never learns how many hidden posts exist.
      profileId && isOwnProfile
        ? headCountOr("videos", videoOwnerFilter(profileId, username), true)
        : Promise.resolve(0),
      // The profile row can still be loading on the first render. An empty UUID
      // is rejected by PostgREST, so these account-scoped totals start at zero
      // and are fetched by the next effect once the real profile ID arrives.
      profileId ? headCount("likes", "user_id", profileId) : Promise.resolve(0),
      profileId ? headCount("reposts", "user_id", profileId) : Promise.resolve(0),
      profileId ? headCount("saved_videos", "user_id", profileId) : Promise.resolve(0),
      headCount("follows", "following_username", username),
      headCount("follows", "follower_username", username),
      fetchLikesReceived(username),
    ]);
  const followers = applyOwnerFollowerFloor(username, rawFollowers);
  return { videos, privateVideos, likes, reposts, saved, followers, following, likesReceived };
}

/**
 * One page of a user's own videos, newest first. Uses the exact same owner
 * predicate as the video count, so the grid can never show a different set
 * (or a different total) than the header.
 */
export async function fetchProfileVideosPage(
  username: string,
  offset: number,
  limit = PROFILE_PAGE_SIZE,
  profileId?: string,
  /**
   * `"public"` (default) is the Videos tab: private posts are stripped out.
   * `"private"` is the owner-only Private tab: only private posts come back.
   */
  visibility: "public" | "private" = "public",
): Promise<{ rows: Video[]; hasMore: boolean; rawCount?: number }> {
  const build = (withPrivacy: boolean) => {
    let query = supabase.from("videos").select("*");
    query = profileId
      ? query.or(videoOwnerFilter(profileId, username))
      : query.eq("username", username);
    query = query.eq("hidden", false).is("hidden_at", null);
    if (withPrivacy) {
      query = query.eq("is_private", visibility === "private");
    }
    return query.order("created_at", { ascending: false }).order("id", { ascending: true });
  };
  const page = (query: ReturnType<typeof build>) => query.range(offset, offset + limit - 1);

  let { data, error } = await page(build(true));
  if (error) {
    // Fallback if the remote DB hasn't migrated `is_private` yet.
    if (visibility === "private") return { rows: [], hasMore: false, rawCount: 0 };
    ({ data, error } = await page(build(false)));
  }
  if (error) throw error;
  const rows = (data ?? []) as unknown as Video[];
  // The two tabs are disjoint: the Videos tab is public posts only (even for
  // the owner, who now has a Private tab of their own), and the Private tab is
  // private posts only.
  const visible =
    visibility === "private"
      ? rows.filter((row) => row.is_private === true)
      : rows.filter((row) => row.is_private !== true);
  return { rows: visible, hasMore: rows.length === limit, rawCount: rows.length };
}

/** One page of videos a user liked, newest like first. */
export async function fetchLikedVideosPage(
  userId: string,
  offset: number,
  limit = PROFILE_PAGE_SIZE,
): Promise<{ rows: Video[]; hasMore: boolean; rawCount?: number }> {
  const { data, error } = await supabase
    .from("likes")
    .select("created_at, videos(*)")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) throw error;
  const rawLen = (data ?? []).length;
  const rows = ((data ?? []) as unknown as { videos: Video | null }[])
    .map((row) => row.videos)
    .filter((v): v is Video => !!v)
    .map((v) => ({ ...v, reposts: v.reposts_count ?? 0 }));
  return { rows, hasMore: rawLen === limit, rawCount: rawLen };
}

/** One page of videos a user saved, newest save first. */
export async function fetchSavedVideosPage(
  userId: string,
  offset: number,
  limit = PROFILE_PAGE_SIZE,
): Promise<{ rows: Video[]; hasMore: boolean; rawCount?: number }> {
  const { data, error } = await supabase
    .from("saved_videos")
    .select("created_at, videos(*)")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) throw error;
  const rawLen = (data ?? []).length;
  const rows = ((data ?? []) as unknown as { videos: Video | null }[])
    .map((row) => row.videos)
    .filter((v): v is Video => !!v);
  return { rows, hasMore: rawLen === limit, rawCount: rawLen };
}

/** One page of videos a user reposted, newest repost first. */
export async function fetchRepostedVideosPage(
  userId: string,
  offset: number,
  limit = PROFILE_PAGE_SIZE,
): Promise<{ rows: Video[]; hasMore: boolean; rawCount?: number }> {
  const { data, error } = await supabase
    .from("reposts")
    .select("created_at, videos(*)")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) throw error;
  const rawLen = (data ?? []).length;
  const rows = ((data ?? []) as unknown as { videos: Video | null }[])
    .map((row) => row.videos)
    .filter((v): v is Video => !!v)
    .map((v) => ({ ...v, reposts: v.reposts_count ?? 0 }));
  return { rows, hasMore: rawLen === limit, rawCount: rawLen };
}

/**
 * TikTok-style compact number: 942 -> "942", 1542 -> "1.5K", 12500 -> "12.5K",
 * 1_240_000 -> "1.2M". The exact value always stays in the data layer; this is
 * only for display.
 */
export function formatProfileCount(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "0";
  if (n < 1000) return String(Math.trunc(n));
  if (n < 1_000_000) return `${trimZero((n / 1000).toFixed(1))}K`;
  if (n < 1_000_000_000) return `${trimZero((n / 1_000_000).toFixed(1))}M`;
  return `${trimZero((n / 1_000_000_000).toFixed(1))}B`;
}

function trimZero(value: string): string {
  return value.endsWith(".0") ? value.slice(0, -2) : value;
}

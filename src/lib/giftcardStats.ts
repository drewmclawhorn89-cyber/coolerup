import { supabase } from "@/integrations/supabase/client";
import { fetchFollowerCount } from "@/lib/followerRequirement";
import type { CreatorGiftCardStats } from "@/lib/giftcards";

export function emptyCreatorGiftCardStats(postsFallback = 0): CreatorGiftCardStats {
  return {
    followers: 0,
    likes: 0,
    posts: Math.max(0, Math.trunc(postsFallback)),
    views: 0,
    comments: 0,
  };
}

/**
 * Loads the signed-in user's real milestone stats (followers, likes, posts,
 * views, comments) for unlocking free gift cards. Guards every Supabase query so
 * partial test mocks and offline environments never crash.
 */
export async function fetchCreatorGiftCardStats(
  userId?: string | null,
  handle?: string | null,
  postsFallback = 0,
): Promise<CreatorGiftCardStats> {
  const cleanHandle = (handle ?? "").trim().replace(/^@+/, "");
  const fallbackPosts = Math.max(0, Math.trunc(postsFallback));

  if (!userId && !cleanHandle) {
    return emptyCreatorGiftCardStats(fallbackPosts);
  }

  let followers = 0;
  try {
    followers = await fetchFollowerCount(userId ?? null, cleanHandle || null);
  } catch {
    followers = 0;
  }

  let likes = 0;
  let views = 0;
  let comments = 0;
  let shortPosts = 0;
  let fullPosts = 0;

  if (typeof supabase?.from === "function") {
    try {
      const videoQuery = supabase
        .from("videos")
        .select("likes_count, views_count, comments_count")
        .eq("hidden", false);
      const scopedVideos = userId
        ? videoQuery.eq("user_id", userId)
        : videoQuery.eq("username", cleanHandle);
      const { data: vRows } = await scopedVideos.limit(500);
      if (Array.isArray(vRows)) {
        shortPosts = vRows.length;
        for (const row of vRows) {
          likes += Number(row?.likes_count) || 0;
          views += Number(row?.views_count) || 0;
          comments += Number(row?.comments_count) || 0;
        }
      }
    } catch {
      /* ignore partial mock / network failure */
    }

    try {
      const fullQuery = supabase.from("full_videos").select("views").eq("hidden", false);
      const scopedFull = userId
        ? fullQuery.eq("user_id", userId)
        : fullQuery.eq("username", cleanHandle);
      const { data: fRows } = await scopedFull.limit(500);
      if (Array.isArray(fRows)) {
        fullPosts = fRows.length;
        for (const row of fRows) {
          views += Number(row?.views) || 0;
        }
      }
    } catch {
      /* ignore partial mock / network failure */
    }

    // Also include comments the user posted across videos when their videos have few comments
    try {
      const commentQuery = supabase
        .from("comments")
        .select("id", { count: "exact", head: true })
        .eq("hidden", false);
      const scopedComments = userId
        ? commentQuery.eq("user_id", userId)
        : commentQuery.eq("username", cleanHandle);
      const { count } = await scopedComments;
      if (typeof count === "number" && Number.isFinite(count)) {
        comments += count;
      }
    } catch {
      /* ignore partial mock / network failure */
    }
  }

  return {
    followers: Math.max(0, Math.trunc(followers)),
    likes: Math.max(0, Math.trunc(likes)),
    posts: Math.max(fallbackPosts, shortPosts + fullPosts),
    views: Math.max(0, Math.trunc(views)),
    comments: Math.max(0, Math.trunc(comments)),
  };
}

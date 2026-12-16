import { supabase } from "@/integrations/supabase/client";
import { safeRandomUUID } from "@/lib/browserSafe";
import { notifyUser } from "@/lib/notify";
import { isImageUrl, resolveVideoUrl } from "@/lib/loop";
import { isFacebookVideoUrl } from "@/lib/facebook";
import { untypedDb } from "@/lib/untypedDb";

import {
  encodeStoryPostMeta,
  encodeStoryStyleMeta,
  parseStoryPostMeta,
  parseStoryStyleMeta,
  sanitizeStoryText,
  storyFilterCss,
  storyOriginalPostHref,
  type SharedPostStoryMeta,
  type StoryBackdropStyle,
  type StoryFilterStyle,
  type StoryStyleMeta,
  type StoryTextColor,
  type StoryTextPosition,
  type StoryTextStyle,
} from "@/lib/storyPostMeta";

export {
  encodeStoryPostMeta,
  encodeStoryStyleMeta,
  parseStoryPostMeta,
  parseStoryStyleMeta,
  sanitizeStoryText,
  storyFilterCss,
  storyOriginalPostHref,
  type SharedPostStoryMeta,
  type StoryBackdropStyle,
  type StoryFilterStyle,
  type StoryStyleMeta,
  type StoryTextColor,
  type StoryTextPosition,
  type StoryTextStyle,
};

export type Story = {
  id: string;
  username: string;
  media_url: string;
  media_type: "image" | "video";
  created_at: string;
  expires_at: string;
  likes_count?: number | null;
  views_count?: number | null;
};

export type StoryViewerEntry = {
  viewer_id: string;
  handle: string;
  display_name: string | null;
  avatar_url: string | null;
  viewed_at: string;
  liked: boolean;
  verified: boolean;
};

export type ShareablePostToStory = {
  id?: string;
  username?: string | null;
  poster_username?: string | null;
  caption?: string | null;
  title?: string | null;
  video_url: string;
  is_private?: boolean | null;
  is_paid?: boolean | null;
  is_mature?: boolean | null;
  is_youtube?: boolean | null;
  is_facebook?: boolean | null;
  facebook_url?: string | null;
  source_provider?: string | null;
  original_source?: string | null;
  is_tiktok?: boolean | null;
  tiktok_id?: string | null;
  is_live?: boolean | null;
  status?: string | null;
};

export type SharePostToStoryOptions = {
  kind?: "short" | "full";
  note?: string | null;
  bg?: StoryBackdropStyle;
};

export const STORIES_CHANGED_EVENT = "coolerup:stories-changed";
export const STORY_SEEN_EVENT = "coolerup:story-seen";
export const STORY_QUICK_REACTIONS = ["❤️", "😂", "😮", "😢", "👏", "🔥"] as const;

export type StoryTrayGroup = {
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  stories: Story[];
  hasUnviewed: boolean;
  isOwn: boolean;
};

const STORY_PREFIX = "storage:";
const SEEN_STORIES_KEY = "coolerup:seen-stories:v1";
const db = untypedDb;

export function notifyStoriesChanged(username?: string | null) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(STORIES_CHANGED_EVENT, { detail: { username } }));
}

export function getSeenStoryIds(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(SEEN_STORIES_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((id): id is string => typeof id === "string"));
  } catch {
    return new Set();
  }
}

export function markStorySeen(storyId: string): void {
  if (!storyId || typeof window === "undefined") return;
  try {
    const current = getSeenStoryIds();
    if (current.has(storyId)) return;
    const next = [...Array.from(current).slice(-299), storyId];
    window.localStorage.setItem(SEEN_STORIES_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent(STORY_SEEN_EVENT, { detail: { storyId } }));
  } catch {
    /* ignore storage errors */
  }
}

export function validatePostForStory(
  post: ShareablePostToStory,
): { ok: true; mediaUrl: string; mediaType: "image" | "video" } | { ok: false; reason: string } {
  if (post.is_private) {
    return { ok: false, reason: "Private posts can't be shared to your story" };
  }
  if (post.is_paid) {
    return { ok: false, reason: "Paid posts can't be shared to your story" };
  }
  if (post.is_mature) {
    return { ok: false, reason: "18+ posts can't be shared to your story" };
  }
  if (post.is_youtube) {
    return { ok: false, reason: "YouTube videos can't be shared to your story" };
  }
  if (
    post.is_facebook ||
    post.facebook_url ||
    post.original_source === "facebook" ||
    post.source_provider === "facebook" ||
    isFacebookVideoUrl(post.video_url)
  ) {
    return { ok: false, reason: "Facebook videos can't be shared to your story" };
  }
  if (post.is_live) {
    return { ok: false, reason: "Live streams can't be shared to your story" };
  }
  if (post.status && post.status !== "ready") {
    return { ok: false, reason: "Wait until this video finishes processing" };
  }

  const rawInput = typeof post.video_url === "string" ? post.video_url.trim() : "";
  const { rawMediaUrl: mediaUrl } = parseStoryPostMeta(rawInput);
  if (!mediaUrl) {
    return { ok: false, reason: "This post has no media to share to your story" };
  }

  if (
    post.is_tiktok &&
    post.tiktok_id &&
    !mediaUrl.startsWith(STORY_PREFIX) &&
    /(?:^|\.)tiktok\.com\//i.test(mediaUrl)
  ) {
    return { ok: false, reason: "TikTok embeds can't be shared to your story" };
  }

  return {
    ok: true,
    mediaUrl,
    mediaType: isImageUrl(mediaUrl) ? "image" : "video",
  };
}

export async function fetchStories(username: string): Promise<Story[]> {
  const { data, error } = await db
    .from("stories")
    .select("*")
    .eq("username", username)
    .gt("expires_at", new Date().toISOString())
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []) as Story[];
}

export async function postStory(file: File, username: string, style?: StoryStyleMeta) {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Sign in to post a story");
  const type = file.type.startsWith("video/") ? "video" : "image";
  const ext = file.name.split(".").pop() || (type === "video" ? "mp4" : "jpg");
  const path = `${user.id}/stories/${safeRandomUUID()}.${ext}`;
  const { error: upErr } = await supabase.storage
    .from("videos")
    .upload(path, file, { contentType: file.type });
  if (upErr) throw upErr;
  const mediaUrl = encodeStoryStyleMeta(STORY_PREFIX + path, style);
  const { error } = await db.from("stories").insert({
    user_id: user.id,
    username,
    media_type: type,
    media_url: mediaUrl,
  });
  if (error) {
    const msg = error.message ?? "";
    if (/row-level security/i.test(msg)) {
      throw new Error("Complete ID verification to post a story");
    }
    throw error;
  }
  notifyStoriesChanged(username);
}

export async function sharePostToStory(
  post: ShareablePostToStory,
  username?: string | null,
  options?: SharePostToStoryOptions,
): Promise<void> {
  const check = validatePostForStory(post);
  if (!check.ok) throw new Error(check.reason);

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Sign in to share to your story");

  let handle = username?.trim() || "";
  if (!handle) {
    const { data: profile } = await supabase
      .from("profiles")
      .select("handle")
      .eq("id", user.id)
      .maybeSingle();
    handle = profile?.handle?.trim() || "";
  }
  if (!handle) throw new Error("Finish setting up your profile to share to your story");

  const author = (post.poster_username || post.username || "").replace(/^@+/, "").trim();
  const caption = sanitizeStoryText(post.title || post.caption, 120);
  const note = sanitizeStoryText(options?.note, 120);

  const storedMediaUrl =
    post.id && author
      ? encodeStoryPostMeta(check.mediaUrl, {
          postId: post.id,
          kind: options?.kind === "full" ? "full" : "short",
          author,
          ...(caption ? { caption } : {}),
          ...(note ? { note } : {}),
          ...(options?.bg ? { bg: options.bg } : {}),
        })
      : check.mediaUrl;

  const { error } = await db.from("stories").insert({
    user_id: user.id,
    username: handle,
    media_type: check.mediaType,
    media_url: storedMediaUrl,
  });
  if (error) {
    const msg = error.message ?? "";
    if (/row-level security/i.test(msg)) {
      throw new Error("Complete ID verification to post a story");
    }
    throw error;
  }
  notifyStoriesChanged(handle);
}

export async function deleteStory(id: string) {
  const { error } = await db.from("stories").delete().eq("id", id);
  if (error) throw error;
  notifyStoriesChanged();
}

/** Story ids the signed-in user has already hearted. */
export async function fetchLikedStoryIds(): Promise<Set<string>> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return new Set<string>();
  const { data } = await db.from("story_likes").select("story_id").eq("user_id", user.id);
  return new Set(((data ?? []) as { story_id: string }[]).map((r) => r.story_id));
}

/**
 * Persist a story heart. Returns the new liked state so the caller can keep its
 * optimistic UI honest if the write fails.
 */
export async function setStoryLiked(story: Story, liked: boolean): Promise<boolean> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Sign in to like stories");

  if (liked) {
    const { error } = await db.from("story_likes").insert({ story_id: story.id, user_id: user.id });
    // 23505 = already liked, which is fine.
    if (error && error.code !== "23505") throw error;

    if (story.username) {
      const { data: owner } = await supabase
        .from("profiles")
        .select("id, handle")
        .eq("handle", story.username)
        .maybeSingle();
      if (owner && owner.id !== user.id) {
        const { data: me } = await supabase
          .from("profiles")
          .select("handle")
          .eq("id", user.id)
          .maybeSingle();
        await notifyUser({
          targetUserId: owner.id,
          actorUserId: user.id,
          type: "story_like",
          text: `${me?.handle ?? "Someone"} liked your story`,
          url: "/",
        });
      }
    }
  } else {
    const { error } = await db
      .from("story_likes")
      .delete()
      .eq("story_id", story.id)
      .eq("user_id", user.id);
    if (error) throw error;
  }
  return liked;
}

export function resolveStoryUrl(url: string): Promise<string> {
  const { rawMediaUrl } = parseStoryPostMeta(url);
  return resolveVideoUrl(rawMediaUrl);
}

const AVATAR_PREFIX = "avatars:";

function sanitizeAvatarHref(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/")) return trimmed;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

async function resolveStoryAvatarUrl(url: string | null | undefined): Promise<string | null> {
  if (!url) return null;
  if (!url.startsWith(AVATAR_PREFIX)) return sanitizeAvatarHref(url);
  try {
    const { data } = await supabase.storage
      .from("avatars")
      .createSignedUrl(url.slice(AVATAR_PREFIX.length), 60 * 60 * 6);
    return sanitizeAvatarHref(data?.signedUrl ?? null);
  } catch {
    return null;
  }
}

type StoryRpcFn = (
  fn: string,
  params?: Record<string, unknown>,
) => Promise<{ data: unknown; error: { code?: string; message?: string } | null }>;

function storyRpc(): StoryRpcFn | null {
  const rpc = (supabase as unknown as { rpc?: StoryRpcFn }).rpc;
  return typeof rpc === "function" ? rpc.bind(supabase) : null;
}

function isMissingSchemaError(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  const code = error.code ?? "";
  const msg = (error.message ?? "").toLowerCase();
  return (
    code === "PGRST202" ||
    code === "PGRST205" ||
    code === "42883" ||
    code === "42P01" ||
    msg.includes("could not find the function") ||
    msg.includes("could not find the table") ||
    (msg.includes("relation") && msg.includes("does not exist")) ||
    (msg.includes("function") && msg.includes("does not exist"))
  );
}

/** Records a view for someone else's story; server prevents self-views and duplicates. */
export async function recordStoryView(storyId: string): Promise<void> {
  if (!storyId) return;
  try {
    const rpc = storyRpc();
    if (rpc) {
      const { error } = await rpc("record_story_view", { _story_id: storyId });
      if (!error || !isMissingSchemaError(error)) return;
    }

    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return;
    await db
      .from("story_views")
      .upsert(
        { story_id: storyId, viewer_id: user.id, viewed_at: new Date().toISOString() },
        { onConflict: "story_id,viewer_id" },
      );
  } catch {
    /* view tracking should never interrupt playback */
  }
}

async function hydrateFallbackViewers(
  entries: Array<{ viewer_id: string; viewed_at: string; liked: boolean }>,
): Promise<StoryViewerEntry[]> {
  if (entries.length === 0) return [];
  const ids = Array.from(new Set(entries.map((e) => e.viewer_id)));
  const { data: profiles } = await supabase
    .from("profiles")
    .select("id, handle, username, display_name, avatar_url")
    .in("id", ids);

  const byId = new Map<
    string,
    { handle: string; display_name: string | null; avatar_url: string | null }
  >();
  for (const row of (profiles ?? []) as Array<{
    id?: string | null;
    handle?: string | null;
    username?: string | null;
    display_name?: string | null;
    avatar_url?: string | null;
  }>) {
    if (!row.id) continue;
    const rawHandle = (row.handle || row.username || "").replace(/^@+/, "").trim();
    if (!rawHandle) continue;
    byId.set(row.id, {
      handle: rawHandle,
      display_name: row.display_name?.trim() ? row.display_name.trim() : null,
      avatar_url: row.avatar_url ?? null,
    });
  }

  const hydrated = await Promise.all(
    entries.map(async (entry): Promise<StoryViewerEntry | null> => {
      const profile = byId.get(entry.viewer_id);
      if (!profile) return null;
      return {
        viewer_id: entry.viewer_id,
        handle: profile.handle,
        display_name: profile.display_name,
        avatar_url: await resolveStoryAvatarUrl(profile.avatar_url),
        viewed_at: entry.viewed_at,
        liked: entry.liked,
        verified: false,
      };
    }),
  );

  return hydrated.filter((item): item is StoryViewerEntry => item !== null);
}

/** Fetches the ordered list of people who viewed one of the signed-in user's stories. */
export async function fetchStoryViewers(storyId: string): Promise<StoryViewerEntry[]> {
  if (!storyId) return [];
  const rpc = storyRpc();
  if (rpc) {
    const { data, error } = await rpc("get_story_viewers", { _story_id: storyId });
    if (!error && Array.isArray(data)) {
      const rows = data as Array<{
        viewer_id?: string | null;
        handle?: string | null;
        display_name?: string | null;
        avatar_url?: string | null;
        viewed_at?: string | null;
        liked?: boolean | null;
        verified?: boolean | null;
      }>;

      return Promise.all(
        rows
          .filter(
            (r) =>
              typeof r.viewer_id === "string" &&
              typeof r.handle === "string" &&
              r.handle.trim() !== "",
          )
          .map(async (r): Promise<StoryViewerEntry> => ({
            viewer_id: r.viewer_id as string,
            handle: (r.handle as string).replace(/^@+/, "").trim(),
            display_name:
              typeof r.display_name === "string" && r.display_name.trim()
                ? r.display_name.trim()
                : null,
            avatar_url: await resolveStoryAvatarUrl(r.avatar_url),
            viewed_at: typeof r.viewed_at === "string" ? r.viewed_at : new Date().toISOString(),
            liked: r.liked === true,
            verified: r.verified === true,
          })),
      );
    }
    if (error && !isMissingSchemaError(error)) {
      throw error;
    }
  }

  // Fallback when get_story_viewers RPC is not yet deployed: merge story_views + story_likes.
  const [{ data: viewRows, error: viewsError }, { data: likeRows }] = await Promise.all([
    db
      .from("story_views")
      .select("viewer_id, viewed_at")
      .eq("story_id", storyId)
      .order("viewed_at", { ascending: false }),
    db
      .from("story_likes")
      .select("user_id, created_at")
      .eq("story_id", storyId)
      .order("created_at", { ascending: false }),
  ]);

  if (viewsError && !isMissingSchemaError(viewsError)) {
    throw viewsError;
  }

  const likesList = (likeRows ?? []) as Array<{ user_id?: string; created_at?: string }>;
  const likedIds = new Set(likesList.map((r) => r.user_id).filter(Boolean) as string[]);

  if (!viewsError && Array.isArray(viewRows)) {
    const merged = new Map<string, { viewer_id: string; viewed_at: string; liked: boolean }>();
    for (const row of viewRows as Array<{ viewer_id?: string; viewed_at?: string }>) {
      if (!row.viewer_id) continue;
      merged.set(row.viewer_id, {
        viewer_id: row.viewer_id,
        viewed_at: row.viewed_at ?? new Date().toISOString(),
        liked: likedIds.has(row.viewer_id),
      });
    }
    for (const like of likesList) {
      if (!like.user_id || merged.has(like.user_id)) continue;
      merged.set(like.user_id, {
        viewer_id: like.user_id,
        viewed_at: like.created_at ?? new Date().toISOString(),
        liked: true,
      });
    }
    return hydrateFallbackViewers(Array.from(merged.values()));
  }

  // If story_views table itself doesn't exist yet, fall back cleanly to likers.
  return hydrateFallbackViewers(
    likesList
      .filter((r): r is { user_id: string; created_at?: string } => typeof r.user_id === "string")
      .map((r) => ({
        viewer_id: r.user_id,
        viewed_at: r.created_at ?? new Date().toISOString(),
        liked: true,
      })),
  );
}

export function formatStoryViewTime(iso: string, nowMs = Date.now()): string {
  const at = new Date(iso).getTime();
  if (!Number.isFinite(at)) return "";
  const diffSec = Math.max(1, Math.floor((nowMs - at) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

/** Fetches active stories for the viewer and accounts they follow, grouped like TikTok's Story Tray. */
export async function fetchFollowingStories(
  followingHandles: string[],
  ownHandle?: string | null,
): Promise<StoryTrayGroup[]> {
  const cleanOwn = ownHandle?.replace(/^@+/, "").trim() || null;
  const handles = Array.from(
    new Set(
      [
        ...(cleanOwn ? [cleanOwn] : []),
        ...followingHandles.map((h) => h.replace(/^@+/, "").trim()).filter(Boolean),
      ].slice(0, 80),
    ),
  );
  if (handles.length === 0) return [];

  const { data, error } = await db
    .from("stories")
    .select("*")
    .in("username", handles)
    .gt("expires_at", new Date().toISOString())
    .order("created_at", { ascending: true });
  if (error || !Array.isArray(data) || data.length === 0) return [];

  const byUser = new Map<string, Story[]>();
  for (const row of data as Story[]) {
    if (!row?.username) continue;
    const list = byUser.get(row.username) ?? [];
    list.push(row);
    byUser.set(row.username, list);
  }

  const activeUsers = Array.from(byUser.keys());
  if (activeUsers.length === 0) return [];

  const { data: profiles } = await supabase
    .from("profiles")
    .select("handle, display_name, avatar_url")
    .in("handle", activeUsers);

  const profileMap = new Map<string, { display_name: string | null; avatar_url: string | null }>();
  for (const p of (profiles ?? []) as Array<{
    handle?: string | null;
    display_name?: string | null;
    avatar_url?: string | null;
  }>) {
    if (!p.handle) continue;
    profileMap.set(p.handle, {
      display_name: p.display_name?.trim() ? p.display_name.trim() : null,
      avatar_url: p.avatar_url ?? null,
    });
  }

  const seen = getSeenStoryIds();
  const groups = await Promise.all(
    activeUsers.map(async (username): Promise<StoryTrayGroup> => {
      const userStories = byUser.get(username) ?? [];
      const info = profileMap.get(username);
      const isOwn = cleanOwn ? username.toLowerCase() === cleanOwn.toLowerCase() : false;
      return {
        username,
        displayName: info?.display_name ?? null,
        avatarUrl: await resolveStoryAvatarUrl(info?.avatar_url),
        stories: userStories,
        hasUnviewed: isOwn ? false : userStories.some((s) => !seen.has(s.id)),
        isOwn,
      };
    }),
  );

  return groups.sort((a, b) => {
    if (a.isOwn !== b.isOwn) return a.isOwn ? -1 : 1;
    if (a.hasUnviewed !== b.hasUnviewed) return a.hasUnviewed ? -1 : 1;
    const aLatest = a.stories[a.stories.length - 1]?.created_at ?? "";
    const bLatest = b.stories[b.stories.length - 1]?.created_at ?? "";
    return bLatest.localeCompare(aLatest);
  });
}

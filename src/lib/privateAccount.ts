import { supabase } from "@/integrations/supabase/client";
import { resolveAvatarUrl } from "@/components/EditProfileDialog";
import { notifyUser } from "@/lib/notify";
import { sendNotificationPush } from "@/lib/push.functions";
import { applyOwnerFollowerFloor } from "@/lib/followerRequirement";

export const PRIVATE_ACCOUNT_CHANGED_EVENT = "coolerup:private-account-changed";
export const FOLLOW_REQUESTS_CHANGED_EVENT = "coolerup:follow-requests-changed";

export type FollowRelationStatus = "none" | "requested" | "following";

export type FollowRequestRow = {
  id: string;
  requester_id: string;
  requester_username: string;
  target_id: string;
  target_username: string;
  status: "pending" | "approved" | "declined";
  created_at: string;
  updated_at: string;
  display_name?: string | null;
  avatar_url?: string | null;
  cover_url?: string | null;
  cover_hidden?: boolean | null;
};

function cleanHandle(raw: string | null | undefined): string {
  return (raw ?? "").trim().replace(/^@+/, "").toLowerCase();
}

function isMissingSchemaError(
  err: { code?: string | undefined; message?: string | undefined } | null | undefined,
): boolean {
  if (!err) return false;
  const code = err.code ?? "";
  const msg = (err.message ?? "").toLowerCase();
  return (
    code === "42703" ||
    code === "42P01" ||
    code === "PGRST202" ||
    code === "PGRST204" ||
    code === "42883" ||
    msg.includes("does not exist") ||
    msg.includes("schema cache") ||
    msg.includes("could not find the function")
  );
}

/**
 * Pure check for whether a viewer may see a profile's videos, likes, reposts,
 * follower/following lists, and comments on its videos.
 */
export function canViewAccountContent(params: {
  isPrivate: boolean | null | undefined;
  isOwn: boolean;
  isFollowing: boolean;
}): boolean {
  if (!params.isPrivate) return true;
  return params.isOwn || params.isFollowing;
}

/** Reads `profiles.is_private` by account user_id (defaults to false = Public). */
export async function fetchPrivateAccount(userId: string | null | undefined): Promise<boolean> {
  if (!userId) return false;
  try {
    const { data, error } = await supabase
      .from("profiles")
      .select("is_private")
      .eq("id", userId)
      .maybeSingle();
    if (!error && data && typeof (data as { is_private?: unknown }).is_private === "boolean") {
      return Boolean((data as { is_private?: boolean }).is_private);
    }
    if (error && isMissingSchemaError(error)) {
      const { data: userData } = await supabase.auth.getUser();
      const meta = userData?.user?.user_metadata?.["is_private"];
      return meta === true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Persists Private Account ON/OFF to the user's account (`profiles.is_private`).
 * Never deletes existing followers when turning Private ON.
 * Switching Private OFF -> Public automatically approves pending Follow Requests.
 */
export async function setPrivateAccount(
  userId: string | null | undefined,
  enabled: boolean,
  targetHandle?: string | null,
): Promise<{ ok: boolean; error?: string }> {
  if (!userId) return { ok: false, error: "Sign in to change privacy settings" };

  let persisted = false;
  try {
    const { error } = await supabase
      .from("profiles")
      .update({ is_private: enabled })
      .eq("id", userId);
    if (!error) {
      persisted = true;
    } else if (!isMissingSchemaError(error)) {
      return { ok: false, error: error.message };
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Couldn't update privacy setting",
    };
  }

  // Keep user metadata synced as a cross-device fallback on unmigrated schemas.
  try {
    await supabase.auth.updateUser({ data: { is_private: enabled } });
  } catch {
    /* best-effort metadata mirror */
  }

  // Belt & braces: if switching Private -> Public, ensure pending requests are
  // approved even if the DB trigger hasn't been deployed yet.
  if (!enabled) {
    try {
      const resolvedHandle =
        cleanHandle(targetHandle) ||
        cleanHandle(
          (await supabase.from("profiles").select("handle").eq("id", userId).maybeSingle()).data
            ?.handle,
        );
      if (resolvedHandle) {
        const { data: pending } = await supabase
          .from("follow_requests")
          .select("id, requester_id, requester_username")
          .eq("target_id", userId)
          .eq("status", "pending");

        const list = (pending ?? []) as Pick<
          FollowRequestRow,
          "id" | "requester_id" | "requester_username"
        >[];
        if (list.length > 0) {
          for (const req of list) {
            const { data: existing } = await supabase
              .from("follows")
              .select("id")
              .eq("follower_id", req.requester_id)
              .eq("following_username", resolvedHandle)
              .maybeSingle();
            if (!existing) {
              await supabase.from("follows").insert({
                follower_id: req.requester_id,
                follower_username: req.requester_username,
                following_username: resolvedHandle,
              });
            }
          }
          await supabase
            .from("follow_requests")
            .update({ status: "approved", updated_at: new Date().toISOString() })
            .eq("target_id", userId)
            .eq("status", "pending");
          await supabase
            .from("notifications")
            .update({ read: true })
            .eq("target_user_id", userId)
            .eq("type", "follow_request");
        }
      }
    } catch {
      /* DB trigger handles atomic auto-approval when migration is applied */
    }
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(PRIVATE_ACCOUNT_CHANGED_EVENT, { detail: { userId, isPrivate: enabled } }),
    );
    window.dispatchEvent(new Event(FOLLOW_REQUESTS_CHANGED_EVENT));
  }

  return persisted ? { ok: true } : { ok: true };
}

/** Reads whether viewer currently follows, has a pending request for, or neither on targetHandle. */
export async function getFollowRelation(
  viewerId: string | null | undefined,
  targetUsername: string,
): Promise<FollowRelationStatus> {
  const cleanTarget = cleanHandle(targetUsername);
  if (!viewerId || !cleanTarget) return "none";

  const { data: followRow } = await supabase
    .from("follows")
    .select("id")
    .eq("follower_id", viewerId)
    .ilike("following_username", cleanTarget)
    .limit(1)
    .maybeSingle();

  if (followRow) return "following";

  try {
    const { data: reqRow } = await supabase
      .from("follow_requests")
      .select("id")
      .eq("requester_id", viewerId)
      .ilike("target_username", cleanTarget)
      .eq("status", "pending")
      .limit(1)
      .maybeSingle();
    if (reqRow) return "requested";
  } catch {
    /* ignore on unmigrated schema */
  }

  return "none";
}

/** Batch reads followed handles and pending requested handles for Search results. */
export async function getFollowRelationMap(
  viewerId: string | null | undefined,
): Promise<{ following: Set<string>; requested: Set<string> }> {
  if (!viewerId) return { following: new Set(), requested: new Set() };

  const [followRes, reqRes] = await Promise.all([
    supabase.from("follows").select("following_username").eq("follower_id", viewerId),
    supabase
      .from("follow_requests")
      .select("target_username")
      .eq("requester_id", viewerId)
      .eq("status", "pending"),
  ]);

  const following = new Set(
    (followRes.data ?? []).map((r) => cleanHandle(r.following_username)).filter(Boolean),
  );
  const requested = new Set(
    ((reqRes.data ?? []) as { target_username?: string | null }[])
      .map((r) => cleanHandle(r.target_username))
      .filter(Boolean),
  );
  return { following, requested };
}

/** Cancels a pending Follow Request sent by requesterId to targetUsername. */
export async function cancelFollowRequest(
  requesterId: string,
  targetUsername: string,
): Promise<{ ok: boolean; error?: string }> {
  const cleanTarget = cleanHandle(targetUsername);
  if (!requesterId || !cleanTarget) return { ok: false, error: "Invalid request" };

  try {
    const { data: reqRow } = await supabase
      .from("follow_requests")
      .select("id, target_id")
      .eq("requester_id", requesterId)
      .ilike("target_username", cleanTarget)
      .eq("status", "pending")
      .maybeSingle();

    const { error } = await supabase
      .from("follow_requests")
      .delete()
      .eq("requester_id", requesterId)
      .ilike("target_username", cleanTarget)
      .eq("status", "pending");
    if (error && !isMissingSchemaError(error)) {
      return { ok: false, error: error.message };
    }

    if (reqRow?.target_id) {
      await supabase
        .from("notifications")
        .update({ read: true })
        .eq("target_user_id", reqRow.target_id)
        .eq("actor_user_id", requesterId)
        .eq("type", "follow_request");
    }

    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event(FOLLOW_REQUESTS_CHANGED_EVENT));
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Couldn't cancel request" };
  }
}

/** Sends either an immediate follow (public) or a pending Follow Request (private). */
export async function requestOrFollowUser(input: {
  followerId: string;
  followerUsername: string;
  followingUsername: string;
}): Promise<{ ok: boolean; status?: "following" | "requested"; error?: string }> {
  const followerId = input.followerId;
  const cleanFollower = cleanHandle(input.followerUsername);
  const cleanTarget = cleanHandle(input.followingUsername);

  if (!followerId) return { ok: false, error: "Sign in to follow" };
  if (!cleanTarget || cleanFollower === cleanTarget) {
    return { ok: false, error: "You can't follow yourself" };
  }

  // Prefer atomic server RPC when available.
  try {
    const { data, error } = await supabase.rpc("request_follow", {
      _target_username: cleanTarget,
    });
    if (!error && data && typeof data === "object") {
      const payload = data as {
        ok?: boolean;
        status?: "following" | "requested";
        target_id?: string;
        error?: string;
      };
      if (payload.ok === false) {
        return { ok: false, error: payload.error ?? "Couldn't follow user" };
      }
      if (payload.status === "requested" && payload.target_id) {
        // Out-of-app Web Push best-effort (DB notification already created by RPC).
        void sendNotificationPush({
          data: {
            targetUserId: payload.target_id,
            kind: "follow_request",
            title: "Follow request",
            body: `@${cleanFollower} wants to follow you`,
            url: "/",
            tag: `follow_request:${followerId}`,
          },
        }).catch(() => {});
      }
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event(FOLLOW_REQUESTS_CHANGED_EVENT));
      }
      return { ok: true, status: payload.status ?? "following" };
    }
  } catch {
    /* fallback below when RPC isn't mocked or deployed yet */
  }

  // Check whether target account is private.
  let targetId: string | null = null;
  let targetPrivate = false;
  let targetHandle = cleanTarget;
  try {
    const { data: targetProfile } = await supabase
      .from("profiles")
      .select("id, handle, is_private")
      .ilike("handle", cleanTarget)
      .maybeSingle();
    if (targetProfile) {
      targetId = targetProfile.id;
      targetHandle = targetProfile.handle || cleanTarget;
      targetPrivate = Boolean((targetProfile as { is_private?: boolean | null }).is_private);
    }
  } catch {
    /* ignore */
  }

  if (targetPrivate && targetId) {
    const { error: reqErr } = await supabase.from("follow_requests").upsert(
      {
        requester_id: followerId,
        requester_username: cleanFollower,
        target_id: targetId,
        target_username: targetHandle,
        status: "pending",
        updated_at: new Date().toISOString(),
      },
      { onConflict: "requester_id,target_id" },
    );
    if (reqErr && !isMissingSchemaError(reqErr)) {
      return { ok: false, error: reqErr.message };
    }
    await notifyUser({
      targetUserId: targetId,
      actorUserId: followerId,
      type: "follow_request",
      text: `@${cleanFollower} wants to follow you`,
      url: "/",
      title: "Follow request",
    });
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event(FOLLOW_REQUESTS_CHANGED_EVENT));
    }
    return { ok: true, status: "requested" };
  }

  const { error } = await supabase.from("follows").insert({
    follower_id: followerId,
    follower_username: cleanFollower || input.followerUsername,
    following_username: targetHandle || input.followingUsername,
  });
  if (error && error.code !== "23505") return { ok: false, error: error.message };
  return { ok: true, status: "following" };
}

/** Loads pending Follow Requests for the signed-in user's Inbox, with hydrated avatars. */
export async function fetchPendingFollowRequests(
  targetUserId: string | null | undefined,
): Promise<FollowRequestRow[]> {
  if (!targetUserId) return [];
  try {
    const { data, error } = await supabase
      .from("follow_requests")
      .select(
        "id, requester_id, requester_username, target_id, target_username, status, created_at, updated_at",
      )
      .eq("target_id", targetUserId)
      .eq("status", "pending")
      .order("created_at", { ascending: false });

    if (error || !data) return [];
    const rows = data as FollowRequestRow[];
    if (rows.length === 0) return [];

    const requesterIds = [...new Set(rows.map((r) => r.requester_id).filter(Boolean))];
    const profRes = await supabase
      .from("profiles")
      .select("id, handle, display_name, avatar_url, cover_url, cover_hidden")
      .in("id", requesterIds);
    let profiles = profRes.data;
    if (profRes.error) {
      const legacy = await supabase
        .from("profiles")
        .select("id, handle, display_name, avatar_url")
        .in("id", requesterIds);
      profiles = legacy.data as typeof profiles;
    }

    const byId = new Map<
      string,
      {
        display_name: string | null;
        avatar_url: string | null;
        cover_url: string | null;
        cover_hidden: boolean;
      }
    >();
    await Promise.all(
      (profiles ?? []).map(async (p) => {
        const row = p as {
          id: string;
          display_name: string | null;
          avatar_url: string | null;
          cover_url?: string | null;
          cover_hidden?: boolean | null;
        };
        const resolved = await resolveAvatarUrl(row.avatar_url).catch(() => null);
        byId.set(row.id, {
          display_name: row.display_name,
          avatar_url: resolved,
          cover_url: row.cover_hidden ? null : (row.cover_url ?? null),
          cover_hidden: Boolean(row.cover_hidden),
        });
      }),
    );

    return rows.map((r) => {
      const meta = byId.get(r.requester_id);
      return {
        ...r,
        display_name: meta?.display_name ?? null,
        avatar_url: meta?.avatar_url ?? null,
        cover_url: meta?.cover_url ?? null,
        cover_hidden: meta?.cover_hidden ?? false,
      };
    });
  } catch {
    return [];
  }
}

/** Approves or declines a pending Follow Request. Declining sends zero notification. */
export async function respondToFollowRequest(
  requestId: string,
  accept: boolean,
): Promise<{
  ok: boolean;
  status?: "approved" | "declined";
  requesterUsername?: string;
  error?: string;
}> {
  if (!requestId) return { ok: false, error: "Invalid request" };

  try {
    const { data, error } = await supabase.rpc("respond_follow_request", {
      _request_id: requestId,
      _accept: accept,
    });
    if (!error && data && typeof data === "object") {
      const res = data as {
        ok?: boolean;
        status?: "approved" | "declined";
        requester_username?: string;
        error?: string;
      };
      if (res.ok === false) {
        return { ok: false, error: res.error ?? "Couldn't update request" };
      }
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event(FOLLOW_REQUESTS_CHANGED_EVENT));
      }
      return {
        ok: true,
        status: res.status ?? (accept ? "approved" : "declined"),
        ...(res.requester_username ? { requesterUsername: res.requester_username } : {}),
      };
    }
  } catch {
    /* fallback below when RPC isn't available */
  }

  try {
    const { data: reqRow } = await supabase
      .from("follow_requests")
      .select("id, requester_id, requester_username, target_id, target_username")
      .eq("id", requestId)
      .maybeSingle();

    if (!reqRow) return { ok: false, error: "Follow request not found" };

    if (accept) {
      const { error: followErr } = await supabase.from("follows").insert({
        follower_id: reqRow.requester_id,
        follower_username: reqRow.requester_username,
        following_username: reqRow.target_username,
      });
      if (followErr && followErr.code !== "23505") {
        return { ok: false, error: followErr.message };
      }
    }

    const { error: updErr } = await supabase
      .from("follow_requests")
      .update({
        status: accept ? "approved" : "declined",
        updated_at: new Date().toISOString(),
      })
      .eq("id", requestId);
    if (updErr) return { ok: false, error: updErr.message };

    await supabase
      .from("notifications")
      .update({ read: true })
      .eq("target_user_id", reqRow.target_id)
      .eq("actor_user_id", reqRow.requester_id)
      .eq("type", "follow_request");

    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event(FOLLOW_REQUESTS_CHANGED_EVENT));
    }
    return {
      ok: true,
      status: accept ? "approved" : "declined",
      requesterUsername: reqRow.requester_username,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Couldn't update request" };
  }
}

/** Removes an existing follower manually (available to profile owner in Followers list). */
export async function removeFollower(params: {
  ownerHandle: string;
  followerUsername: string;
}): Promise<{ ok: boolean; error?: string }> {
  const follower = cleanHandle(params.followerUsername);
  const owner = cleanHandle(params.ownerHandle);
  if (!follower || !owner) return { ok: false, error: "Invalid follower" };

  try {
    const { data, error } = await supabase.rpc("remove_follower", {
      _follower_username: follower,
    });
    if (!error && data && typeof data === "object") {
      const res = data as { ok?: boolean; error?: string };
      if (res.ok === false) return { ok: false, error: res.error ?? "Couldn't remove follower" };
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event(FOLLOW_REQUESTS_CHANGED_EVENT));
      }
      return { ok: true };
    }
  } catch {
    /* fallback below */
  }

  const { error } = await supabase
    .from("follows")
    .delete()
    .ilike("following_username", owner)
    .ilike("follower_username", follower);
  if (error) return { ok: false, error: error.message };

  await supabase
    .from("follow_requests")
    .delete()
    .ilike("target_username", owner)
    .ilike("requester_username", follower);

  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(FOLLOW_REQUESTS_CHANGED_EVENT));
  }
  return { ok: true };
}

/**
 * Reads follower count for a locked private profile without revealing the
 * follower/following lists or video totals.
 */
export async function fetchLockedPrivateFollowerCount(username: string): Promise<number> {
  const clean = cleanHandle(username);
  if (!clean) return 0;
  try {
    const { data, error } = await supabase.rpc(
      "profile_public_counts" as never,
      {
        _username: clean,
      } as never,
    );
    if (!error && data && typeof data === "object") {
      const n = Number((data as { followers?: unknown }).followers);
      if (Number.isFinite(n) && n >= 0) return applyOwnerFollowerFloor(clean, n);
    }
  } catch {
    /* ignore */
  }
  return applyOwnerFollowerFloor(clean, 0);
}

/**
 * Client-side defense-in-depth filter for For You / Search / Sound / Full Videos:
 * drops videos belonging to private accounts that the signed-in viewer does
 * not own or follow.
 */
export async function filterVideosForPrivacy<
  T extends { username?: string | null; user_id?: string | null },
>(videos: T[]): Promise<T[]> {
  if (videos.length === 0) return videos;
  try {
    const handles = Array.from(new Set(videos.map((v) => cleanHandle(v.username)).filter(Boolean)));
    if (handles.length === 0) return videos;

    const { data: profilesData, error: profErr } = await supabase
      .from("profiles")
      .select("id, handle, is_private")
      .in("handle", handles);

    if (profErr || !profilesData) return videos;

    const privateHandles = new Set(
      (profilesData as { id: string; handle: string; is_private?: boolean | null }[])
        .filter((p) => p.is_private === true)
        .map((p) => cleanHandle(p.handle)),
    );

    if (privateHandles.size === 0) return videos;

    const authObj = supabase.auth as unknown as {
      getSession?: () => Promise<{ data?: { session?: { user?: { id?: string } | null } | null } }>;
      getUser?: () => Promise<{ data?: { user?: { id?: string } | null } }>;
    };
    const viewerId =
      typeof authObj?.getSession === "function"
        ? ((await authObj.getSession())?.data?.session?.user?.id ?? null)
        : typeof authObj?.getUser === "function"
          ? ((await authObj.getUser())?.data?.user?.id ?? null)
          : null;

    if (!viewerId) {
      return videos.filter((v) => !privateHandles.has(cleanHandle(v.username)));
    }

    const { data: myProfile } = await supabase
      .from("profiles")
      .select("handle")
      .eq("id", viewerId)
      .maybeSingle();
    const myHandle = cleanHandle(myProfile?.handle);

    const { data: followRows } = await supabase
      .from("follows")
      .select("following_username")
      .eq("follower_id", viewerId)
      .in("following_username", Array.from(privateHandles));

    const followedPrivate = new Set(
      (followRows ?? []).map((r) => cleanHandle(r.following_username)),
    );

    return videos.filter((v) => {
      const author = cleanHandle(v.username);
      if (!author || !privateHandles.has(author)) return true;
      if (v.user_id && v.user_id === viewerId) return true;
      if (myHandle && author === myHandle) return true;
      return followedPrivate.has(author);
    });
  } catch {
    return videos;
  }
}

/**
 * Checks whether a video's comments should be hidden because the video owner is
 * private and the current viewer is neither the owner nor an approved follower.
 * Note: this inspects ONLY the video owner's privacy, so comments written by a
 * private user on another user's public video remain visible.
 */
export async function isVideoOwnerPrivateAndLocked(
  videoId: string,
  viewerId: string | null | undefined,
  table: "videos" | "full_videos" = "videos",
): Promise<boolean> {
  if (!videoId) return false;
  try {
    const { data: videoRow } = await supabase
      .from(table)
      .select("user_id, username")
      .eq("id", videoId)
      .maybeSingle();
    const ownerUsername = cleanHandle((videoRow as { username?: string | null } | null)?.username);
    const ownerId = (videoRow as { user_id?: string | null } | null)?.user_id ?? null;

    if (viewerId && ownerId && viewerId === ownerId) return false;
    if (!ownerUsername && !ownerId) return false;

    const profQuery = ownerId
      ? supabase.from("profiles").select("id, handle, is_private").eq("id", ownerId).maybeSingle()
      : supabase
          .from("profiles")
          .select("id, handle, is_private")
          .ilike("handle", ownerUsername)
          .maybeSingle();
    const { data: prof, error: profErr } = await profQuery;
    if (profErr || !prof) return false;

    const isPrivate = Boolean((prof as { is_private?: boolean | null }).is_private);
    if (!isPrivate) return false;
    if (viewerId && prof.id === viewerId) return false;
    if (!viewerId) return true;

    const { data: followRow } = await supabase
      .from("follows")
      .select("id")
      .eq("follower_id", viewerId)
      .ilike("following_username", prof.handle)
      .limit(1)
      .maybeSingle();

    return !followRow;
  } catch {
    return false;
  }
}

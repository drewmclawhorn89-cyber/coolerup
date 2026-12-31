import { isFollowing } from "@/lib/follow";
import type { FollowRelationStatus } from "@/lib/privateAccount";

/** Only accepted follows in both directions make a friendship. */
export function areProfileFriends(status: FollowRelationStatus, followsViewer: boolean): boolean {
  return status === "following" && followsViewer;
}

export async function profileFollowsViewer(
  profileId: string | null,
  viewerHandle: string | null,
): Promise<boolean> {
  if (!profileId || !viewerHandle) return false;
  return isFollowing(profileId, viewerHandle);
}

/**
 * Accepted mutual follows: handles present in both `followingHandles`
 * (accounts the viewer follows) and `followerHandles` (accounts following the
 * viewer). Pending follow requests live in a separate table and never count.
 */
export function mutualFriendHandles(
  followingHandles: readonly string[],
  followerHandles: readonly string[],
): string[] {
  const followersLower = new Set(
    followerHandles.map((h) => h.trim().toLowerCase()).filter(Boolean),
  );
  const seen = new Set<string>();
  const friends: string[] = [];
  for (const raw of followingHandles) {
    const trimmed = raw.trim();
    const lower = trimmed.toLowerCase();
    if (!lower || seen.has(lower) || !followersLower.has(lower)) continue;
    seen.add(lower);
    friends.push(trimmed);
  }
  return friends;
}

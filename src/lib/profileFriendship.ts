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

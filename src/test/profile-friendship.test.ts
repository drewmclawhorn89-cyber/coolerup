import { describe, expect, it, vi } from "vitest";
import {
  areProfileFriends,
  mutualFriendHandles,
  profileFollowsViewer,
} from "@/lib/profileFriendship";

vi.mock("@/lib/follow", () => ({ isFollowing: vi.fn() }));
import { isFollowing } from "@/lib/follow";

describe("profile friendship", () => {
  it("requires accepted follows in both directions", () => {
    expect(areProfileFriends("following", true)).toBe(true);
    expect(areProfileFriends("following", false)).toBe(false);
    expect(areProfileFriends("none", true)).toBe(false);
    expect(areProfileFriends("requested", true)).toBe(false);
  });

  it("reads the other account's follow toward the viewer", async () => {
    vi.mocked(isFollowing).mockResolvedValue(true);
    expect(await profileFollowsViewer("target-account-id", "viewer-handle")).toBe(true);
    expect(isFollowing).toHaveBeenCalledWith("target-account-id", "viewer-handle");
    vi.mocked(isFollowing).mockResolvedValue(false);
    expect(await profileFollowsViewer("target-account-id", "viewer-handle")).toBe(false);
  });

  it("does not treat a signed-out visitor or an unloaded profile as a friend", async () => {
    vi.mocked(isFollowing).mockClear();
    expect(await profileFollowsViewer(null, "viewer-handle")).toBe(false);
    expect(await profileFollowsViewer("target-account-id", null)).toBe(false);
    expect(isFollowing).not.toHaveBeenCalled();
  });

  it("derives mutual friend handles strictly from both follow directions", () => {
    expect(
      mutualFriendHandles(["alice", "bob", "CHARLIE", "alice"], ["CHARLIE", "dana", "Alice"]),
    ).toEqual(["alice", "CHARLIE"]);
    expect(mutualFriendHandles(["only_following"], ["only_follower"])).toEqual([]);
  });
});

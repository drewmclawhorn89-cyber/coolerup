import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const query = {
    select: vi.fn(), order: vi.fn(), range: vi.fn(), eq: vi.fn(), or: vi.fn(),
    then: vi.fn(),
  };
  return { query, from: vi.fn(), privacy: vi.fn(), bans: vi.fn() };
});
vi.mock("@/lib/untypedDb", () => ({ untypedDb: { from: mocks.from } }));
vi.mock("@/lib/safety", () => ({ loadBannedHandles: mocks.bans, isBannedAuthor: () => false }));
vi.mock("@/lib/privateAccount", () => ({ filterVideosForPrivacy: mocks.privacy }));

import { listFullVideos } from "@/lib/fullVideos";

describe("profile full-length videos", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.from.mockReturnValue(mocks.query);
    for (const method of [mocks.query.select, mocks.query.order, mocks.query.range, mocks.query.eq, mocks.query.or]) {
      method.mockReturnValue(mocks.query);
    }
    mocks.query.then.mockImplementation((resolve) => resolve({ data: [], error: null }));
    mocks.bans.mockResolvedValue(new Set());
    mocks.privacy.mockImplementation(async (rows) => rows);
  });

  it("loads only the profile owner's account and pages their videos", async () => {
    await listFullVideos({ authorId: "profile-owner", offset: 12, limit: 12 });
    expect(mocks.from).toHaveBeenCalledWith("full_videos");
    expect(mocks.query.eq).toHaveBeenCalledWith("user_id", "profile-owner");
    expect(mocks.query.range).toHaveBeenCalledWith(12, 23);
    expect(mocks.query.or).toHaveBeenCalledWith("status.eq.ready,status.is.null");
  });

  it("keeps taken-down videos out and applies account privacy", async () => {
    const visible = { id: "visible", username: "creator" };
    mocks.query.then.mockImplementation((resolve) => resolve({
      data: [visible, { id: "removed", hidden: true }, { id: "removed-at", hidden_at: "2026-12-03" }],
      error: null,
    }));
    expect(await listFullVideos({ authorId: "profile-owner" })).toEqual([visible]);
    expect(mocks.privacy).toHaveBeenCalledWith([visible]);
  });
});
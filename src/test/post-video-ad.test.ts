import { beforeEach, describe, expect, it, vi } from "vitest";

const { insert } = vi.hoisted(() => ({ insert: vi.fn() }));
vi.mock("@/lib/untypedDb", () => ({ untypedDb: { from: () => ({ insert }) } }));
import { createFullVideo } from "@/lib/fullVideos";

const input = {
  userId: "creator",
  username: "creator",
  title: "New video",
  description: "",
  category: "Music",
  tags: [],
  duration: 8,
  videoUrl: "storage:creator/full/main.mp4",
  thumbnailUrl: null,
  source: "coolerup" as const,
};
beforeEach(() => {
  insert.mockReset();
  insert.mockImplementation((payload: Record<string, unknown>) => ({
    select: () => ({ single: async () => ({ data: { id: "video", ...payload }, error: null }) }),
  }));
});

describe("ads at posting time", () => {
  it("includes the selected ad in the initial video insert", async () => {
    const ad = "storage:creator/full-ads/ad.mp4";
    const row = await createFullVideo({ ...input, adVideoUrl: ad });
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ ad_video_url: ad }));
    expect(row.ad_video_url).toBe(ad);
  });
  it("leaves the ad unset when posting without one", async () => {
    await createFullVideo(input);
    expect(insert).toHaveBeenCalledTimes(1);
    expect(insert.mock.calls[0]?.[0]).not.toHaveProperty("ad_video_url");
  });
});

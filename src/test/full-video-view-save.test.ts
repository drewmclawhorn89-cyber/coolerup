import { describe, expect, it, vi } from "vitest";
const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/untypedDb", () => ({ untypedDb: { rpc } }));
import { incrementFullVideoViews } from "@/lib/fullVideos";

describe("saving full video views", () => {
  it.each(["uploaded-post", "youtube-post"])("saves views for %s", async (videoId) => {
    rpc.mockResolvedValueOnce({ error: null });
    expect(await incrementFullVideoViews(videoId)).toBe(true);
    expect(rpc).toHaveBeenCalledWith("increment_full_video_views", { video_id: videoId });
  });
  it("does not report success when the database rejects the view", async () => {
    rpc.mockResolvedValueOnce({ error: { message: "Unavailable" } });
    expect(await incrementFullVideoViews("youtube-post")).toBe(false);
  });
  it("keeps playback working on a network failure", async () => {
    rpc.mockRejectedValueOnce(new Error("Offline"));
    expect(await incrementFullVideoViews("youtube-post")).toBe(false);
  });
});
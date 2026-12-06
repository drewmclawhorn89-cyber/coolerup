import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  upload: vi.fn(),
  insert: vi.fn(),
  rpc: vi.fn(),
  ids: vi.fn(),
  rows: vi.fn(),
  watermark: vi.fn(),
  scan: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: "creator" } } }) },
    storage: { from: () => ({ upload: mocks.upload }) },
    rpc: mocks.rpc,
    from: () => ({
      insert: mocks.insert,
      select: () => ({
        eq: () => ({
          is: () => ({ order: () => ({ range: mocks.ids }) }),
        }),
      }),
    }),
  },
}));
vi.mock("@/lib/untypedDb", () => ({
  untypedDb: { from: () => ({ select: () => ({ in: mocks.rows }) }) },
}));
vi.mock("@/lib/smartWatermark", () => ({ detectExternalWatermark: mocks.watermark }));
vi.mock("@/lib/privateAccount", () => ({ filterVideosForPrivacy: async (rows: unknown[]) => rows }));
vi.mock("@/lib/safetyScan", () => ({ kickMediaScan: mocks.scan }));

import { fetchVideos, resetFeedOrder, uploadRecording, uploadVideo } from "@/lib/loop";

beforeEach(() => {
  vi.clearAllMocks();
  resetFeedOrder();
  mocks.upload.mockResolvedValue({ error: null });
  mocks.watermark.mockResolvedValue({ detected: false });
  mocks.insert.mockReturnValue({
    select: () => ({ single: async () => ({ data: { id: "new-post" }, error: null }) }),
  });
  // Optional sound creation is deliberately stalled.
  mocks.rpc.mockImplementation(() => new Promise(() => {}));
  mocks.ids.mockResolvedValue({ data: [{ id: "old-post" }], error: null });
  mocks.rows.mockImplementation(async (_column: string, ids: string[]) => ({
    data: ids.map((id) => ({ id, username: "creator", caption: "", video_url: "" })),
    error: null,
  }));
});

describe("short-feed publishing", () => {
  it.each(["file", "recording"])("returns the saved %s without waiting for original sound", async (kind) => {
    const blob = new File(["video"], "clip.mp4", { type: "video/mp4" });
    const id = await (kind === "file"
      ? uploadVideo(blob, "creator", "New clip")
      : uploadRecording(blob, "creator", "New clip"));
    expect(id).toBe("new-post");
    expect(mocks.scan).toHaveBeenCalledWith("new-post");
    expect(mocks.rpc).toHaveBeenCalledWith("create_sound_from_video", { _video_id: "new-post" });
  });

  it("includes the saved post first even when the session queue was already loaded", async () => {
    await fetchVideos(0, 1);
    await uploadVideo(new File(["video"], "clip.mp4", { type: "video/mp4" }), "creator", "New clip");
    await fetchVideos(0, 1);
    expect(mocks.rows).toHaveBeenLastCalledWith("id", ["new-post"]);
    expect(mocks.ids).toHaveBeenCalledTimes(1);
  });

  it("starts transferring bytes during watermark inspection but waits for inspection before saving", async () => {
    let finishInspection: ((value: { detected: boolean }) => void) | undefined;
    mocks.watermark.mockImplementation(() => new Promise((resolve) => { finishInspection = resolve; }));
    const post = uploadVideo(new File(["video"], "clip.mp4", { type: "video/mp4" }), "creator", "New clip");
    await vi.waitFor(() => expect(mocks.upload).toHaveBeenCalledTimes(1));
    expect(mocks.insert).not.toHaveBeenCalled();
    finishInspection?.({ detected: false });
    expect(await post).toBe("new-post");
  });

  it("does not insert or promote a failed storage upload", async () => {
    mocks.upload.mockResolvedValue({ error: new Error("Upload failed") });
    await expect(uploadVideo(new File(["video"], "clip.mp4", { type: "video/mp4" }), "creator", "New clip"))
      .rejects.toThrow("Upload failed");
    expect(mocks.insert).not.toHaveBeenCalled();
    await fetchVideos(0, 1);
    expect(mocks.rows).toHaveBeenLastCalledWith("id", ["old-post"]);
  });
});
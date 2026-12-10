import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/existingWatermark", () => ({ detectExistingVideoWatermark: vi.fn() }));
import { detectExistingVideoWatermark } from "@/lib/existingWatermark";
import { detectUploadVideoSource } from "@/lib/videoSource";

describe("automatic upload provenance", () => {
  beforeEach(() => vi.resetAllMocks());
  it("recognizes TikTok metadata in file bytes without a picker", async () => {
    expect(await detectUploadVideoSource(new Blob(["ftypmp42 com.zhiliaoapp.musically"], { type: "video/mp4" }))).toBe("tiktok");
    expect(detectExistingVideoWatermark).not.toHaveBeenCalled();
  });
  it("preserves an existing visual mark on a generic uploaded file", async () => {
    vi.mocked(detectExistingVideoWatermark).mockResolvedValue(true);
    expect(await detectUploadVideoSource(new Blob(["clip"], { type: "video/mp4" }))).toBe("other");
  });
  it("classifies inspected clean media as Coolerup", async () => {
    vi.mocked(detectExistingVideoWatermark).mockResolvedValue(false);
    expect(await detectUploadVideoSource(new Blob(["clip"], { type: "video/mp4" }))).toBe("coolerup");
  });
  it("keeps unreadable files unknown rather than claiming they are clean", async () => {
    vi.mocked(detectExistingVideoWatermark).mockRejectedValue(new Error("Unreadable"));
    expect(await detectUploadVideoSource(new Blob(["clip"], { type: "video/mp4" }))).toBeNull();
  });
});
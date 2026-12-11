import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/existingWatermark", () => ({ detectExistingVideoWatermark: vi.fn() }));
import { detectExistingVideoWatermark } from "@/lib/existingWatermark";
import { detectUploadVideoSource } from "@/lib/videoSource";

describe("automatic upload provenance", () => {
  beforeEach(() => vi.resetAllMocks());
  it("keeps the app name when a visibly marked file carries TikTok metadata", async () => {
    vi.mocked(detectExistingVideoWatermark).mockResolvedValue(true);
    expect(await detectUploadVideoSource(new Blob(["ftypmp42 com.zhiliaoapp.musically"], { type: "video/mp4" }))).toBe("tiktok");
  });
  it("treats a clean picture as a Coolerup video even when the file passed through TikTok", async () => {
    vi.mocked(detectExistingVideoWatermark).mockResolvedValue(false);
    expect(await detectUploadVideoSource(new Blob(["ftypmp42 com.zhiliaoapp.musically aigc_info"], { type: "video/mp4" }))).toBe("coolerup");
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
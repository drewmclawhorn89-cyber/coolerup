import { beforeEach, describe, expect, it, vi } from "vitest";
import { hasExistingWatermark, watermarkSampleTimes } from "@/lib/existingWatermark";
import { prepareWatermarkedFile, WatermarkError, watermarkCornerAtTime } from "@/lib/watermark";

vi.mock("@/lib/existingWatermark", async (original) => ({
  ...await original<typeof import("@/lib/existingWatermark")>(),
  detectExistingVideoWatermark: vi.fn(),
}));
import { detectExistingVideoWatermark } from "@/lib/existingWatermark";

beforeEach(() => vi.resetAllMocks());

describe("Smart Watermark", () => {
  it.each(["TikTok", "Instagram", "YouTube", "Snapchat", "Kwai"])("recognizes an existing %s stamp", (text) => {
    expect(hasExistingWatermark([{ text, confidence: 85 }])).toBe(true);
  });
  it("recognizes an unfamiliar recurring creator stamp", () => {
    expect(hasExistingWatermark([{ text: "@other_creator", confidence: 90 }, { text: "@other_creator", confidence: 80 }])).toBe(true);
    expect(hasExistingWatermark([{ text: "@other_creator", confidence: 90 }])).toBe(false);
  });
  it("does not classify ordinary corner text as a watermark", () => {
    expect(hasExistingWatermark([{ text: "Summer at the beach", confidence: 90 }])).toBe(false);
    expect(hasExistingWatermark([{ text: "TikTok", confidence: 10 }])).toBe(false);
  });
  it("accepts an app name read from a busy whole frame at low overall confidence", () => {
    expect(hasExistingWatermark([{ text: "| \\8 ) ea TikTok e ] @coreyjeffery8 EE", confidence: 44 }])).toBe(true);
    expect(hasExistingWatermark([{ text: "2 Cap Cut ae", confidence: 38 }])).toBe(true);
  });
  it("still marks a clean picture whose file only carries another app's metadata", async () => {
    vi.mocked(detectExistingVideoWatermark).mockResolvedValue(false);
    const blob = new Blob(["ftypisom aigc_info vid:v15044 not a real clip"], { type: "video/mp4" });
    await expect(prepareWatermarkedFile({ blob, filename: "clip.mp4", username: "creator", ownerUserId: "creator-id", viewerUserId: "viewer-id" })).rejects.toBeInstanceOf(WatermarkError);
  }, 60_000);
  it("keeps the original bytes when the picture cannot be read but the file names another app", async () => {
    vi.mocked(detectExistingVideoWatermark).mockRejectedValue(new Error("Video has no readable frames"));
    const blob = new Blob(["ftypisom aigc_info"], { type: "video/mp4" });
    const file = await prepareWatermarkedFile({ blob, filename: "clip.mp4", username: "creator" });
    expect(file.size).toBe(blob.size);
    expect(file.name).toBe("clip.mp4");
  });
  it("leaves the creator's own download clean", async () => {
    const blob = new Blob(["clip"], { type: "video/mp4" });
    const file = await prepareWatermarkedFile({ blob, filename: "mine.mp4", username: "creator", ownerUserId: "creator-id", viewerUserId: "creator-id" });
    expect(file.size).toBe(4);
    expect(detectExistingVideoWatermark).not.toHaveBeenCalled();
  });
  it("preserves marked video bytes, filename and type exactly", async () => {
    vi.mocked(detectExistingVideoWatermark).mockResolvedValue(true);
    const blob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: "video/webm" });
    const file = await prepareWatermarkedFile({ blob, filename: "original.webm", username: "drew" });
    expect(file.name).toBe("original.webm");
    expect(file.type).toBe("video/webm");
    const bytes = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsDataURL(file);
    });
    expect(bytes).toBe("data:video/webm;base64,AQIDBA==");
  });
  it("never exports unchecked bytes after detection fails", async () => {
    vi.mocked(detectExistingVideoWatermark).mockRejectedValue(new Error("Unreadable video"));
    await expect(prepareWatermarkedFile({ blob: new Blob(["clip"], { type: "video/mp4" }), filename: "clip.mp4", username: "drew" })).rejects.toBeInstanceOf(WatermarkError);
  });
  it.each(["TikTok", "Coolerup"])("preserves an existing %s mark even when saved as a clean Coolerup upload", async () => {
    vi.mocked(detectExistingVideoWatermark).mockResolvedValue(true);
    const blob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: "video/mp4" });
    const file = await prepareWatermarkedFile({
      blob, filename: "reuploaded.mp4", username: "creator",
      originalSource: "coolerup", hasExternalWatermark: false,
      ownerUserId: "creator-id", viewerUserId: "viewer-id",
    });
    expect(detectExistingVideoWatermark).toHaveBeenCalledWith(blob, undefined);
    const bytes = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsDataURL(file);
    });
    expect(bytes).toBe("data:video/mp4;base64,AQIDBA==");
  });
  it.each(["tiktok", "youtube", "other"])("preserves a file declared as %s without invoking an encoder", async (originalSource) => {
    const blob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: "video/mp4" });
    const file = await prepareWatermarkedFile({ blob, filename: "external.mp4", username: "creator", originalSource, hasExternalWatermark: true });
    expect(file.size).toBe(4);
    expect(detectExistingVideoWatermark).not.toHaveBeenCalled();
  });
  it("a clean video still requires encoding, not an original-byte fallback", async () => {
    vi.mocked(detectExistingVideoWatermark).mockResolvedValue(false);
    await expect(prepareWatermarkedFile({ blob: new Blob(["invalid clip"], { type: "video/mp4" }), filename: "clip.mp4", username: "drew" })).rejects.toBeInstanceOf(WatermarkError);
  }, 60_000);
  it("moves Coolerup to a different corner every three seconds", () => {
    expect([0, 3, 6, 9, 12].map(watermarkCornerAtTime)).toEqual(["top-left", "top-right", "bottom-right", "bottom-left", "top-left"]);
  });
  it("samples both early moving marks and the end", () => {
    expect(watermarkSampleTimes(12)).toEqual([0.15, 3.3, 6.3, 6, 11, 11.9]);
    expect(() => watermarkSampleTimes(Infinity)).toThrow();
  });
});
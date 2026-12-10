import { describe, expect, it } from "vitest";
import { videoSourceColumns, VIDEO_SOURCE_OPTIONS } from "@/lib/videoSource";
import { resolveSavedExternalWatermark } from "@/lib/watermark";

describe("video source saved with a post", () => {
  it("offers exactly the four sources", () => {
    expect(VIDEO_SOURCE_OPTIONS.map((o) => o.label)).toEqual([
      "Recorded in Coolerup",
      "TikTok",
      "YouTube",
      "Other App",
    ]);
  });

  it("Recorded in Coolerup saves no external watermark", () => {
    expect(videoSourceColumns("coolerup")).toEqual({
      has_external_watermark: false,
      original_source: "coolerup",
    });
  });

  it.each(["tiktok", "youtube", "other"] as const)("%s saves an external watermark", (source) => {
    expect(videoSourceColumns(source)).toEqual({
      has_external_watermark: true,
      original_source: source,
    });
  });

  it("refuses a missing source instead of defaulting to Coolerup", () => {
    expect(() => videoSourceColumns(undefined as never)).toThrow();
    expect(() => videoSourceColumns("" as never)).toThrow();
  });
});

describe("download decision from the saved source", () => {
  it("another app's video is never marked", () => {
    for (const source of ["tiktok", "youtube", "other"]) {
      expect(
        resolveSavedExternalWatermark({ has_external_watermark: true, original_source: source }),
      ).toBe(true);
    }
  });

  it("a Coolerup original is marked", () => {
    expect(
      resolveSavedExternalWatermark({ has_external_watermark: false, original_source: "coolerup" }),
    ).toBe(false);
  });

  it("an older video with no saved source is unknown, not assumed Coolerup", () => {
    expect(
      resolveSavedExternalWatermark({ has_external_watermark: null, original_source: null }),
    ).toBeUndefined();
    expect(resolveSavedExternalWatermark({})).toBeUndefined();
  });

  it("older TikTok imports stay unmarked", () => {
    expect(resolveSavedExternalWatermark({ is_tiktok: true })).toBe(true);
  });
});

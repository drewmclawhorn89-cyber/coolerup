import { describe, expect, it } from "vitest";
import { videoSourceColumns, VIDEO_SOURCE_OPTIONS } from "@/lib/videoSource";
import {
  prepareWatermarkedFile,
  resolveSavedExternalWatermark,
  WatermarkError,
} from "@/lib/watermark";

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

  it("handles all 4 upload-to-download scenarios cleanly", async () => {
    const raw = new TextEncoder().encode("test-video-bytes");
    const blob = new Blob([raw], { type: "video/mp4" });

    // 1. Post a new video, pick "TikTok", download it -> NO Coolerup watermark added
    const ttCols = videoSourceColumns("tiktok");
    const ttFile = await prepareWatermarkedFile({
      blob,
      filename: "tt.mp4",
      username: "poster",
      hasExternalWatermark: resolveSavedExternalWatermark(ttCols),
      originalSource: ttCols.original_source,
      ownerUserId: "u-poster",
      viewerUserId: "u-other",
      viewerHandle: "other",
    });
    expect(ttFile.size).toBe(raw.byteLength);

    // 2. Post a new video, pick "YouTube", download it -> NO Coolerup watermark added
    const ytCols = videoSourceColumns("youtube");
    const ytFile = await prepareWatermarkedFile({
      blob,
      filename: "yt.mp4",
      username: "poster",
      hasExternalWatermark: resolveSavedExternalWatermark(ytCols),
      originalSource: ytCols.original_source,
      ownerUserId: "u-poster",
      viewerUserId: "u-other",
      viewerHandle: "other",
    });
    expect(ytFile.size).toBe(raw.byteLength);

    // 3. Post a new video, pick "Recorded in Coolerup", YOU download it yourself -> NO watermark
    const ownCols = videoSourceColumns("coolerup");
    const ownFile = await prepareWatermarkedFile({
      blob,
      filename: "mine.mp4",
      username: "poster",
      hasExternalWatermark: resolveSavedExternalWatermark(ownCols),
      originalSource: ownCols.original_source,
      ownerUserId: "u-poster",
      viewerUserId: "u-poster",
      viewerHandle: "poster",
    });
    expect(ownFile.size).toBe(raw.byteLength);

    // 4. Post a new video, pick "Recorded in Coolerup", someone ELSE downloads -> enters watermark encoder
    const origLoad = HTMLMediaElement.prototype.load;
    HTMLMediaElement.prototype.load = function loadMock(this: HTMLMediaElement) {
      queueMicrotask(() => this.dispatchEvent(new Event("error")));
    };
    try {
      await expect(
        prepareWatermarkedFile({
          blob,
          filename: "other.mp4",
          username: "poster",
          hasExternalWatermark: resolveSavedExternalWatermark(ownCols),
          originalSource: ownCols.original_source,
          ownerUserId: "u-poster",
          viewerUserId: "u-other",
          viewerHandle: "other",
        }),
      ).rejects.toBeInstanceOf(WatermarkError);
    } finally {
      HTMLMediaElement.prototype.load = origLoad;
    }
  });
});

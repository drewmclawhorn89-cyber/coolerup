import { describe, expect, it } from "vitest";
import { isYouTubeFullVideo, validateCreatorAd, videoPreRollKind } from "@/lib/creatorVideoAds";

describe("creator video ads", () => {
  it("keeps app ads when the creator has not uploaded an ad on a Coolerup video", () => {
    expect(videoPreRollKind(true, false, null)).toBe("app");
    expect(videoPreRollKind(true, false, undefined)).toBe("app");
    expect(videoPreRollKind(true, false, "storage:creator/full-ads/ad.mp4")).toBe("creator");
    expect(videoPreRollKind(true, true, null)).toBe("none");
  });

  it("plays a creator's uploaded ad before a Coolerup Videos-tab video", () => {
    expect(videoPreRollKind(true, false, "storage:creator/full-ads/ad.mp4")).toBe("creator");
    expect(videoPreRollKind(true, false, null)).toBe("app");
  });

  it("never plays app or creator ads on YouTube videos", () => {
    expect(videoPreRollKind(true, false, null, true)).toBe("none");
    expect(videoPreRollKind(true, false, "storage:creator/full-ads/ad.mp4", true)).toBe("none");
    expect(isYouTubeFullVideo({ is_youtube: true })).toBe(true);
    expect(isYouTubeFullVideo({ youtube_id: "jNQXAC9IVRw" })).toBe(true);
    expect(isYouTubeFullVideo({ original_source: "youtube" })).toBe(true);
    expect(isYouTubeFullVideo({ is_youtube: false, original_source: "coolerup" })).toBe(false);
  });

  it("does not show creator ads outside Videos-tab visits", () => {
    expect(videoPreRollKind(false, false, "storage:creator/full-ads/ad.mp4")).toBe("none");
  });

  it("preserves Pro and VIP ad-free viewing", () => {
    expect(videoPreRollKind(true, true, "storage:creator/full-ads/ad.mp4")).toBe("none");
  });

  it("accepts an uploaded video but rejects non-video files", () => {
    expect(validateCreatorAd(new File(["video"], "ad.mp4", { type: "video/mp4" }))).toBeNull();
    expect(
      validateCreatorAd(new File(["script"], "ad.html", { type: "text/html" })),
    ).not.toBeNull();
  });
});

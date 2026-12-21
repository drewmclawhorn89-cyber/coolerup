import { beforeEach, describe, expect, it } from "vitest";

import {
  AD_EVERY,
  markPreRoll,
  recordShortFeedVideoWatch,
  recordVideoWatch,
  resetAdCounter,
  resetShortFeedAdCounter,
  SHORT_FEED_AD_EVERY,
  takePreRoll,
  videosUntilAd,
} from "@/lib/adBreaks";

/**
 * The rules the owner asked for: in the Videos tab you have to watch an ad
 * every 5 videos, and a video opened from that tab plays a short ad first.
 */
describe("Videos tab ad breaks", () => {
  beforeEach(() => {
    resetAdCounter();
    resetShortFeedAdCounter();
  });

  it("an ad is due every 5 videos, not before", () => {
    for (let i = 1; i < AD_EVERY; i++) {
      expect(recordVideoWatch()).toBe(false);
    }
    expect(recordVideoWatch()).toBe(true);
  });

  it("the count starts over after an ad has been watched", () => {
    for (let i = 0; i < AD_EVERY; i++) recordVideoWatch();
    resetAdCounter();
    expect(videosUntilAd()).toBe(AD_EVERY);
    expect(recordVideoWatch()).toBe(false);
  });

  it("counts down the videos left before the next ad", () => {
    resetAdCounter();
    expect(videosUntilAd()).toBe(5);
    recordVideoWatch();
    recordVideoWatch();
    expect(videosUntilAd()).toBe(3);
  });

  it("shows a separate ad break after ten short-form feed videos", () => {
    for (let i = 1; i < SHORT_FEED_AD_EVERY; i++) {
      expect(recordShortFeedVideoWatch()).toBe(false);
    }
    expect(recordShortFeedVideoWatch()).toBe(true);

    resetShortFeedAdCounter();
    expect(recordShortFeedVideoWatch()).toBe(false);
    expect(recordVideoWatch()).toBe(false);
  });
});

describe("Videos tab pre-roll ads", () => {
  it("plays once for a video opened from the tab", () => {
    markPreRoll("video-1");
    expect(takePreRoll("video-1")).toBe(true);
    expect(takePreRoll("video-1")).toBe(false);
  });

  it("gives no ad to a video that was not opened from the tab", () => {
    expect(takePreRoll("never-marked")).toBe(false);
  });
});

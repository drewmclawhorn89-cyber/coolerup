import { readFileSync } from "node:fs";
import { resolve } from "node:path";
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

const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), "utf8");

/**
 * Full-length Videos tab keeps its 5-video ad breaks and pre-rolls for free
 * viewers, while short-form videos play with no ads at all.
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

  it("never triggers ad breaks on short-form feed videos", () => {
    for (let i = 0; i < SHORT_FEED_AD_EVERY * 2; i++) {
      expect(recordShortFeedVideoWatch()).toBe(false);
    }

    const indexSrc = read("src/routes/index.tsx");
    expect(indexSrc).not.toContain("VideoAdBreak");
    expect(indexSrc).not.toContain("recordShortFeedVideoWatch");

    const watchSrc = read("src/routes/watch.$id.tsx");
    expect(watchSrc).toContain("isShortFormFullVideo(video)");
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

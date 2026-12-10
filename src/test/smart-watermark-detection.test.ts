import { describe, expect, it } from "vitest";
import { detectExistingVideoWatermark, hasExistingWatermark } from "@/lib/existingWatermark";
import { analyzeCornerWatermarkFrames } from "@/lib/smartWatermark";
import {
  prepareWatermarkedFile,
  resolveSavedExternalWatermark,
  WatermarkError,
} from "@/lib/watermark";

describe("Smart watermark detection before download", () => {
  it("detects TikTok, Instagram, CapCut, and Coolerup text stamps via OCR readings", () => {
    expect(hasExistingWatermark([{ text: "CapCut", confidence: 80 }])).toBe(true);
    expect(hasExistingWatermark([{ text: "Coolerup", confidence: 85 }])).toBe(true);
    expect(hasExistingWatermark([{ text: "Cooler Up", confidence: 85 }])).toBe(true);
    expect(hasExistingWatermark([{ text: "Threads", confidence: 85 }])).toBe(true);
    expect(hasExistingWatermark([{ text: "InShot", confidence: 85 }])).toBe(true);
  });

  it("preserves videos with existing container metadata watermarks without adding a Coolerup watermark", async () => {
    const rawBytes = new TextEncoder().encode("ftypmp42....udta....com.zhiliaoapp.musically....");
    const blob = new Blob([rawBytes], { type: "video/mp4" });

    expect(await detectExistingVideoWatermark(blob)).toBe(true);

    const exported = await prepareWatermarkedFile({
      blob,
      filename: "clip.mp4",
      username: "drew",
    });

    expect(exported.name).toBe("clip.mp4");
    expect(exported.type).toBe("video/mp4");
    expect(exported.size).toBe(rawBytes.byteLength);
  });

  it("detects logo-only TikTok chromatic corner badges visually without text OCR", () => {
    const width = 80;
    const height = 80;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = 24;
      data[i + 1] = 24;
      data[i + 2] = 24;
      data[i + 3] = 255;
    }

    // Paint small TikTok cyan + magenta + white stroke badge in bottom-right corner
    for (let y = 66; y < 74; y += 1) {
      for (let x = 62; x < 72; x += 1) {
        const i = (y * width + x) * 4;
        if (x < 65) {
          data[i] = 37;
          data[i + 1] = 244;
          data[i + 2] = 238;
        } else if (x < 68) {
          data[i] = 254;
          data[i + 1] = 44;
          data[i + 2] = 85;
        } else {
          data[i] = 255;
          data[i + 1] = 255;
          data[i + 2] = 255;
        }
      }
    }

    const res = analyzeCornerWatermarkFrames([
      { width, height, data },
      { width, height, data },
    ]);
    expect(res.detected).toBe(true);
    expect(res.platform).toBe("tiktok");
  });

  it("never falls back to unwatermarked bytes when a clean video cannot be encoded", async () => {
    const origLoad = HTMLMediaElement.prototype.load;
    HTMLMediaElement.prototype.load = function loadMock(this: HTMLMediaElement) {
      queueMicrotask(() => this.dispatchEvent(new Event("error")));
    };
    try {
      const cleanDummy = new Blob(["clean-no-watermark-video"], { type: "video/mp4" });
      await expect(
        prepareWatermarkedFile({
          blob: cleanDummy,
          filename: "clean.mp4",
          username: "drew",
        }),
      ).rejects.toBeInstanceOf(WatermarkError);
    } finally {
      HTMLMediaElement.prototype.load = origLoad;
    }
  });

  it("preserves a clean video posted by the signed-in owner without adding a watermark", async () => {
    const cleanBytes = new TextEncoder().encode("clean-original-owner-upload");
    const blob = new Blob([cleanBytes], { type: "video/mp4" });

    const exported = await prepareWatermarkedFile({
      blob,
      filename: "my-post.mp4",
      username: "oldhandle",
      ownerUserId: "user-123",
      viewerUserId: "user-123",
      viewerHandle: "newhandle",
    });

    expect(exported.name).toBe("my-post.mp4");
    expect(exported.type).toBe("video/mp4");
    expect(exported.size).toBe(cleanBytes.byteLength);
  });

  it("falls back to normalized handle match when ownerUserId is absent", async () => {
    const cleanBytes = new TextEncoder().encode("legacy-owner-upload");
    const blob = new Blob([cleanBytes], { type: "video/webm" });

    const exported = await prepareWatermarkedFile({
      blob,
      filename: "legacy.webm",
      username: "@Drew",
      viewerHandle: "drew",
    });

    expect(exported.name).toBe("legacy.webm");
    expect(exported.type).toBe("video/webm");
    expect(exported.size).toBe(cleanBytes.byteLength);
  });

  it("still enforces watermark rules when viewer UUID does not match owner UUID even if handles match", async () => {
    const origLoad = HTMLMediaElement.prototype.load;
    HTMLMediaElement.prototype.load = function loadMock(this: HTMLMediaElement) {
      queueMicrotask(() => this.dispatchEvent(new Event("error")));
    };
    try {
      const cleanDummy = new Blob(["other-users-clean-video"], { type: "video/mp4" });
      await expect(
        prepareWatermarkedFile({
          blob: cleanDummy,
          filename: "other.mp4",
          username: "drew",
          ownerUserId: "owner-1",
          viewerUserId: "viewer-2",
          viewerHandle: "drew",
        }),
      ).rejects.toBeInstanceOf(WatermarkError);
    } finally {
      HTMLMediaElement.prototype.load = origLoad;
    }
  });

  it("does not false-positive on clean videos with bright corner walls/windows or colorful scene objects", () => {
    const width = 96;
    const height = 96;
    const makeCleanFrame = (shift: number) => {
      const data = new Uint8ClampedArray(width * height * 4);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const i = (y * width + x) * 4;
          // Bright window/wall patch filling top-left corner + cyan/red objects far apart
          const inWindow = x < 18 && y < 14;
          const inRedShirt = x > 74 && x < 84 && y > 70 && y < 82;
          const inCenterPerson = x >= 35 + shift && x <= 55 + shift && y >= 32 && y <= 64;
          if (inWindow) {
            data[i] = 220;
            data[i + 1] = 220;
            data[i + 2] = 220;
          } else if (inRedShirt) {
            data[i] = 210;
            data[i + 1] = 30;
            data[i + 2] = 30;
          } else if (inCenterPerson) {
            data[i] = 200;
            data[i + 1] = 170;
            data[i + 2] = 150;
          } else {
            data[i] = 35;
            data[i + 1] = 38;
            data[i + 2] = 42;
          }
          data[i + 3] = 255;
        }
      }
      return { width, height, data };
    };

    const res = analyzeCornerWatermarkFrames([
      makeCleanFrame(0),
      makeCleanFrame(8),
      makeCleanFrame(16),
    ]);
    expect(res.detected).toBe(false);
  });

  it("still detects genuine thin static corner watermark overlays over moving video", () => {
    const width = 120;
    const height = 120;
    const makeWatermarkedFrame = (phase: number) => {
      const data = new Uint8ClampedArray(width * height * 4);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const i = (y * width + x) * 4;
          // Moving striped video background across entire frame (including behind corner)
          const stripe = (x + y + phase * 12) % 24 < 12 ? 95 : 25;
          data[i] = stripe;
          data[i + 1] = stripe;
          data[i + 2] = stripe;
          data[i + 3] = 255;
        }
      }
      // Crisp 1px-thick static text strokes ("I G") in bottom-right corner
      for (let k = 0; k < 20; k += 1) {
        const y = 96 + (k % 10);
        const x = 92 + (k >= 10 ? 6 : 0);
        const idx = (y * width + x) * 4;
        data[idx] = 248;
        data[idx + 1] = 248;
        data[idx + 2] = 248;
      }
      for (let x = 98; x < 108; x += 1) {
        const idxTop = (96 * width + x) * 4;
        const idxBot = (105 * width + x) * 4;
        data[idxTop] = 248;
        data[idxTop + 1] = 248;
        data[idxTop + 2] = 248;
        data[idxBot] = 248;
        data[idxBot + 1] = 248;
        data[idxBot + 2] = 248;
      }
      return { width, height, data };
    };

    const res = analyzeCornerWatermarkFrames([
      makeWatermarkedFrame(0),
      makeWatermarkedFrame(1),
      makeWatermarkedFrame(2),
    ]);
    expect(res.detected).toBe(true);
  });

  it("never treats generic placeholder handles without ownerUserId as owned by viewer", async () => {
    const origLoad = HTMLMediaElement.prototype.load;
    HTMLMediaElement.prototype.load = function loadMock(this: HTMLMediaElement) {
      queueMicrotask(() => this.dispatchEvent(new Event("error")));
    };
    try {
      const cleanDummy = new Blob(["clean-placeholder-handle-video"], { type: "video/mp4" });
      await expect(
        prepareWatermarkedFile({
          blob: cleanDummy,
          filename: "clip.mp4",
          username: "user",
          viewerUserId: "viewer-1",
          viewerHandle: "user",
        }),
      ).rejects.toBeInstanceOf(WatermarkError);
    } finally {
      HTMLMediaElement.prototype.load = origLoad;
    }
  });

  it("follows the 3 saved-data download rules without image detection", async () => {
    const raw = new TextEncoder().encode("saved-metadata-clip");
    const blob = new Blob([raw], { type: "video/mp4" });

    // Case 1: TikTok / external video someone posted -> untouched, no Coolerup watermark
    const tiktokExport = await prepareWatermarkedFile({
      blob,
      filename: "tiktok.mp4",
      username: "poster",
      hasExternalWatermark: resolveSavedExternalWatermark({
        has_external_watermark: true,
        original_source: "tiktok",
        is_tiktok: true,
      }),
      originalSource: "tiktok",
      ownerUserId: "u-poster",
      viewerUserId: "u-viewer",
      viewerHandle: "viewer",
    });
    expect(tiktokExport.size).toBe(raw.byteLength);

    // Case 2: Your own Coolerup video -> untouched, no Coolerup watermark
    const ownExport = await prepareWatermarkedFile({
      blob,
      filename: "mine.mp4",
      username: "viewer",
      hasExternalWatermark: resolveSavedExternalWatermark({
        has_external_watermark: false,
        original_source: "coolerup",
      }),
      originalSource: "coolerup",
      ownerUserId: "u-viewer",
      viewerUserId: "u-viewer",
      viewerHandle: "viewer",
    });
    expect(ownExport.size).toBe(raw.byteLength);

    // Case 3: Someone else's Coolerup video with no watermark -> runs Coolerup watermark encoder
    const origLoad = HTMLMediaElement.prototype.load;
    HTMLMediaElement.prototype.load = function loadMock(this: HTMLMediaElement) {
      queueMicrotask(() => this.dispatchEvent(new Event("error")));
    };
    try {
      await expect(
        prepareWatermarkedFile({
          blob,
          filename: "other-coolerup.mp4",
          username: "creator",
          hasExternalWatermark: resolveSavedExternalWatermark({
            has_external_watermark: false,
            original_source: "coolerup",
            video_url: "storage:u-creator/native-clip.mp4",
          }),
          originalSource: "coolerup",
          videoUrl: "storage:u-creator/native-clip.mp4",
          ownerUserId: "u-creator",
          viewerUserId: "u-viewer",
          viewerHandle: "viewer",
        }),
      ).rejects.toBeInstanceOf(WatermarkError);
    } finally {
      HTMLMediaElement.prototype.load = origLoad;
    }
  });

  it("never watermarks old TikTok/YouTube/IG/FB/Snapchat videos even if database flags defaulted to coolerup / false", async () => {
    const raw = new TextEncoder().encode("old-social-clip-bytes");
    const blob = new Blob([raw], { type: "video/mp4" });

    const externalUrls = [
      "https://v16-webapp.tiktokcdn.com/old-tiktok-video.mp4",
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://youtu.be/dQw4w9WgXcQ",
      "https://scontent.cdninstagram.com/instagram-reel.mp4",
      "https://video.xx.fbcdn.net/facebook-clip.mp4",
      "https://cf-st.sc-cdn.net/snapchat-story.mp4",
    ];

    for (const url of externalUrls) {
      expect(
        resolveSavedExternalWatermark({
          has_external_watermark: false,
          original_source: "coolerup",
          video_url: url,
        }),
      ).toBe(true);

      const exported = await prepareWatermarkedFile({
        blob,
        filename: "old-external.mp4",
        username: "creator",
        hasExternalWatermark: false,
        originalSource: "coolerup",
        videoUrl: url,
        ownerUserId: "u-creator",
        viewerUserId: "u-viewer",
        viewerHandle: "viewer",
      });
      expect(exported.size).toBe(raw.byteLength);
    }

    // Also non-coolerup original_source ("other") and empty original_source on external URL
    for (const origSource of ["other", "", null] as const) {
      const exported = await prepareWatermarkedFile({
        blob,
        filename: "legacy-other.mp4",
        username: "creator",
        hasExternalWatermark: false,
        originalSource: origSource,
        videoUrl: "https://cdn.example.net/repost.mp4",
        ownerUserId: "u-creator",
        viewerUserId: "u-viewer",
        viewerHandle: "viewer",
      });
      expect(exported.size).toBe(raw.byteLength);
    }
  });
});

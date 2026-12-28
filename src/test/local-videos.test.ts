import { beforeEach, describe, expect, it } from "vitest";
import {
  cleanLocalVideoTitle,
  deleteLocalVideoMeta,
  formatLocalAddedTime,
  formatLocalBytes,
  normalizeLocalHandle,
  readAllLocalMeta,
  readLocalHandle,
  updateLocalVideoMeta,
  validateLocalVideo,
  writeLocalHandle,
} from "@/lib/localVideos";

describe("device-only video imports", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("accepts a video from the device", () => {
    expect(() =>
      validateLocalVideo({ name: "holiday.mp4", type: "video/mp4", size: 100 }),
    ).not.toThrow();
  });
  it("accepts a recognized video extension when the device omits its type", () => {
    expect(() => validateLocalVideo({ name: "holiday.MOV", type: "", size: 100 })).not.toThrow();
  });
  it("rejects non-video files", () => {
    expect(() => validateLocalVideo({ name: "notes.txt", type: "text/plain", size: 100 })).toThrow(
      "Choose a video file",
    );
  });
  it("rejects a non-video type disguised by its filename", () => {
    expect(() => validateLocalVideo({ name: "notes.mp4", type: "text/plain", size: 100 })).toThrow(
      "Choose a video file",
    );
  });
  it("rejects empty files", () => {
    expect(() => validateLocalVideo({ name: "empty.mp4", type: "video/mp4", size: 0 })).toThrow(
      "This file is empty",
    );
  });

  it("formats readable titles and byte counts", () => {
    expect(cleanLocalVideoTitle("summer_trip_2026.MP4")).toBe("summer trip 2026");
    expect(cleanLocalVideoTitle(".mp4")).toBe(".mp4");
    expect(formatLocalBytes(512 * 1024)).toBe("0.5 MB");
    expect(formatLocalBytes(40 * 1024)).toBe("40 KB");
    expect(formatLocalAddedTime(100_000, 110_000)).toBe("Just now");
    expect(formatLocalAddedTime(100_000, 100_000 + 5 * 60_000)).toBe("5m");
  });

  it("normalizes and persists local handle and metadata in localStorage", () => {
    expect(normalizeLocalHandle("  @My_Device! ")).toBe("My_Device");
    expect(normalizeLocalHandle("   ")).toBe("device");
    expect(writeLocalHandle("@camera_roll")).toBe("camera_roll");
    expect(readLocalHandle()).toBe("camera_roll");

    updateLocalVideoMeta("vid-1", { liked: true, caption: "Beach sunset", note: "0:12 wave" });
    updateLocalVideoMeta("vid-1", { saved: true });
    expect(readAllLocalMeta()["vid-1"]).toEqual({
      liked: true,
      saved: true,
      caption: "Beach sunset",
      note: "0:12 wave",
    });

    deleteLocalVideoMeta("vid-1");
    expect(readAllLocalMeta()["vid-1"]).toBeUndefined();
  });
});

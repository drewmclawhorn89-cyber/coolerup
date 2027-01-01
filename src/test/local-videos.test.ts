import { beforeEach, describe, expect, it } from "vitest";
import {
  LOCAL_UPLOAD_QUOTA_BYTES,
  LOCAL_UPLOAD_QUOTA_LABEL,
  addLocalMessage,
  addLocalStory,
  assertWithinLocalQuota,
  cleanLocalVideoTitle,
  computeLocalStorageUsage,
  deleteLocalVideoMeta,
  detectLocalMediaKind,
  formatLocalAddedTime,
  formatLocalBytes,
  markAllLocalNotificationsRead,
  normalizeLocalHandle,
  pushLocalNotification,
  readAllLocalMeta,
  readLocalCollections,
  readLocalFollows,
  readLocalHandle,
  readLocalMessages,
  readLocalNotifications,
  readLocalProfile,
  readLocalStories,
  removeLocalStory,
  saveLocalCollection,
  toggleLocalFollow,
  updateLocalVideoMeta,
  validateLocalAudio,
  validateLocalVideo,
  writeLocalHandle,
  writeLocalProfile,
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

  it("detects video, photo, and audio files properly", () => {
    expect(detectLocalMediaKind({ name: "sunset.jpg", type: "image/jpeg", size: 200 })).toBe(
      "photo",
    );
    expect(detectLocalMediaKind({ name: "clip.webm", type: "video/webm", size: 200 })).toBe(
      "video",
    );
    expect(() =>
      validateLocalAudio({ name: "beat.mp3", type: "audio/mpeg", size: 300 }),
    ).not.toThrow();
    expect(() =>
      validateLocalAudio({ name: "doc.pdf", type: "application/pdf", size: 300 }),
    ).toThrow("Choose an audio file");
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
    updateLocalVideoMeta("vid-1", { saved: true, reposted: true });
    expect(readAllLocalMeta()["vid-1"]).toEqual({
      liked: true,
      saved: true,
      reposted: true,
      caption: "Beach sunset",
      note: "0:12 wave",
    });

    deleteLocalVideoMeta("vid-1");
    expect(readAllLocalMeta()["vid-1"]).toBeUndefined();
  });

  it("manages local follows, inbox notifications, stories, profile, messages, and playlists", () => {
    expect(toggleLocalFollow("@alice")).toEqual({ follows: ["alice"], following: true });
    expect(readLocalFollows()).toEqual(["alice"]);
    expect(toggleLocalFollow("alice")).toEqual({ follows: [], following: false });

    pushLocalNotification({ type: "like", actor: "device", text: "Liked clip", videoId: "v1" });
    expect(readLocalNotifications()).toHaveLength(1);
    expect(readLocalNotifications()[0]?.read).toBe(false);
    markAllLocalNotificationsRead();
    expect(readLocalNotifications()[0]?.read).toBe(true);

    const stories = addLocalStory({
      author: "device",
      caption: "Morning coffee",
      mediaKind: "photo",
      dataUrl: "data:image/png;base64,abc",
    });
    expect(readLocalStories()).toHaveLength(1);
    removeLocalStory(stories[0]!.id);
    expect(readLocalStories()).toHaveLength(0);

    const prof = writeLocalProfile({ displayName: "Alex", handle: "alex_local", bio: "Clips" });
    expect(readLocalProfile()).toEqual(prof);

    addLocalMessage("alex_local", "Draft idea");
    expect(readLocalMessages()).toHaveLength(1);

    saveLocalCollection("Summer", "Trip clips", ["v1", "v2"]);
    expect(readLocalCollections()[0]?.videoIds).toEqual(["v1", "v2"]);
  });

  it("enforces and reports a 1 GB upload quota for everyone in local mode", () => {
    expect(LOCAL_UPLOAD_QUOTA_BYTES).toBe(1024 * 1024 * 1024);
    expect(LOCAL_UPLOAD_QUOTA_LABEL).toBe("1 GB");

    const halfUsed = 512 * 1024 * 1024;
    const usage = computeLocalStorageUsage(halfUsed);
    expect(usage.usedBytes).toBe(halfUsed);
    expect(usage.limitBytes).toBe(LOCAL_UPLOAD_QUOTA_BYTES);
    expect(usage.remainingBytes).toBe(halfUsed);
    expect(usage.percentUsed).toBe(50);

    expect(() => assertWithinLocalQuota(halfUsed, 0)).not.toThrow();
    expect(() => assertWithinLocalQuota(LOCAL_UPLOAD_QUOTA_BYTES, 0)).not.toThrow();
    expect(() => assertWithinLocalQuota(LOCAL_UPLOAD_QUOTA_BYTES + 1, 0)).toThrow(
      "exceeds the 1 GB local mode upload limit",
    );
    expect(() => assertWithinLocalQuota(halfUsed + 1024, halfUsed)).toThrow(
      "Local storage limit reached (1 GB max",
    );
  });
});

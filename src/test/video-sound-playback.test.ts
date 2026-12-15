import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  isSameAudioSource,
  isUnsupportedAudioError,
  normalizeMediaRef,
  playMediaWithChosenSound,
  postTikTokPlayerCommand,
  shouldUseBorrowedSoundOverlay,
  syncVideoAudioElement,
} from "@/lib/videoAudioSync";

describe("videoAudioSync", () => {
  it("normalizes storage: refs and Supabase public/signed video URLs to the same identity", () => {
    const storageRef = "storage:user1/my%20clip.mp4";
    const publicUrl =
      "https://proj.supabase.co/storage/v1/object/public/videos/user1/my%20clip.mp4";
    const signedUrl =
      "https://proj.supabase.co/storage/v1/object/sign/videos/user1/my%20clip.mp4?token=abc123";

    expect(normalizeMediaRef(storageRef)).toBe("videos:user1/my clip.mp4");
    expect(isSameAudioSource(storageRef, publicUrl)).toBe(true);
    expect(isSameAudioSource(publicUrl, signedUrl)).toBe(true);
    expect(isSameAudioSource(storageRef, "storage:user2/other.mp4")).toBe(false);
  });

  it("never mutes <video> for a borrowed sound that is identical, unresolved, or failed", () => {
    const baseSound = {
      source: "upload",
      original_video_id: "other-video",
      audio_url: "storage:u1/song.mp3",
    };

    // Distinct, resolved, healthy borrowed sound -> use overlay.
    expect(
      shouldUseBorrowedSoundOverlay({
        sound: baseSound,
        videoId: "vid-1",
        videoUrl: "storage:u2/clip.mp4",
        soundBakedIn: false,
        soundSrc: "https://cdn.example/song.mp3",
        soundAudioFailed: false,
        isImage: false,
      }),
    ).toBe(true);

    // Same file as the video (e.g., repost or null original_video_id) -> keep native video audio.
    expect(
      shouldUseBorrowedSoundOverlay({
        sound: { source: "upload", original_video_id: null, audio_url: "storage:u2/clip.mp4" },
        videoId: "vid-1",
        videoUrl: "https://proj.supabase.co/storage/v1/object/public/videos/u2/clip.mp4",
        soundBakedIn: false,
        soundSrc: "https://cdn.example/clip.mp4",
        soundAudioFailed: false,
        isImage: false,
      }),
    ).toBe(false);

    // Unresolved sound URL -> don't mute the video prematurely.
    expect(
      shouldUseBorrowedSoundOverlay({
        sound: baseSound,
        videoId: "vid-1",
        videoUrl: "storage:u2/clip.mp4",
        soundBakedIn: false,
        soundSrc: "",
        soundAudioFailed: false,
        isImage: false,
      }),
    ).toBe(false);

    // Failed <audio> element -> fall back to the video's native audio track.
    expect(
      shouldUseBorrowedSoundOverlay({
        sound: baseSound,
        videoId: "vid-1",
        videoUrl: "storage:u2/clip.mp4",
        soundBakedIn: false,
        soundSrc: "https://cdn.example/song.mp3",
        soundAudioFailed: true,
        isImage: false,
      }),
    ).toBe(false);

    // Baked-in or YouTube sounds never overlay a second audio element.
    expect(
      shouldUseBorrowedSoundOverlay({
        sound: baseSound,
        videoId: "vid-1",
        videoUrl: "storage:u2/clip.mp4",
        soundBakedIn: true,
        soundSrc: "https://cdn.example/song.mp3",
        soundAudioFailed: false,
        isImage: false,
      }),
    ).toBe(false);
    expect(
      shouldUseBorrowedSoundOverlay({
        sound: { ...baseSound, source: "youtube" },
        videoId: "vid-1",
        videoUrl: "storage:u2/clip.mp4",
        soundBakedIn: false,
        soundSrc: "https://cdn.example/song.mp3",
        soundAudioFailed: false,
        isImage: false,
      }),
    ).toBe(false);

    // Photos with a borrowed sound still enable the overlay once resolved.
    expect(
      shouldUseBorrowedSoundOverlay({
        sound: baseSound,
        videoId: "photo-1",
        videoUrl: "storage:u2/photo.jpg",
        soundBakedIn: false,
        soundSrc: "https://cdn.example/song.mp3",
        soundAudioFailed: false,
        isImage: true,
      }),
    ).toBe(true);
  });

  it("falls back only for real audio decode errors, not autoplay rejection or interruption", () => {
    expect(isUnsupportedAudioError(new DOMException("Bad codec", "NotSupportedError"))).toBe(true);
    expect(isUnsupportedAudioError(new DOMException("Decode failed", "EncodingError"))).toBe(true);
    expect(isUnsupportedAudioError(new DOMException("Blocked", "NotAllowedError"))).toBe(false);
    expect(isUnsupportedAudioError(new DOMException("Interrupted", "AbortError"))).toBe(false);
  });

  it("keeps sound on when the browser rejects audible autoplay", async () => {
    const play = vi.fn().mockRejectedValue(new DOMException("Blocked", "NotAllowedError"));
    const fakeVideo = { muted: false, volume: 1, play } as unknown as HTMLVideoElement;

    await expect(playMediaWithChosenSound(fakeVideo, false)).rejects.toMatchObject({
      name: "NotAllowedError",
    });
    expect(play).toHaveBeenCalledTimes(1);
    expect(fakeVideo.muted).toBe(false);
    expect(fakeVideo.volume).toBe(1);
  });

  it("reconciles desynced DOM video.muted and zero volume back to audible", () => {
    const fakeVideo = { muted: true, volume: 0 } as unknown as HTMLVideoElement;
    syncVideoAudioElement(fakeVideo, false, false);
    expect(fakeVideo.muted).toBe(false);
    expect(fakeVideo.volume).toBe(1);

    syncVideoAudioElement(fakeVideo, false, true);
    expect(fakeVideo.muted).toBe(true);

    syncVideoAudioElement(fakeVideo, true, false);
    expect(fakeVideo.muted).toBe(true);
  });

  it("posts TikTok player mute/unMute commands to the TikTok origin", () => {
    const postMessage = vi.fn();
    const fakeIframe = {
      contentWindow: { postMessage },
    } as unknown as HTMLIFrameElement;

    postTikTokPlayerCommand(fakeIframe, "unMute");
    expect(postMessage).toHaveBeenCalledWith(
      { type: "unMute", "x-tiktok-player": true },
      "https://www.tiktok.com",
    );
  });

  it("wires audio reconciliation, borrowed sound error fallback, and TikTok volume control in VideoCard", () => {
    const cardSrc = readFileSync(resolve(process.cwd(), "src/components/VideoCard.tsx"), "utf8");
    expect(cardSrc).toContain("syncVideoAudioElement(");
    expect(cardSrc).toContain("playMediaWithChosenSound(");
    expect(cardSrc).not.toContain("shouldAutoMuteOnPlayError");
    expect(cardSrc).toContain("shouldUseBorrowedSoundOverlay(");
    expect(cardSrc).toContain("onError={() => setSoundAudioFailed(true)}");
    expect(cardSrc).toContain("volume_control=1");
  });

  it("keeps photo/borrowed <audio> playback stable without pausing or restarting mid-stream", () => {
    const cardSrc = readFileSync(resolve(process.cwd(), "src/components/VideoCard.tsx"), "utf8");
    expect(cardSrc).toContain("mutedRef.current = muted");
    expect(cardSrc).toContain("playMediaWithChosenSound(a, isMutedNow)");
    expect(cardSrc).toContain("if (!a.paused) return;");
    expect(cardSrc).toContain("e.currentTarget.paused &&");
    expect(cardSrc).not.toContain("a.currentTime = 0;\n          a.play()");
  });
});

import { describe, expect, it, vi } from "vitest";
import {
  buildBroadcastStream,
  drawContainedFrame,
  replaceVideoTrackOnPeers,
  requestNativeScreenShare,
  stopStreamTracks,
  supportsScreenShare,
} from "@/lib/liveScreenShare";

function makeFakeTrack(kind: "video" | "audio", id: string, readyState: "live" | "ended" = "live") {
  return {
    id,
    kind,
    readyState,
    stop: vi.fn(),
  } as unknown as MediaStreamTrack;
}

class FakeMediaStream {
  private tracks: MediaStreamTrack[];
  constructor(tracks: MediaStreamTrack[] = []) {
    this.tracks = [...tracks];
  }
  getTracks() {
    return [...this.tracks];
  }
  getVideoTracks() {
    return this.tracks.filter((t) => t.kind === "video");
  }
  getAudioTracks() {
    return this.tracks.filter((t) => t.kind === "audio");
  }
}

describe("liveScreenShare helpers", () => {
  it("combines a screen video track with live mic audio tracks", () => {
    const origMediaStream = globalThis.MediaStream;
    globalThis.MediaStream = FakeMediaStream as unknown as typeof MediaStream;
    try {
      const screenVideo = makeFakeTrack("video", "screen-1");
      const camVideo = makeFakeTrack("video", "cam-1");
      const liveMic = makeFakeTrack("audio", "mic-1", "live");
      const endedMic = makeFakeTrack("audio", "mic-old", "ended");
      const camStream = new FakeMediaStream([camVideo, liveMic, endedMic]) as unknown as MediaStream;

      const combined = buildBroadcastStream(screenVideo, camStream);
      expect(combined.getVideoTracks().map((t) => t.id)).toEqual(["screen-1"]);
      expect(combined.getAudioTracks().map((t) => t.id)).toEqual(["mic-1"]);
    } finally {
      globalThis.MediaStream = origMediaStream;
    }
  });

  it("replaces outgoing video tracks across connected peers and skips failed or closed peers", async () => {
    const screenTrack = makeFakeTrack("video", "screen-2");
    const replace1 = vi.fn().mockResolvedValue(undefined);
    const replaceFail = vi.fn().mockRejectedValue(new Error("disconnected"));
    const replaceClosed = vi.fn().mockResolvedValue(undefined);
    const addTrack = vi.fn();

    const peer1 = {
      connectionState: "connected",
      getSenders: () => [
        { track: makeFakeTrack("audio", "a1"), replaceTrack: vi.fn() },
        { track: makeFakeTrack("video", "v1"), replaceTrack: replace1 },
      ],
      addTrack: vi.fn(),
    } as unknown as RTCPeerConnection;

    const peerFail = {
      connectionState: "connected",
      getSenders: () => [{ track: makeFakeTrack("video", "v2"), replaceTrack: replaceFail }],
      addTrack: vi.fn(),
    } as unknown as RTCPeerConnection;

    const peerClosed = {
      connectionState: "closed",
      getSenders: () => [{ track: makeFakeTrack("video", "v3"), replaceTrack: replaceClosed }],
      addTrack: vi.fn(),
    } as unknown as RTCPeerConnection;

    const peerNoVideo = {
      connectionState: "connected",
      getSenders: () => [{ track: makeFakeTrack("audio", "a4"), replaceTrack: vi.fn() }],
      addTrack,
    } as unknown as RTCPeerConnection;

    const fakeStream = new FakeMediaStream([screenTrack]) as unknown as MediaStream;
    const count = await replaceVideoTrackOnPeers(
      [peer1, peerFail, peerClosed, peerNoVideo],
      screenTrack,
      fakeStream,
    );

    expect(count).toBe(2);
    expect(replace1).toHaveBeenCalledWith(screenTrack);
    expect(replaceClosed).not.toHaveBeenCalled();
    expect(addTrack).toHaveBeenCalledWith(screenTrack, fakeStream);
  });

  it("stops every track safely in stopStreamTracks", () => {
    const t1 = makeFakeTrack("video", "v1");
    const t2 = makeFakeTrack("audio", "a1");
    const stream = new FakeMediaStream([t1, t2]) as unknown as MediaStream;
    stopStreamTracks(stream);
    expect(t1.stop).toHaveBeenCalledTimes(1);
    expect(t2.stop).toHaveBeenCalledTimes(1);
    expect(() => stopStreamTracks(null)).not.toThrow();
  });

  it("reports screen share support accurately from navigator.mediaDevices", () => {
    const origNav = globalThis.navigator;
    Object.defineProperty(globalThis, "navigator", {
      value: { mediaDevices: { getDisplayMedia: vi.fn() } },
      configurable: true,
    });
    expect(supportsScreenShare()).toBe(true);

    Object.defineProperty(globalThis, "navigator", {
      value: { mediaDevices: {} },
      configurable: true,
    });
    expect(supportsScreenShare()).toBe(false);

    Object.defineProperty(globalThis, "navigator", {
      value: origNav,
      configurable: true,
    });
  });

  it("falls back to { video: true } on constrained getDisplayMedia failure and returns unsupported on mobile browsers without it", async () => {
    const origNav = globalThis.navigator;
    try {
      // Mobile Safari / Android Chrome without getDisplayMedia -> unsupported (opens phone share sheet)
      Object.defineProperty(globalThis, "navigator", {
        value: { mediaDevices: {} },
        configurable: true,
      });
      expect(await requestNativeScreenShare()).toEqual({ status: "unsupported" });

      // Mobile browser that rejects frameRate constraint -> retries with { video: true }
      const track = makeFakeTrack("video", "mobile-screen");
      const stream = new FakeMediaStream([track]) as unknown as MediaStream;
      const getDisplayMedia = vi
        .fn()
        .mockRejectedValueOnce(new DOMException("Bad constraint", "OverconstrainedError"))
        .mockResolvedValueOnce(stream);

      Object.defineProperty(globalThis, "navigator", {
        value: { mediaDevices: { getDisplayMedia } },
        configurable: true,
      });

      const res = await requestNativeScreenShare();
      expect(res.status).toBe("ok");
      expect(getDisplayMedia).toHaveBeenNthCalledWith(2, { video: true });
    } finally {
      Object.defineProperty(globalThis, "navigator", {
        value: origNav,
        configurable: true,
      });
    }
  });

  it("centers phone media frames cleanly inside a portrait canvas", () => {
    const fillRect = vi.fn();
    const drawImage = vi.fn();
    const ctx = {
      fillStyle: "",
      fillRect,
      drawImage,
    } as unknown as CanvasRenderingContext2D;

    const fakeImg = {} as CanvasImageSource;
    drawContainedFrame(ctx, fakeImg, 1600, 900, 720, 1280);

    expect(fillRect).toHaveBeenCalledWith(0, 0, 720, 1280);
    expect(drawImage).toHaveBeenCalledWith(fakeImg, 0, 437.5, 720, 405);
  });
});

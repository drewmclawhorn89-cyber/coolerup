import { describe, expect, it, vi } from "vitest";
import {
  buildBroadcastStream,
  replaceVideoTrackOnPeers,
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
});

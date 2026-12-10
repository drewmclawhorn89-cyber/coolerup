import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Regression tests for the feed's borrowed YouTube sound player.
 *
 * A video that borrowed a YouTube / YouTube Music song used to render a 1px
 * `<iframe>` inside the card and fire `postMessage` play/mute commands at it.
 * That was silent on most devices: YouTube will not start in a frame that is not
 * really rendered, the commands were sent before the frame existed, and nothing
 * could tell a working player from an autoplay block.
 *
 * These tests stub the IFrame Player API so the real module logic runs without
 * touching YouTube's servers.
 */

type Command = string;

class FakePlayer {
  static instances: FakePlayer[] = [];
  /** When true the browser "refuses" to unmute (iOS / strict autoplay). */
  static refuseUnmute = false;

  readonly options: {
    videoId?: string;
    playerVars?: Record<string, string | number>;
    events?: {
      onReady?: () => void;
      onStateChange?: (event: { data: number }) => void;
      onError?: (event?: { data?: number }) => void;
    };
  };
  readonly commands: Command[] = [];
  readonly mountTag: string;
  /** The iframe the real API swaps in for the div it is handed. */
  readonly frame: HTMLIFrameElement;
  state = -1;
  muted = true;
  volume = 100;
  currentTime = 0;
  duration = 0;
  destroyed = false;

  constructor(element: HTMLElement, options: FakePlayer["options"]) {
    const frame = document.createElement("iframe");
    frame.id = element.id;
    element.replaceWith(frame);
    this.frame = frame;
    this.mountTag = element.tagName;
    this.options = options;
    FakePlayer.instances.push(this);
  }

  playVideo() {
    this.commands.push("playVideo");
    this.state = 1;
  }
  pauseVideo() {
    this.commands.push("pauseVideo");
    this.state = 2;
  }
  seekTo(seconds: number, ahead?: boolean) {
    this.commands.push(`seekTo:${seconds}:${ahead ? 1 : 0}`);
    this.currentTime = seconds;
  }
  setVolume(volume: number) {
    this.volume = volume;
  }
  getVolume() {
    return this.volume;
  }
  mute() {
    this.commands.push("mute");
    this.muted = true;
  }
  unMute() {
    this.commands.push("unMute");
    if (!FakePlayer.refuseUnmute) this.muted = false;
  }
  isMuted() {
    return this.muted;
  }
  getPlayerState() {
    return this.state;
  }
  getCurrentTime() {
    return this.currentTime;
  }
  getDuration() {
    return this.duration;
  }
  loadVideoById(videoId: string, startSeconds?: number) {
    this.commands.push(`loadVideoById:${videoId}:${startSeconds ?? 0}`);
    this.options.videoId = videoId;
    this.state = -1;
  }
  destroy() {
    this.destroyed = true;
  }

  fireReady() {
    this.options.events?.onReady?.();
  }

  fireState(state: number) {
    this.state = state;
    this.options.events?.onStateChange?.({ data: state });
  }
}

type OverlayModule = typeof import("@/lib/youtubeSoundOverlay");

async function freshModule(): Promise<OverlayModule> {
  vi.resetModules();
  return import("@/lib/youtubeSoundOverlay");
}

function hostEl(): HTMLElement | null {
  return document.getElementById("coolerup-youtube-sound-overlay");
}

describe("YouTube sound overlay player", () => {
  beforeEach(() => {
    FakePlayer.instances = [];
    FakePlayer.refuseUnmute = false;
    document.body.innerHTML = "";
    (window as unknown as { YT?: unknown }).YT = { Player: FakePlayer };
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    delete (window as unknown as { YT?: unknown }).YT;
    document.body.innerHTML = "";
  });

  it("mounts a 200x200 off-screen player (never a 1px frame) and plays with sound", async () => {
    const overlay = await freshModule();
    await overlay.playYouTubeSoundOverlay({
      videoId: "4NRXx6U8ABQ",
      owner: "card-1",
      muted: false,
      volume: 100,
    });

    const player = FakePlayer.instances[0]!;
    // YouTube replaces the div it is handed, so it must always get a DIV.
    expect(player.mountTag).toBe("DIV");
    expect(player.options.playerVars?.["enablejsapi"]).toBe(1);

    const host = hostEl()!;
    expect(host).not.toBeNull();
    expect(host.style.width).toBe("200px");
    expect(host.style.height).toBe("200px");
    expect(host.style.pointerEvents).toBe("none");

    player.fireReady();
    vi.advanceTimersByTime(500);

    expect(player.commands).toContain("unMute");
    expect(player.commands).toContain("playVideo");
    expect(player.muted).toBe(false);
    expect(overlay.getYouTubeSoundOverlaySnapshot().status).toBe("playing");
    expect(overlay.getYouTubeSoundOverlaySnapshot().videoId).toBe("4NRXx6U8ABQ");
  });

  it("parks a request that arrives while the player is booting instead of tearing it down", async () => {
    const overlay = await freshModule();
    await overlay.playYouTubeSoundOverlay({ videoId: "first", owner: "card-1", muted: true });
    const player = FakePlayer.instances[0]!;
    // A second sound is requested before `onReady` fires.
    void overlay.playYouTubeSoundOverlay({ videoId: "second", owner: "card-1", muted: true });

    expect(FakePlayer.instances).toHaveLength(1);
    expect(player.destroyed).toBe(false);

    player.fireReady();
    vi.advanceTimersByTime(500);

    expect(player.commands.some((c) => c.startsWith("loadVideoById:second"))).toBe(true);
    expect(overlay.currentYouTubeSoundOverlayVideoId()).toBe("second");
  });

  it("mute changes never reload the video", async () => {
    const overlay = await freshModule();
    await overlay.playYouTubeSoundOverlay({ videoId: "abc", owner: "card-1", muted: true });
    const player = FakePlayer.instances[0]!;
    player.fireReady();
    vi.advanceTimersByTime(500);

    overlay.setYouTubeSoundOverlayMuted(false, "card-1");
    vi.advanceTimersByTime(500);
    overlay.setYouTubeSoundOverlayMuted(true, "card-1");

    expect(player.commands.filter((c) => c.startsWith("loadVideoById"))).toHaveLength(0);
    expect(player.commands).toContain("unMute");
    expect(player.commands).toContain("mute");
  });

  it("reports `blocked` when the browser refuses to unmute, so the card can offer a tap target", async () => {
    const overlay = await freshModule();
    FakePlayer.refuseUnmute = true;
    await overlay.playYouTubeSoundOverlay({ videoId: "abc", owner: "card-1", muted: false });
    const player = FakePlayer.instances[0]!;
    player.fireReady();
    vi.advanceTimersByTime(600);

    expect(overlay.getYouTubeSoundOverlaySnapshot().status).toBe("blocked");
  });

  it("grows into an on-screen player when revealed and shrinks back when hidden", async () => {
    const overlay = await freshModule();
    await overlay.playYouTubeSoundOverlay({ videoId: "abc", owner: "card-1", muted: false });
    const player = FakePlayer.instances[0]!;
    player.fireReady();

    overlay.setYouTubeSoundOverlayVisible(true);
    const host = hostEl()!;
    expect(host.style.width).toBe("260px");
    expect(host.style.pointerEvents).toBe("auto");
    expect(host.getAttribute("aria-hidden")).toBe("false");
    // The revealed player must be tappable so YouTube's own controls work.
    expect(overlay.getYouTubeSoundOverlaySnapshot().visible).toBe(true);

    overlay.setYouTubeSoundOverlayVisible(false);
    expect(host.style.width).toBe("200px");
    expect(host.style.pointerEvents).toBe("none");
  });

  it("only the owning card may pause or stop the shared player", async () => {
    const overlay = await freshModule();
    await overlay.playYouTubeSoundOverlay({ videoId: "abc", owner: "card-1", muted: true });
    const player = FakePlayer.instances[0]!;
    player.fireReady();
    vi.advanceTimersByTime(500);

    overlay.pauseYouTubeSoundOverlay("card-2");
    expect(player.state).toBe(1);

    overlay.pauseYouTubeSoundOverlay("card-1");
    expect(player.state).toBe(2);

    overlay.stopYouTubeSoundOverlay("card-2");
    expect(overlay.getYouTubeSoundOverlaySnapshot().status).toBe("paused");

    overlay.stopYouTubeSoundOverlay("card-1");
    expect(overlay.getYouTubeSoundOverlaySnapshot().status).toBe("idle");
    expect(overlay.getYouTubeSoundOverlaySnapshot().videoId).toBe("");
  });

  it("loops the clip by seeking back to the start when YouTube ends it", async () => {
    const overlay = await freshModule();
    await overlay.playYouTubeSoundOverlay({
      videoId: "abc",
      owner: "card-1",
      start: 42,
      muted: true,
    });
    const player = FakePlayer.instances[0]!;
    player.fireReady();
    vi.advanceTimersByTime(500);

    player.fireState(0);

    expect(player.commands).toContain("seekTo:42:1");
    expect(player.state).toBe(1);
  });
});

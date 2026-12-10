import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Regression tests for the Sound Picker's YouTube previews.
 *
 * Two bugs made the sound list silent:
 *
 * 1. The hidden player was rebuilt onto the <iframe> left behind by the
 *    previous player. `new YT.VideoPlayer(div)` replaces `div` with an iframe,
 *    so the "mount" was a dead iframe: the player reported itself ready and
 *    then never loaded a video. A second tap therefore bricked previews.
 * 2. The Music tab leaves the shared player muted, and the picker inherited
 *    that volume, so previews played (state 1, real duration) but inaudible.
 *
 * These tests stub the YouTube IFrame API so they exercise the real module
 * logic without touching YouTube's servers.
 */

type Command = { name: string; args: unknown[] };

class FakePlayer {
  static instances: FakePlayer[] = [];

  readonly options: {
    videoId?: string;
    events?: {
      onReady?: () => void;
      onStateChange?: (event: { data: number }) => void;
      onError?: (event: { data: number }) => void;
    };
  };
  readonly commands: Command[] = [];
  readonly mountId: string;
  /** Tag name of the element YouTube was handed: must always be a DIV. */
  readonly mountTag: string;
  destroyed = false;
  volume = 100;
  currentTime = 0;
  duration = 0;

  constructor(element: HTMLElement, options: FakePlayer["options"]) {
    // The real API replaces the element it is handed with an <iframe>.
    const iframe = document.createElement("iframe");
    iframe.id = element.id;
    element.replaceWith(iframe);
    this.mountId = element.id;
    this.mountTag = element.tagName;
    this.options = options;
    FakePlayer.instances.push(this);
  }

  playVideo() {
    this.commands.push({ name: "playVideo", args: [] });
  }
  pauseVideo() {
    this.commands.push({ name: "pauseVideo", args: [] });
  }
  seekTo(seconds: number, ahead?: boolean) {
    this.commands.push({ name: "seekTo", args: [seconds, ahead] });
  }
  setVolume(volume: number) {
    this.volume = volume;
    this.commands.push({ name: "setVolume", args: [volume] });
  }
  getCurrentTime() {
    return this.currentTime;
  }
  getDuration() {
    return this.duration;
  }
  loadVideoById(videoId: string) {
    this.commands.push({ name: "loadVideoById", args: [videoId] });
  }
  destroy() {
    this.destroyed = true;
    this.commands.push({ name: "destroy", args: [] });
  }

  /** Pretend YouTube finished booting. */
  fireReady() {
    this.options.events?.onReady?.();
  }

  named(name: string) {
    return this.commands.filter((c) => c.name === name).map((c) => c.args);
  }
}

type AudioModule = typeof import("@/lib/youtubeAudio");

async function freshModule(): Promise<AudioModule> {
  vi.resetModules();
  return import("@/lib/youtubeAudio");
}

describe("YouTube audio preview player", () => {
  beforeEach(() => {
    FakePlayer.instances = [];
    document.body.innerHTML = "";
    (window as unknown as { YT?: unknown }).YT = { Player: FakePlayer };
  });

  afterEach(() => {
    delete (window as unknown as { YT?: unknown }).YT;
    document.body.innerHTML = "";
  });

  it("mounts the first player on a real div, never on an iframe", async () => {
    const audio = await freshModule();
    await audio.loadYouTubeAudio("videoA", true);

    const player = FakePlayer.instances[0]!;
    expect(player.mountId).toBe("coolerup-youtube-audio-inner");
    // The mount handed to YouTube must be a DIV, which the API then replaces
    // with an iframe. Handing it the leftover iframe gives a dead player.
    expect(player.mountTag).toBe("DIV");
    expect(document.querySelector("#coolerup-youtube-audio")!.firstElementChild!.tagName).toBe(
      "IFRAME",
    );
  });

  it("does not destroy a player that is still booting, and plays the newest request", async () => {
    const audio = await freshModule();

    // Tap A, then tap B before the player finished booting.
    const first = audio.loadYouTubeAudio("videoA", true);
    const second = audio.loadYouTubeAudio("videoB", true);
    await Promise.all([first, second]);

    expect(FakePlayer.instances).toHaveLength(1);
    const player = FakePlayer.instances[0]!;
    expect(player.destroyed).toBe(false);
    expect(player.options.videoId).toBe("videoA");

    player.fireReady();

    // The later tap wins.
    expect(player.named("loadVideoById")).toEqual([["videoB"]]);
    expect(player.named("playVideo").length).toBeGreaterThanOrEqual(1);
    expect(audio.currentYouTubeVideoId()).toBe("videoB");
  });

  it("reuses a ready player for a second tap instead of rebuilding it", async () => {
    const audio = await freshModule();
    await audio.loadYouTubeAudio("videoA", true);
    FakePlayer.instances[0]!.fireReady();

    await audio.loadYouTubeAudio("videoB", true);

    expect(FakePlayer.instances).toHaveLength(1);
    expect(FakePlayer.instances[0]!.named("loadVideoById")).toEqual([["videoB"]]);
    expect(FakePlayer.instances[0]!.destroyed).toBe(false);
  });

  it("previews audibly even when the Music tab left the player muted", async () => {
    const audio = await freshModule();
    await audio.loadYouTubeAudio("videoA", true);
    const player = FakePlayer.instances[0]!;
    player.fireReady();

    // The Music tab mutes the shared player...
    audio.setYouTubeVolume(0);
    expect(player.volume).toBe(0);

    // ...then a sound preview asks for full volume.
    await audio.loadYouTubeAudio("videoB", true, { volume: 100 });

    expect(player.volume).toBe(100);
    expect(player.named("setVolume").at(-1)).toEqual([100]);
    expect(audio.getYouTubeVolume()).toBe(0);
  });

  it("applies a one-off preview volume to a player that is still booting", async () => {
    const audio = await freshModule();
    audio.setYouTubeVolume(0);

    await audio.loadYouTubeAudio("videoA", true, { volume: 100 });
    const player = FakePlayer.instances[0]!;
    expect(player.volume).toBe(100); // constructor default, not yet set

    player.fireReady();
    expect(player.named("setVolume")).toEqual([[100]]);
    expect(player.volume).toBe(100);
  });

  it("rebuilds on a fresh mount after a full teardown", async () => {
    const audio = await freshModule();
    await audio.loadYouTubeAudio("videoA", true);
    FakePlayer.instances[0]!.fireReady();

    audio.destroyYouTubeAudio();
    expect(document.querySelector("#coolerup-youtube-audio")).toBeNull();

    await audio.loadYouTubeAudio("videoB", true);
    expect(FakePlayer.instances).toHaveLength(2);
    // A brand new mount div, so YouTube is not handed the old iframe.
    expect(FakePlayer.instances[1]!.mountId).toBe("coolerup-youtube-audio-inner");
    expect(FakePlayer.instances[1]!.mountTag).toBe("DIV");
    expect(FakePlayer.instances[1]!.destroyed).toBe(false);
  });

  it("clears the loaded video on stop so the next tap starts clean", async () => {
    const audio = await freshModule();
    await audio.loadYouTubeAudio("videoA", true);
    FakePlayer.instances[0]!.fireReady();

    audio.stopYouTubeAudio();

    expect(audio.currentYouTubeVideoId()).toBe("");
    expect(FakePlayer.instances[0]!.named("pauseVideo")).toHaveLength(1);
  });
});

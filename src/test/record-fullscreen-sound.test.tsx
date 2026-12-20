// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Sound } from "@/lib/sounds";

const soundMocks = vi.hoisted(() => ({
  playYouTubeSoundOverlay: vi.fn(async () => {}),
  restartYouTubeSoundOverlay: vi.fn(),
  setYouTubeSoundOverlayMuted: vi.fn(),
  setYouTubeSoundOverlayVisible: vi.fn(),
  stopYouTubeSoundOverlay: vi.fn(),
  createSoundTrack: vi.fn(),
  primeAudioElement: vi.fn(() => null),
  canMixSound: vi.fn(() => true),
  audioPlays: [] as HTMLAudioElement[],
  mockTracks: [] as Array<{
    failed: boolean;
    canMix: boolean;
    play: ReturnType<typeof vi.fn>;
    pause: ReturnType<typeof vi.fn>;
    seekToStart: ReturnType<typeof vi.fn>;
    setMuted: ReturnType<typeof vi.fn>;
    createRecordingMix: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
  }>,
  mockRecorders: [] as Array<{
    state: "inactive" | "recording";
    mimeType: string;
    ondataavailable: ((e: { data: Blob }) => void) | null;
    onstop: (() => void) | null;
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
  }>,
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: "u1" },
    handle: "tester",
    profile: null,
    isAdmin: false,
    signIn: vi.fn(),
  }),
}));

vi.mock("@/lib/subscriptions", () => ({
  planById: () => undefined,
  useQualityEntitlement: () => ({ maxQuality: "4k", has4k: true, has8k: false, sub: null }),
}));

vi.mock("@/lib/videoQuality", () => ({
  clampCaptureResolution: (res: string) => res,
  createMediaRecorderWithQuality: (_stream: MediaStream, mimeType?: string) => {
    const rec = {
      state: "inactive" as "inactive" | "recording",
      mimeType: mimeType || "video/webm",
      ondataavailable: null as ((e: { data: Blob }) => void) | null,
      onstop: null as (() => void) | null,
      start: vi.fn(() => {
        rec.state = "recording";
      }),
      stop: vi.fn(() => {
        rec.state = "inactive";
        rec.ondataavailable?.({ data: new Blob(["video-bytes"], { type: "video/webm" }) });
        rec.onstop?.();
      }),
    };
    soundMocks.mockRecorders.push(rec);
    return rec as unknown as MediaRecorder;
  },
  getResolutionPreset: () => ({ shortLabel: "4K", width: 3840, height: 2160 }),
  getUserMediaWithFallback: async () =>
    ({
      getTracks: () => [{ stop: vi.fn() }],
      getVideoTracks: () => [],
      getAudioTracks: () => [],
    }) as unknown as MediaStream,
  nextCaptureResolution: (res: string) => res,
  useCaptureResolution: () => ({ resolution: "4k", setResolution: vi.fn() }),
}));

vi.mock("@/lib/face", () => ({ useFaceTracker: () => ({ current: null }) }));
vi.mock("@/lib/christmas", () => ({ useChristmasMode: () => true }));
vi.mock("@/lib/tiktokLink", () => ({
  publishVideoToTikTok: vi.fn(),
  useTikTokAccount: () => ({ account: null, loading: false, checked: true, refresh: vi.fn() }),
}));
vi.mock("@/components/AnimalOverlay", () => ({ AnimalOverlay: () => null }));
vi.mock("@/components/ChristmasOverlay", () => ({ ChristmasOverlay: () => null }));
vi.mock("@/components/TikTokVideoEditor", () => ({ TikTokVideoEditorModal: () => null }));
vi.mock("@/components/KidsVideoFields", () => ({ KidsVideoFields: () => null }));
vi.mock("@/components/TikTokPostFields", () => ({ TikTokPostFields: () => null }));
vi.mock("@/components/SoundPickerDialog", () => ({ SoundPickerDialog: () => null }));

vi.mock("@/lib/sounds", () => ({
  isYouTubeSound: (s: Sound | null | undefined) =>
    s?.source === "youtube" && Boolean(s.youtube_url),
  soundAudioUrl: async (s: Sound | null | undefined) => s?.audio_url ?? "",
}));

vi.mock("@/lib/youtubeSoundOverlay", () => ({
  playYouTubeSoundOverlay: soundMocks.playYouTubeSoundOverlay,
  restartYouTubeSoundOverlay: soundMocks.restartYouTubeSoundOverlay,
  setYouTubeSoundOverlayMuted: soundMocks.setYouTubeSoundOverlayMuted,
  setYouTubeSoundOverlayVisible: soundMocks.setYouTubeSoundOverlayVisible,
  stopYouTubeSoundOverlay: soundMocks.stopYouTubeSoundOverlay,
  useYouTubeSoundOverlay: () => ({
    status: "playing",
    videoId: "",
    owner: "",
    muted: false,
    visible: false,
  }),
}));

vi.mock("@/lib/sound-mixer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/sound-mixer")>();
  return {
    ...actual,
    canMixSound: soundMocks.canMixSound,
    primeAudioElement: soundMocks.primeAudioElement,
    createSoundTrack: soundMocks.createSoundTrack,
  };
});

const { RecordDialog } = await import("@/components/RecordDialog");
const realSoundMixer =
  await vi.importActual<typeof import("@/lib/sound-mixer")>("@/lib/sound-mixer");

const COOLERUP_SOUND: Sound = {
  id: "sound-cool-1",
  original_video_id: null,
  audio_url: "https://cdn.example.com/beat.mp3",
  title: "Holiday Beat",
  creator_username: "dj",
  uses_count: 10,
  created_at: "2026-12-01T00:00:00Z",
  source: "own",
};

const YOUTUBE_SOUND: Sound = {
  id: "sound-yt-1",
  original_video_id: null,
  audio_url: "",
  title: "Winter Song",
  creator_username: "Artist",
  uses_count: 42,
  created_at: "2026-12-01T00:00:00Z",
  source: "youtube",
  youtube_url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
};

function makeTrack(canMix = true) {
  const track = {
    failed: false,
    canMix,
    play: vi.fn(async () => true),
    pause: vi.fn(),
    seekToStart: vi.fn(),
    setMuted: vi.fn(),
    createRecordingMix: vi.fn(() => ({
      stream: { getTracks: () => [], getVideoTracks: () => [], getAudioTracks: () => [] },
      release: vi.fn(),
    })),
    dispose: vi.fn(),
  };
  soundMocks.mockTracks.push(track);
  return track;
}

describe("RecordDialog full-screen camera, clean recording UI & audible sound", () => {
  beforeEach(() => {
    soundMocks.mockTracks.length = 0;
    soundMocks.mockRecorders.length = 0;
    soundMocks.audioPlays.length = 0;
    soundMocks.playYouTubeSoundOverlay.mockClear();
    soundMocks.restartYouTubeSoundOverlay.mockClear();
    soundMocks.setYouTubeSoundOverlayMuted.mockClear();
    soundMocks.stopYouTubeSoundOverlay.mockClear();
    soundMocks.canMixSound.mockReturnValue(true);
    soundMocks.createSoundTrack.mockImplementation(() => makeTrack(true));

    vi.stubGlobal("MediaRecorder", { isTypeSupported: () => true });
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: () => "blob:mock-preview",
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(),
    });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (
      this: HTMLMediaElement,
    ) {
      soundMocks.audioPlays.push(this as HTMLAudioElement);
      return Promise.resolve();
    });
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn() },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    cleanup();
  });

  it("renders a full-screen edge-to-edge camera above snow & banners and hides setup chrome while recording", async () => {
    render(
      <RecordDialog
        open
        onOpenChange={vi.fn()}
        username="tester"
        onUploadInstead={vi.fn()}
        sound={COOLERUP_SOUND}
      />,
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    const dialog = screen.getByRole("dialog");
    expect(dialog.className).toContain("!inset-0");
    expect(dialog.className).toContain("!h-[100dvh]");
    expect(dialog.className).toContain("!max-h-none");
    expect(dialog.className).toContain("!w-screen");
    expect(dialog.className).toContain("!rounded-none");
    expect(dialog.className).toContain("z-[75]");

    const videoEl = dialog.querySelector("video") as HTMLVideoElement;
    expect(videoEl).toBeTruthy();
    expect(videoEl.className).toContain("absolute");
    expect(videoEl.className).toContain("inset-0");
    expect(videoEl.className).toContain("object-cover");
    expect(videoEl.className).not.toContain("-scale-x-100");
    expect(videoEl.style.transform).toContain("scaleX(-1)");

    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Camera resolution/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Switch to back camera/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Sound: Holiday Beat/i })).toBeTruthy();
    expect(screen.getByRole("radiogroup", { name: "Christmas filters" })).toBeTruthy();
    expect(screen.getByRole("radiogroup", { name: "Animal filters" })).toBeTruthy();
    expect(screen.getByRole("radiogroup", { name: "Filters" })).toBeTruthy();
    expect(screen.getByRole("radiogroup", { name: "Recording duration" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Upload" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Start recording" }));

    expect(screen.getByRole("button", { name: "Stop recording" })).toBeTruthy();
    expect(screen.getByText("0:00 / 1:00")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Camera resolution/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Switch to back camera/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Sound: Holiday Beat/i })).toBeNull();
    expect(screen.queryByRole("radiogroup", { name: "Christmas filters" })).toBeNull();
    expect(screen.queryByRole("radiogroup", { name: "Animal filters" })).toBeNull();
    expect(screen.queryByRole("radiogroup", { name: "Filters" })).toBeNull();
    expect(screen.queryByRole("radiogroup", { name: "Recording duration" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Upload" })).toBeNull();
    expect(screen.getAllByText("Holiday Beat").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole("button", { name: "Mute sound" })).toBeTruthy();
  });

  it("plays Coolerup sounds cleanly when recording starts even if Web Audio mixing falls back", async () => {
    const fallbackTrack = makeTrack(false);
    soundMocks.createSoundTrack.mockReturnValue(fallbackTrack);

    render(<RecordDialog open onOpenChange={vi.fn()} username="tester" sound={COOLERUP_SOUND} />);

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(fallbackTrack.play).toHaveBeenCalled();
    fallbackTrack.play.mockClear();

    fireEvent.click(screen.getByRole("button", { name: "Start recording" }));

    expect(fallbackTrack.createRecordingMix).not.toHaveBeenCalled();
    expect(fallbackTrack.seekToStart).toHaveBeenCalledTimes(1);
    expect(fallbackTrack.play).toHaveBeenCalledTimes(1);
  });

  it("plays YouTube Music sounds via the persistent overlay player (no reloading iframe) and syncs mute", async () => {
    render(<RecordDialog open onOpenChange={vi.fn()} username="tester" sound={YOUTUBE_SOUND} />);

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(document.querySelector("iframe")).toBeNull();
    expect(soundMocks.playYouTubeSoundOverlay).toHaveBeenCalledWith(
      expect.objectContaining({
        videoId: "dQw4w9WgXcQ",
        owner: "record-dialog",
        muted: false,
        volume: 100,
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Start recording" }));
    expect(soundMocks.restartYouTubeSoundOverlay).toHaveBeenCalledWith(
      "record-dialog",
      expect.any(Number),
    );

    fireEvent.click(screen.getByRole("button", { name: "Mute sound" }));
    expect(soundMocks.setYouTubeSoundOverlayMuted).toHaveBeenCalledWith(true, "record-dialog");
  });

  it("falls back in sound-mixer to non-CORS <audio> playback if CORS blocks Web Audio", async () => {
    const createdAudios: FakeAudio[] = [];
    class FakeAudio {
      src = "";
      crossOrigin: string | null = null;
      loop = false;
      preload = "";
      muted = false;
      volume = 1;
      currentTime = 0;
      private listeners = new Map<string, Array<() => void>>();
      constructor() {
        createdAudios.push(this);
      }
      setAttribute() {}
      removeAttribute(attr: string) {
        if (attr === "crossorigin") this.crossOrigin = null;
      }
      load() {}
      pause() {}
      play = vi.fn(async () => undefined);
      addEventListener(evt: string, cb: () => void) {
        const list = this.listeners.get(evt) ?? [];
        list.push(cb);
        this.listeners.set(evt, list);
      }
      triggerError() {
        for (const cb of this.listeners.get("error") ?? []) cb();
      }
    }
    class MockAudioContext {
      state = "running";
      destination = {};
      resume = vi.fn(async () => undefined);
      close = vi.fn(async () => undefined);
      createGain() {
        return { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
      }
      createMediaElementSource() {
        return { connect: vi.fn(), disconnect: vi.fn() };
      }
    }
    vi.stubGlobal("Audio", FakeAudio);
    vi.stubGlobal("AudioContext", MockAudioContext);

    const track = realSoundMixer.createSoundTrack("https://storage.example.com/song.mp3")!;
    expect(track.canMix).toBe(true);
    expect(track.failed).toBe(false);

    await track.play();
    expect(createdAudios[0]!.play).toHaveBeenCalledTimes(1);

    createdAudios[0]!.triggerError();

    expect(track.canMix).toBe(false);
    expect(track.failed).toBe(false);
    expect(createdAudios).toHaveLength(2);
    expect(createdAudios[1]!.crossOrigin).toBeNull();
    expect(createdAudios[1]!.src).toBe("https://storage.example.com/song.mp3");
    expect(createdAudios[1]!.play).toHaveBeenCalledTimes(1);

    track.dispose();
  });
});

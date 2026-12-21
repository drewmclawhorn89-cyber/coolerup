// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Sound } from "@/lib/sounds";

const soundMocks = vi.hoisted(() => ({
  playYouTubeSoundOverlay: vi.fn(async () => {}),
  pauseYouTubeSoundOverlay: vi.fn(),
  restartYouTubeSoundOverlay: vi.fn(),
  setYouTubeSoundOverlayMuted: vi.fn(),
  setYouTubeSoundOverlayVisible: vi.fn(),
  stopYouTubeSoundOverlay: vi.fn(),
  createSoundTrack: vi.fn(),
  primeAudioElement: vi.fn(() => null),
  primeAudioContext: vi.fn(() => null),
  canMixSound: vi.fn(() => true),
  uploadRecording: vi.fn(async () => "vid-1"),
  lastPickerProps: null as null | {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onSelect: (sound: Sound | null) => void;
  },
  audioPlays: [] as HTMLAudioElement[],
  mockTracks: [] as Array<{
    failed: boolean;
    canMix: boolean;
    play: ReturnType<typeof vi.fn>;
    pause: ReturnType<typeof vi.fn>;
    seekToStart: ReturnType<typeof vi.fn>;
    seekTo: ReturnType<typeof vi.fn>;
    resumeSync: ReturnType<typeof vi.fn>;
    setMuted: ReturnType<typeof vi.fn>;
    createRecordingMix: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
    options?:
      | {
          onFallback?: () => void;
          onError?: () => void;
          onPlayBlocked?: (blocked: boolean) => void;
        }
      | undefined;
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
vi.mock("@/components/TikTokTemplateStudio", () => ({
  TikTokTemplateStudio: ({ open }: { open: boolean }) =>
    open ? <div data-testid="tiktok-create-studio">Template Studio</div> : null,
}));
vi.mock("@/components/KidsVideoFields", () => ({ KidsVideoFields: () => null }));
vi.mock("@/components/TikTokPostFields", () => ({ TikTokPostFields: () => null }));
vi.mock("@/lib/loop", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/loop")>();
  return {
    ...actual,
    uploadRecording: soundMocks.uploadRecording,
  };
});

vi.mock("@/components/SoundPickerDialog", () => ({
  SoundPickerDialog: (props: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onSelect: (sound: Sound | null) => void;
  }) => {
    soundMocks.lastPickerProps = props;
    return null;
  },
}));

vi.mock("@/lib/sounds", () => ({
  isYouTubeSound: (s: Sound | null | undefined) =>
    s?.source === "youtube" && Boolean(s.youtube_url),
  soundAudioUrl: async (s: Sound | null | undefined) => s?.audio_url ?? "",
}));

vi.mock("@/lib/youtubeSoundOverlay", () => ({
  playYouTubeSoundOverlay: soundMocks.playYouTubeSoundOverlay,
  pauseYouTubeSoundOverlay: soundMocks.pauseYouTubeSoundOverlay,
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
    primeAudioContext: soundMocks.primeAudioContext,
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

function makeTrack(
  canMix = true,
  options?: {
    onFallback?: () => void;
    onError?: () => void;
    onPlayBlocked?: (blocked: boolean) => void;
  },
) {
  const track = {
    failed: false,
    canMix,
    play: vi.fn(async () => true),
    pause: vi.fn(),
    seekToStart: vi.fn(),
    seekTo: vi.fn(),
    resumeSync: vi.fn(),
    setMuted: vi.fn(),
    createRecordingMix: vi.fn(() => ({
      stream: { getTracks: () => [], getVideoTracks: () => [], getAudioTracks: () => [] },
      release: vi.fn(),
    })),
    dispose: vi.fn(),
    options,
  };
  soundMocks.mockTracks.push(track);
  return track;
}

describe("RecordDialog TikTok camera UI, full-screen layout & audible sound", () => {
  beforeEach(() => {
    soundMocks.mockTracks.length = 0;
    soundMocks.mockRecorders.length = 0;
    soundMocks.audioPlays.length = 0;
    soundMocks.lastPickerProps = null;
    soundMocks.playYouTubeSoundOverlay.mockClear();
    soundMocks.pauseYouTubeSoundOverlay.mockClear();
    soundMocks.restartYouTubeSoundOverlay.mockClear();
    soundMocks.setYouTubeSoundOverlayMuted.mockClear();
    soundMocks.stopYouTubeSoundOverlay.mockClear();
    soundMocks.uploadRecording.mockClear();
    soundMocks.canMixSound.mockReturnValue(true);
    soundMocks.createSoundTrack.mockImplementation(
      (
        _url: string,
        opts?: {
          onFallback?: () => void;
          onError?: () => void;
          onPlayBlocked?: (blocked: boolean) => void;
        },
      ) => makeTrack(true, opts),
    );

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
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    cleanup();
  });

  it("renders the full-screen TikTok camera buttons and hides setup controls while recording", async () => {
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

    // Top bar & TikTok vertical right rail buttons
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Sound: Holiday Beat/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Switch to back camera/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Turn flash on" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Countdown timer" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Camera layout" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Teleprompter" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Speed and camera settings" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Camera resolution/i })).toBeTruthy();

    // Bottom mode & duration strip + circular Effects + Upload + CAMERA / CREATE dock
    expect(screen.getByRole("radiogroup", { name: "Recording duration" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Photo mode" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Text post mode" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Effects and filters" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Upload" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "CAMERA" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "CREATE" })).toBeTruthy();

    // Opening Effects drawer reveals Christmas, Animal, and Color filters cleanly
    fireEvent.click(screen.getByRole("button", { name: "Effects and filters" }));
    expect(screen.getByRole("radiogroup", { name: "Christmas filters" })).toBeTruthy();
    expect(screen.getByRole("radiogroup", { name: "Animal filters" })).toBeTruthy();
    expect(screen.getByRole("radiogroup", { name: "Filters" })).toBeTruthy();

    // Starting recording hides all setup chrome & docks
    fireEvent.click(screen.getByRole("button", { name: "Start recording" }));

    expect(screen.getByRole("button", { name: "Stop recording" })).toBeTruthy();
    expect(screen.getByText("0:00 / 1:00")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Camera resolution/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Switch to back camera/i })).toBeNull();
    expect(screen.queryByRole("button", { name: "Turn flash on" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Countdown timer" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Sound: Holiday Beat/i })).toBeNull();
    expect(screen.queryByRole("radiogroup", { name: "Christmas filters" })).toBeNull();
    expect(screen.queryByRole("radiogroup", { name: "Animal filters" })).toBeNull();
    expect(screen.queryByRole("radiogroup", { name: "Filters" })).toBeNull();
    expect(screen.queryByRole("radiogroup", { name: "Recording duration" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Upload" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "CREATE" })).toBeNull();
    expect(screen.getAllByText("Holiday Beat").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole("button", { name: "Mute sound" })).toBeTruthy();
  });

  it("supports Flash, 3s Countdown Timer, Layout, Teleprompter, Speed, PHOTO, TEXT, and CREATE", async () => {
    vi.useFakeTimers();
    render(<RecordDialog open onOpenChange={vi.fn()} username="tester" />);

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    // Flash toggle
    fireEvent.click(screen.getByRole("button", { name: "Turn flash on" }));
    expect(screen.getByRole("button", { name: "Turn flash off" })).toBeTruthy();

    // Layout & Speed panels
    fireEvent.click(screen.getByRole("button", { name: "Camera layout" }));
    expect(screen.getByRole("button", { name: "Split" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Split" }));

    fireEvent.click(screen.getByRole("button", { name: "Speed and camera settings" }));
    expect(screen.getByRole("button", { name: "2x" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "2x" }));

    // Teleprompter toggle
    fireEvent.click(screen.getByRole("button", { name: "Teleprompter" }));
    expect(screen.getByLabelText("Teleprompter script")).toBeTruthy();

    // Countdown 3s auto-starts recording
    fireEvent.click(screen.getByRole("button", { name: "Countdown timer" }));
    fireEvent.click(screen.getByRole("button", { name: "3s" }));
    fireEvent.click(screen.getByRole("button", { name: "Start recording" }));
    expect(screen.getByText("3")).toBeTruthy();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(screen.getByRole("button", { name: "Stop recording" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Stop recording" }));
    fireEvent.click(screen.getByRole("button", { name: "Retake" }));

    // Switch to PHOTO mode & TEXT mode & back to 15s without losing the <video> stream element
    fireEvent.click(screen.getByRole("radio", { name: "Photo mode" }));
    expect(screen.getByRole("button", { name: "Take photo" })).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "Text post mode" }));
    expect(screen.getByLabelText("Text post content")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Create text post" })).toBeTruthy();

    // Camera <video> stays mounted across TEXT mode so returning to 15s keeps live video
    const videoElDuringText = screen.getByRole("dialog").querySelector("video") as HTMLVideoElement;
    expect(videoElDuringText).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Record up to 15s" }));
    expect(screen.getByText("0:00 / 0:15")).toBeTruthy();
    expect(screen.getByRole("dialog").querySelector("video")).toBe(videoElDuringText);

    fireEvent.click(screen.getByRole("tab", { name: "CREATE" }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByTestId("tiktok-create-studio")).toBeTruthy();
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

  it("detects suspended AudioContext in sound-mixer and falls back cleanly on CORS error", async () => {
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
    let ctxState: "suspended" | "running" = "suspended";
    class MockAudioContext {
      get state() {
        return ctxState;
      }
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

    // Suspended AudioContext reports blocked (false) so UI shows Tap to hear sound
    const blocked = await track.play();
    expect(blocked).toBe(false);
    expect(createdAudios[0]!.play).toHaveBeenCalledTimes(1);

    // Once resumed on tap, play() reports audible (true)
    ctxState = "running";
    const resumed = await track.play();
    expect(resumed).toBe(true);

    createdAudios[0]!.triggerError();

    expect(track.canMix).toBe(false);
    expect(track.failed).toBe(false);
    expect(createdAudios).toHaveLength(2);
    expect(createdAudios[1]!.crossOrigin).toBeNull();
    expect(createdAudios[1]!.src).toBe("https://storage.example.com/song.mp3");
    expect(createdAudios[1]!.play).toHaveBeenCalledTimes(1);

    track.dispose();
  });

  it("resumes interrupted iOS AudioContext, starts audio.play() synchronously, and isolates speaker mute from recording mix", async () => {
    const createdAudios: Array<{
      muted: boolean;
      play: ReturnType<typeof vi.fn>;
      crossOrigin: string | null;
    }> = [];
    const createdGains: Array<{
      gain: { value: number };
      connect: ReturnType<typeof vi.fn>;
      disconnect: ReturnType<typeof vi.fn>;
    }> = [];

    class FakeAudio {
      src = "";
      crossOrigin: string | null = null;
      loop = false;
      preload = "";
      muted = false;
      volume = 1;
      currentTime = 0;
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
      addEventListener() {}
    }

    let resolveResume!: () => void;
    let ctxState: "suspended" | "interrupted" | "running" = "interrupted";
    class MockAudioContext {
      get state() {
        return ctxState;
      }
      destination = {};
      resume = vi.fn(
        () =>
          new Promise<void>((resolve) => {
            resolveResume = () => {
              ctxState = "running";
              resolve();
            };
          }),
      );
      close = vi.fn(async () => undefined);
      createGain() {
        const g = { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
        createdGains.push(g);
        return g;
      }
      createMediaElementSource() {
        return { connect: vi.fn(), disconnect: vi.fn() };
      }
    }

    vi.stubGlobal("Audio", FakeAudio);
    vi.stubGlobal("AudioContext", MockAudioContext);

    const track = realSoundMixer.createSoundTrack("https://cdn.example.com/beat.mp3")!;
    // Calling play() must call audio.play() synchronously without waiting for context.resume()
    const playPromise = track.play();
    expect(createdAudios[0]!.play).toHaveBeenCalledTimes(1);

    resolveResume();
    await expect(playPromise).resolves.toBe(true);

    // Muting speakers only zeros the monitor GainNode; the source <audio> stays unmuted so recording mix retains music!
    track.setMuted(true);
    expect(createdGains[0]!.gain.value).toBe(0);
    expect(createdAudios[0]!.muted).toBe(false);

    track.setMuted(false);
    expect(createdGains[0]!.gain.value).toBe(1);
    expect(createdAudios[0]!.muted).toBe(false);

    track.dispose();
  });

  it("plays Coolerup sound picked after recording, pauses/resumes around picker, and drops baked flag if fallback happens mid-take", async () => {
    render(<RecordDialog open onOpenChange={vi.fn()} username="tester" sound={COOLERUP_SOUND} />);

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    const track1 = soundMocks.mockTracks[0]!;
    expect(track1.play).toHaveBeenCalled();

    // Opening SoundPickerDialog pauses the active sound; closing resumes it
    fireEvent.click(screen.getByRole("button", { name: /Sound: Holiday Beat/i }));
    expect(track1.pause).toHaveBeenCalled();
    track1.play.mockClear();
    act(() => {
      soundMocks.lastPickerProps?.onOpenChange(false);
    });
    expect(track1.play).toHaveBeenCalled();

    // Start recording (canMix = true), then simulate mid-take fallback before stopping
    fireEvent.click(screen.getByRole("button", { name: "Start recording" }));
    act(() => {
      track1.canMix = false;
      track1.options?.onFallback?.();
    });
    fireEvent.click(screen.getByRole("button", { name: "Stop recording" }));

    // Video review is now open; because fallback fired, sound wasn't baked, so review <video> is muted and track1 keeps playing
    const reviewVideo = screen
      .getByRole("dialog")
      .querySelector('video[src="blob:mock-preview"]') as HTMLVideoElement;
    expect(reviewVideo).toBeTruthy();
    expect(reviewVideo.muted).toBe(true);

    // Selecting a NEW Coolerup sound during review must play it instead of keeping it paused!
    act(() => {
      soundMocks.lastPickerProps?.onOpenChange(true);
      soundMocks.lastPickerProps?.onSelect({
        ...COOLERUP_SOUND,
        id: "sound-cool-2",
        title: "New Beat",
      });
      soundMocks.lastPickerProps?.onOpenChange(false);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    const track2 = soundMocks.mockTracks[1]!;
    expect(track2.play).toHaveBeenCalled();

    // Posting after fallback must NOT pass baked = true
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Post/i }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(soundMocks.uploadRecording).toHaveBeenCalledWith(
      expect.any(Blob),
      "tester",
      "",
      "sound-cool-2",
      false,
      null,
      "New Beat",
    );
  });
});

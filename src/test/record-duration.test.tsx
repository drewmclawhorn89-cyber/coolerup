// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_RECORD_SECONDS,
  MAX_RECORD_SECONDS,
  MIN_RECORD_SECONDS,
  RECORD_DURATION_PRESETS,
  clampRecordDuration,
  formatRecordClock,
  formatRecordPresetLabel,
  isRecordDurationPreset,
} from "@/lib/recordDuration";

const mockRecorderInstances: Array<{
  state: "inactive" | "recording";
  mimeType: string;
  ondataavailable: ((e: { data: Blob }) => void) | null;
  onstop: (() => void) | null;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
}> = [];

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: null,
    handle: "tester",
    profile: null,
    isAdmin: false,
    signIn: vi.fn(),
  }),
}));

vi.mock("@/lib/subscriptions", () => ({
  planById: () => undefined,
  useQualityEntitlement: () => ({ maxQuality: "1080p", has4k: false, has8k: false, sub: null }),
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
    mockRecorderInstances.push(rec);
    return rec as unknown as MediaRecorder;
  },
  getResolutionPreset: () => ({ shortLabel: "1080p", width: 1920, height: 1080 }),
  getUserMediaWithFallback: async () =>
    ({
      getTracks: () => [{ stop: vi.fn() }],
      getVideoTracks: () => [],
      getAudioTracks: () => [],
    }) as unknown as MediaStream,
  nextCaptureResolution: (res: string) => res,
  useCaptureResolution: () => ({ resolution: "1080p", setResolution: vi.fn() }),
}));

vi.mock("@/lib/face", () => ({ useFaceTracker: () => ({ current: null }) }));
vi.mock("@/lib/christmas", () => ({ useChristmasMode: () => false }));
vi.mock("@/lib/tiktokLink", () => ({
  publishVideoToTikTok: vi.fn(),
  useTikTokAccount: () => ({ account: null, loading: false, checked: true, refresh: vi.fn() }),
}));
vi.mock("@/components/FilterBar", () => ({ FilterBar: () => null }));
vi.mock("@/components/AnimalOverlay", () => ({ AnimalOverlay: () => null }));
vi.mock("@/components/ChristmasOverlay", () => ({ ChristmasOverlay: () => null }));
vi.mock("@/components/SoundPickerDialog", () => ({ SoundPickerDialog: () => null }));
vi.mock("@/components/TikTokVideoEditor", () => ({ TikTokVideoEditorModal: () => null }));
vi.mock("@/components/KidsVideoFields", () => ({ KidsVideoFields: () => null }));
vi.mock("@/components/TikTokPostFields", () => ({ TikTokPostFields: () => null }));

const { RecordDialog } = await import("@/components/RecordDialog");

describe("recordDuration helpers", () => {
  it("spans 15 seconds to 10 minutes with expected presets", () => {
    expect(MIN_RECORD_SECONDS).toBe(15);
    expect(MAX_RECORD_SECONDS).toBe(600);
    expect(DEFAULT_RECORD_SECONDS).toBe(60);
    expect([...RECORD_DURATION_PRESETS]).toEqual([15, 30, 60, 180, 300, 600]);
  });

  it("clamps durations between 15 seconds and 10 minutes", () => {
    expect(clampRecordDuration(5)).toBe(15);
    expect(clampRecordDuration(15)).toBe(15);
    expect(clampRecordDuration(30)).toBe(30);
    expect(clampRecordDuration(195)).toBe(195);
    expect(clampRecordDuration(900)).toBe(600);
    expect(clampRecordDuration(Number.NaN)).toBe(60);
  });

  it("formats preset labels and clocks cleanly", () => {
    expect(formatRecordPresetLabel(15)).toBe("15s");
    expect(formatRecordPresetLabel(30)).toBe("30s");
    expect(formatRecordPresetLabel(60)).toBe("1m");
    expect(formatRecordPresetLabel(150)).toBe("2m 30s");
    expect(formatRecordPresetLabel(600)).toBe("10m");
    expect(formatRecordClock(15)).toBe("0:15");
    expect(formatRecordClock(30)).toBe("0:30");
    expect(formatRecordClock(60)).toBe("1:00");
    expect(formatRecordClock(600)).toBe("10:00");
    expect(isRecordDurationPreset(15)).toBe(true);
    expect(isRecordDurationPreset(30)).toBe(true);
    expect(isRecordDurationPreset(600)).toBe(true);
    expect(isRecordDurationPreset(150)).toBe(false);
  });
});

describe("RecordDialog duration selection (15s to 10m)", () => {
  beforeEach(() => {
    mockRecorderInstances.length = 0;
    vi.stubGlobal("MediaRecorder", { isTypeSupported: () => true });
    vi.stubGlobal("URL", {
      createObjectURL: () => "blob:mock-preview",
      revokeObjectURL: vi.fn(),
    });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(async () => undefined);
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

  it("lets the user pick 15s, 30s, 1m, 3m, 5m, 10m, or a custom length between 15s and 10m", async () => {
    render(<RecordDialog open onOpenChange={vi.fn()} username="tester" />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText("0:00 / 1:00")).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "Record up to 15s" }));
    expect(screen.getByText("0:00 / 0:15")).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "Record up to 30s" }));
    expect(screen.getByText("0:00 / 0:30")).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "Record up to 10m" }));
    expect(screen.getByText("0:00 / 10:00")).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "Custom recording duration" }));
    const slider = screen.getByLabelText("Custom recording duration slider") as HTMLInputElement;
    expect(slider.min).toBe("15");
    expect(slider.max).toBe("600");

    fireEvent.change(slider, { target: { value: "150" } });
    expect(screen.getByText("0:00 / 2:30")).toBeTruthy();
  });

  it("records past 60s when 10m is selected and auto-stops at 10:00", async () => {
    vi.useFakeTimers();
    render(<RecordDialog open onOpenChange={vi.fn()} username="tester" />);

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    fireEvent.click(screen.getByRole("radio", { name: "Record up to 10m" }));
    const startBtn = screen.getByRole("button", { name: "Start recording" }) as HTMLButtonElement;
    expect(startBtn.disabled).toBe(false);
    fireEvent.click(startBtn);

    expect(mockRecorderInstances).toHaveLength(1);
    const recorder = mockRecorderInstances[0]!;
    expect(recorder.start).toHaveBeenCalledTimes(1);

    // At 90 seconds, recording must still be active (not cut off at 60s)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(90_000);
    });
    expect(recorder.stop).not.toHaveBeenCalled();
    expect(screen.getByText("1:30 / 10:00")).toBeTruthy();

    // At 10 minutes (600s), recording stops automatically
    await act(async () => {
      await vi.advanceTimersByTimeAsync(510_000);
    });
    expect(recorder.stop).toHaveBeenCalledTimes(1);
  });
});

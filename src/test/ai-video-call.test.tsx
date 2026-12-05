import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: vi.fn(async () => ({ data: { session: null } })),
      getUser: vi.fn(async () => ({ data: { user: null } })),
    },
    from: vi.fn(),
    storage: { from: vi.fn() },
  },
}));

/** The hook the call screen drives; stubbed so no WebRTC or socket is needed. */
const started: string[] = [];
vi.mock("@/hooks/use-live-voice", () => ({
  useLiveVoice: () => ({
    status: "idle",
    error: null,
    hasConnected: false,
    finalized: null,
    muted: false,
    playbackBlocked: false,
    audioRef: { current: null },
    start: (token: string) => {
      started.push(token);
    },
    stop: () => {},
    setMuted: () => {},
    resumePlayback: () => {},
  }),
}));

import { AiVideoCall } from "@/components/AiVideoCall";

type FakeTrack = { kind: string; enabled: boolean; stopped: boolean; stop: () => void };

let tracks: FakeTrack[] = [];

function fakeStream(kind: "video" | "audio") {
  const track: FakeTrack = {
    kind,
    enabled: true,
    stopped: false,
    stop() {
      this.stopped = true;
      this.enabled = false;
    },
  };
  tracks.push(track);
  return {
    getTracks: () => [track],
    getVideoTracks: () => (kind === "video" ? [track] : []),
    getAudioTracks: () => (kind === "audio" ? [track] : []),
  };
}

function setCamera(getUserMedia: () => Promise<unknown>) {
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: vi.fn(getUserMedia) },
  });
}

beforeEach(() => {
  tracks = [];
  started.length = 0;
  setCamera(async () => fakeStream("video"));
});

describe("AiVideoCall", () => {
  it("turns the camera on for the caller's own view", async () => {
    render(<AiVideoCall onClose={vi.fn()} />);
    await waitFor(() => expect(tracks.length).toBe(1));
    expect(screen.getByLabelText("Your camera")).toBeInTheDocument();
    expect(tracks[0]).toMatchObject({ kind: "video", enabled: true });
  });

  it("switches the camera off and back on with its control", async () => {
    render(<AiVideoCall onClose={vi.fn()} />);
    await waitFor(() => expect(tracks.length).toBe(1));
    fireEvent.click(screen.getByRole("button", { name: "Turn camera off" }));
    expect(tracks[0]!.enabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Turn camera on" }));
    expect(tracks[0]!.enabled).toBe(true);
  });

  it("releases the camera as soon as the call screen goes away", async () => {
    const { unmount } = render(<AiVideoCall onClose={vi.fn()} />);
    await waitFor(() => expect(tracks.length).toBe(1));
    unmount();
    expect(tracks[0]).toMatchObject({ stopped: true });
  });

  it("says so and keeps calling when the camera is refused", async () => {
    setCamera(async () => {
      throw new Error("Permission denied");
    });
    render(<AiVideoCall onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getByText(/audio only/i)).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Start FaceTime" })).toBeInTheDocument();
  });
});

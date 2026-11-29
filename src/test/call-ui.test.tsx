import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CALL_EFFECTS, formatCallDuration } from "@/lib/calls";

const mocks = vi.hoisted(() => ({
  toggleMute: vi.fn(),
  toggleCamera: vi.fn(),
  flipCamera: vi.fn().mockResolvedValue(undefined),
  toggleSpeaker: vi.fn(),
  setActiveEffect: vi.fn(),
  setMinimized: vi.fn(),
  inviteToCall: vi.fn().mockResolvedValue(undefined),
  endCall: vi.fn(),
  acceptCall: vi.fn().mockResolvedValue(undefined),
  declineCall: vi.fn(),
  state: {
    status: "active" as const,
    peer: "drewmclawhorn3",
    peerId: "peer-1",
    startedAt: Date.now() - 42_000,
  },
  video: true,
  muted: false,
  cameraOff: false,
  speakerOn: true,
  activeEffect: "none",
  minimized: false,
}));

vi.mock("@/lib/calls", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/calls")>();
  return {
    ...actual,
    useCall: () => ({
      call: mocks.state,
      video: mocks.video,
      muted: mocks.muted,
      cameraOff: mocks.cameraOff,
      facingMode: "user" as const,
      speakerOn: mocks.speakerOn,
      activeEffect: mocks.activeEffect,
      minimized: mocks.minimized,
      invitedPeers: [],
      localStream: null,
      remoteStream: null,
      startCall: vi.fn(),
      acceptCall: mocks.acceptCall,
      declineCall: mocks.declineCall,
      endCall: mocks.endCall,
      toggleMute: mocks.toggleMute,
      toggleCamera: mocks.toggleCamera,
      flipCamera: mocks.flipCamera,
      toggleSpeaker: mocks.toggleSpeaker,
      setActiveEffect: mocks.setActiveEffect,
      setMinimized: mocks.setMinimized,
      inviteToCall: mocks.inviteToCall,
    }),
  };
});

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: "me-1" },
    handle: "alex",
  }),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    channel: () => ({
      on: () => ({ subscribe: () => ({}) }),
      subscribe: () => ({}),
    }),
    removeChannel: vi.fn(),
  },
}));

vi.mock("@/lib/dmMedia", () => ({
  fetchDirectMessages: vi.fn().mockResolvedValue([]),
  sendDirectMessage: vi.fn().mockResolvedValue({ ok: true }),
}));

vi.mock("@/lib/search", () => ({
  searchUsers: vi.fn().mockResolvedValue([]),
  suggestedUsers: vi
    .fn()
    .mockResolvedValue([
      { id: "u-2", handle: "jordan", display_name: "Jordan", avatar_url: null, cover_url: null },
    ]),
}));

import { CallOverlay } from "@/components/CallOverlay";

describe("CallOverlay TikTok + Messenger UI", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.muted = false;
    mocks.cameraOff = false;
    mocks.speakerOn = true;
    mocks.minimized = false;
  });

  it("formats call duration as two-digit zero-padded MM:SS", () => {
    expect(formatCallDuration(0)).toBe("00:00");
    expect(formatCallDuration(42_000)).toBe("00:42");
    expect(formatCallDuration(125_000)).toBe("02:05");
  });

  it("renders full-screen #000000 overlay, top-right 120x180 self-view, centered handle/timer, and 8 lined-up Messenger buttons", () => {
    render(<CallOverlay />);

    const overlay = screen.getByTestId("call-overlay");
    expect(overlay.style.backgroundColor).toBe("rgb(0, 0, 0)");

    const preview = screen.getByTestId("call-local-preview");
    expect(preview.className).toContain("h-[180px]");
    expect(preview.className).toContain("w-[120px]");

    expect(screen.getByTestId("call-peer-handle")).toHaveTextContent("@drewmclawhorn3");
    expect(screen.getByTestId("call-timer").textContent).toMatch(/^\d{2}:\d{2}$/);

    const row = screen.getByTestId("call-controls-row");
    const buttons = Array.from(row.querySelectorAll("button"));
    expect(buttons).toHaveLength(8);
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Mute",
      "Turn camera off",
      "Flip camera",
      "Turn speaker off",
      "Effects and filters",
      "Add person to call",
      "Open call chat",
      "End call",
    ]);

    // Every button is an identical 64x64 circle (h-16 w-16), and ONLY End Call is red.
    for (let i = 0; i < 7; i += 1) {
      expect(buttons[i]!.className).toContain("h-16 w-16");
      expect(buttons[i]!.className).not.toContain("bg-red-600");
    }
    expect(buttons[7]!.className).toContain("h-16 w-16");
    expect(buttons[7]!.className).toContain("bg-red-600");
  });

  it("shows red slash icon when muted and opens Effects, Add Person, Chat, and Minimize flows", async () => {
    mocks.muted = true;
    render(<CallOverlay />);

    expect(screen.getByTestId("call-muted-slash")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Effects and filters" }));
    expect(screen.getByTestId("call-effects-strip")).toBeInTheDocument();
    expect(CALL_EFFECTS.length).toBeGreaterThanOrEqual(4);

    fireEvent.click(screen.getByRole("button", { name: "Add person to call" }));
    expect(screen.getByTestId("call-invite-drawer")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Open call chat" }));
    expect(screen.getByTestId("call-chat-drawer")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Minimize call" }));
    expect(mocks.setMinimized).toHaveBeenCalledWith(true);
  });

  it("renders minimized bubble without destroying active call controls", () => {
    mocks.minimized = true;
    render(<CallOverlay />);

    expect(screen.getByTestId("call-minimized-bubble")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Return to call" }));
    expect(mocks.setMinimized).toHaveBeenCalledWith(false);
  });
});

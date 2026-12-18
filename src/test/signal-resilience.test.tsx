// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, render, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SIGNAL_LOSS_GRACE_MS,
  resetSignalStateForTests,
  useNetwork,
  useSignalStatus,
} from "@/lib/network";
import { useIsOnline } from "@/lib/offlineMode";
import { useLiveDirectory } from "@/lib/liveDirectory";
import { LIVE_VOICE_HEARTBEAT_GRACE_MS, useLiveVoice } from "@/hooks/use-live-voice";

const directoryMocks = vi.hoisted(() => {
  const subscribeHandlers: ((status: string) => void)[] = [];
  const trackMock = vi.fn(async () => "ok");
  const untrackMock = vi.fn(async () => "ok");
  const channelMock = {
    on: vi.fn().mockReturnThis(),
    subscribe: vi.fn((cb: (status: string) => void) => {
      subscribeHandlers.push(cb);
      return channelMock;
    }),
    presenceState: vi.fn(() => ({})),
    track: trackMock,
    untrack: untrackMock,
  };
  return {
    subscribeHandlers,
    trackMock,
    untrackMock,
    channelMock,
  };
});

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    channel: vi.fn(() => directoryMocks.channelMock),
    removeChannel: vi.fn(async () => "ok"),
  },
}));

function setNavigatorOnline(value: boolean) {
  Object.defineProperty(window.navigator, "onLine", {
    configurable: true,
    value,
  });
}

describe("signal loss grace period & reconnection resilience", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setNavigatorOnline(true);
    resetSignalStateForTests();
    directoryMocks.trackMock.mockClear();
    directoryMocks.untrackMock.mockClear();
    directoryMocks.subscribeHandlers.length = 0;
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    setNavigatorOnline(true);
    resetSignalStateForTests();
  });

  it("holds online=true during brief signal drops and recovers when online returns within 12s", () => {
    const { result } = renderHook(() => ({
      signal: useSignalStatus(),
      isOnline: useIsOnline(),
      net: useNetwork(),
    }));

    expect(result.current.signal.online).toBe(true);
    expect(result.current.signal.reconnecting).toBe(false);
    expect(result.current.isOnline).toBe(true);

    // Signal drops briefly (e.g., Wi-Fi -> LTE handoff or elevator).
    act(() => {
      setNavigatorOnline(false);
      window.dispatchEvent(new Event("offline"));
    });

    // Must NOT disconnect immediately.
    expect(result.current.signal.online).toBe(true);
    expect(result.current.signal.reconnecting).toBe(true);
    expect(result.current.isOnline).toBe(true);
    expect(result.current.net.online).toBe(true);

    // Wait 8 seconds — still within the 12s grace period.
    act(() => {
      vi.advanceTimersByTime(8_000);
    });
    expect(result.current.signal.online).toBe(true);
    expect(result.current.signal.reconnecting).toBe(true);

    // Signal comes back at 8s.
    act(() => {
      setNavigatorOnline(true);
      window.dispatchEvent(new Event("online"));
    });
    expect(result.current.signal.online).toBe(true);
    expect(result.current.signal.reconnecting).toBe(false);
    expect(result.current.isOnline).toBe(true);
  });

  it("transitions to offline only after sustained signal loss past SIGNAL_LOSS_GRACE_MS", () => {
    const { result } = renderHook(() => ({
      signal: useSignalStatus(),
      isOnline: useIsOnline(),
    }));

    act(() => {
      setNavigatorOnline(false);
      window.dispatchEvent(new Event("offline"));
    });
    expect(result.current.signal.online).toBe(true);

    act(() => {
      vi.advanceTimersByTime(SIGNAL_LOSS_GRACE_MS);
    });

    expect(result.current.signal.online).toBe(false);
    expect(result.current.signal.reconnecting).toBe(false);
    expect(result.current.isOnline).toBe(false);

    // Recovers immediately once signal comes back.
    act(() => {
      setNavigatorOnline(true);
      window.dispatchEvent(new Event("online"));
    });
    expect(result.current.signal.online).toBe(true);
    expect(result.current.isOnline).toBe(true);
  });

  it("re-announces live host presence when Realtime reconnects or online fires", () => {
    renderHook(() =>
      useLiveDirectory({
        enabled: true,
        key: "host-1",
        host: { userId: "host-1", username: "hostuser", title: "Hanging out" },
      }),
    );

    const sub = directoryMocks.subscribeHandlers[0];
    expect(sub).toBeDefined();

    act(() => {
      sub?.("SUBSCRIBED");
    });
    expect(directoryMocks.trackMock).toHaveBeenCalledTimes(1);

    // Simulate signal drop -> Realtime error -> reconnect.
    act(() => {
      sub?.("CHANNEL_ERROR");
      sub?.("SUBSCRIBED");
    });
    expect(directoryMocks.trackMock).toHaveBeenCalledTimes(2);

    // Simulate browser online recovery event while still subscribed.
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    expect(directoryMocks.trackMock).toHaveBeenCalledTimes(3);
  });

  it("keeps AI voice calls alive past 5s heartbeat lag and across transient ICE disconnect", async () => {
    const restartIceMock = vi.fn();
    let fakePeer: MockPeer | null = null;
    let fakeSocket: MockSocket | null = null;

    class MockChannel {
      readyState = "open";
      private listeners = new Map<string, ((ev: { data?: string }) => void)[]>();
      addEventListener(type: string, cb: (ev: { data?: string }) => void) {
        this.listeners.set(type, [...(this.listeners.get(type) ?? []), cb]);
      }
      emit(type: string, ev: { data?: string } = {}) {
        for (const cb of this.listeners.get(type) ?? []) cb(ev);
      }
      close() {
        this.readyState = "closed";
      }
    }

    class MockPeer {
      connectionState: RTCPeerConnectionState = "new";
      iceGatheringState: RTCIceGatheringState = "complete";
      localDescription: RTCSessionDescription | null = {
        type: "offer",
        sdp: "v=0-offer",
      } as RTCSessionDescription;
      private listeners = new Map<string, (() => void)[]>();
      channel = new MockChannel();
      addEventListener(type: string, cb: () => void) {
        this.listeners.set(type, [...(this.listeners.get(type) ?? []), cb]);
      }
      emit(type: string) {
        for (const cb of this.listeners.get(type) ?? []) cb();
      }
      addTrack() {}
      createDataChannel() {
        return this.channel;
      }
      async createOffer() {
        return { type: "offer", sdp: "v=0-offer" } as RTCSessionDescriptionInit;
      }
      async setLocalDescription() {}
      async setRemoteDescription() {}
      restartIce = restartIceMock;
      close() {
        this.connectionState = "closed";
      }
    }

    function CreateMockPeer() {
      const peer = new MockPeer();
      fakePeer = peer;
      return peer;
    }

    class MockSocket {
      static OPEN = 1;
      readyState = 1;
      sent: string[] = [];
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: (() => void) | null = null;
      send(data: string) {
        this.sent.push(data);
      }
      close() {
        this.readyState = 3;
      }
    }

    function CreateMockSocket() {
      const socket = new MockSocket();
      fakeSocket = socket;
      return socket;
    }
    (CreateMockSocket as unknown as { OPEN: number }).OPEN = MockSocket.OPEN;

    const origPeer = globalThis.RTCPeerConnection;
    const origSocket = globalThis.WebSocket;
    const origMediaDevices = navigator.mediaDevices;

    Object.defineProperty(globalThis, "RTCPeerConnection", {
      configurable: true,
      value: CreateMockPeer,
    });
    Object.defineProperty(globalThis, "WebSocket", {
      configurable: true,
      value: CreateMockSocket,
    });
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: vi.fn(async () => ({
          getTracks: () => [{ stop: vi.fn(), addEventListener: vi.fn() }],
          getAudioTracks: () => [{ enabled: true, stop: vi.fn(), addEventListener: vi.fn() }],
        })),
      },
    });

    try {
      const events: string[] = [];
      let hookApi!: ReturnType<typeof useLiveVoice>;
      function Harness() {
        hookApi = useLiveVoice({
          url: "wss://example.test/api/live",
          onEvent: (ev) => {
            events.push(ev.type);
          },
        });
        return <audio ref={hookApi.audioRef} />;
      }
      render(<Harness />);

      await act(async () => {
        hookApi.start("test-token");
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(fakeSocket).not.toBeNull();
      expect(fakePeer).not.toBeNull();

      await act(async () => {
        fakeSocket!.onopen?.();
        fakePeer!.connectionState = "connected";
        fakePeer!.emit("connectionstatechange");
        fakePeer!.channel.emit("open");
        fakeSocket!.onmessage?.({
          data: JSON.stringify({
            type: "gateway.session.created",
            transport: { type: "webrtc", sdp: "v=0-answer" },
          }),
        });
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(hookApi.status).toBe("connected");

      // Advance 8 seconds without a heartbeat ack (previously failed at 5s!)
      // and simulate a brief ICE disconnect + recovery.
      act(() => {
        fakePeer!.connectionState = "disconnected";
        fakePeer!.emit("connectionstatechange");
        vi.advanceTimersByTime(8_000);
      });

      expect(restartIceMock).toHaveBeenCalled();
      expect(hookApi.status).toBe("connected");
      expect(hookApi.reconnecting).toBe(true);
      expect(hookApi.error).toBeNull();

      // Connection and ack recover before LIVE_VOICE_HEARTBEAT_GRACE_MS (15s).
      act(() => {
        fakePeer!.connectionState = "connected";
        fakePeer!.emit("connectionstatechange");
        fakeSocket!.onmessage?.({
          data: JSON.stringify({ type: "gateway.heartbeat.ack" }),
        });
      });

      expect(hookApi.status).toBe("connected");
      expect(hookApi.reconnecting).toBe(false);
      expect(events).toContain("app.reconnecting");
      expect(events).toContain("app.reconnected");

      // If heartbeats stop completely past 15s, only THEN does it time out.
      act(() => {
        vi.advanceTimersByTime(LIVE_VOICE_HEARTBEAT_GRACE_MS + 1_000);
      });
      expect(hookApi.error).toBe("Voice control connection lost");
    } finally {
      Object.defineProperty(globalThis, "RTCPeerConnection", {
        configurable: true,
        value: origPeer,
      });
      Object.defineProperty(globalThis, "WebSocket", {
        configurable: true,
        value: origSocket,
      });
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: origMediaDevices,
      });
    }
  });

  it("wires signal-loss resilience across home feed, video cards, and live rooms", () => {
    const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");
    const indexSrc = read("src/routes/index.tsx");
    const videoCardSrc = read("src/components/VideoCard.tsx");
    const liveDialogSrc = read("src/components/LiveStreamDialog.tsx");

    expect(indexSrc).toContain("useSignalStatus()");
    expect(indexSrc).toContain("Weak signal — reconnecting…");
    expect(indexSrc).toContain("!hasFeedVideos");

    expect(videoCardSrc).toContain("isOfflineNow()");
    expect(videoCardSrc).toContain('window.addEventListener("online", handleOnlineRecover)');

    expect(liveDialogSrc).toContain("SIGNAL_LOSS_GRACE_MS");
    expect(liveDialogSrc).toContain("restartIce");
    expect(liveDialogSrc).toContain("Reconnecting…");
  });
});

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ReactNode } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { rpcMock, toastMock } = vi.hoisted(() => ({
  rpcMock: vi.fn(),
  toastMock: Object.assign(vi.fn(), {
    error: vi.fn(),
    success: vi.fn(),
  }),
}));

vi.mock("sonner", () => ({
  toast: toastMock,
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => {
  const chain = {
    select: () => chain,
    eq: () => chain,
    neq: () => chain,
    or: () => chain,
    order: () => chain,
    range: () => Promise.resolve({ data: [], error: null }),
    maybeSingle: () => Promise.resolve({ data: null, error: null }),
  };
  return {
    supabase: {
      from: () => chain,
      rpc: rpcMock,
      channel: () => ({
        on: () => ({ on: () => ({ subscribe: () => ({}) }) }),
        subscribe: () => ({}),
        send: vi.fn(),
      }),
      removeChannel: vi.fn(),
    },
  };
});

vi.mock("@/hooks/useAuth", () => ({
  openAuthDialog: vi.fn(),
}));

vi.mock("@/components/MusicPlayer", () => ({
  MusicPlayer: () => null,
  useMusicPlayer: () => ({}),
}));

vi.mock("@/components/GiftAnimation", () => ({ GiftAnimation: () => null }));
vi.mock("@/components/LiveGiftPanel", () => ({ LiveGiftPanel: () => null }));
vi.mock("@/components/LiveCoinSheet", () => ({ LiveCoinSheet: () => null }));
vi.mock("@/components/CoinVenmoSheet", () => ({ CoinVenmoSheet: () => null }));
vi.mock("@/components/LiveModPanel", () => ({ LiveModPanel: () => null }));
vi.mock("@/components/GifPicker", () => ({ GifPicker: () => null }));
vi.mock("@/components/LiveJoinRequest", () => ({
  LiveJoinBanner: () => null,
  LiveJoinRequestSheet: () => null,
}));
vi.mock("@/components/LiveMultiGuest", () => ({ LiveMultiGuest: () => null }));

vi.mock("@/lib/liveDirectory", () => ({
  useLiveDirectory: () => ({ hosts: [], channel: { current: null } }),
}));

vi.mock("@/lib/liveMods", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/liveMods")>();
  return {
    ...actual,
    useLiveModeration: () => ({
      mods: [],
      mutes: [],
      commentsOff: false,
      pinned: null,
      loading: false,
      refresh: vi.fn(),
      setPinned: vi.fn(),
      setCommentsOffLocal: vi.fn(),
    }),
  };
});

vi.mock("@/lib/liveJoin", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/liveJoin")>();
  return {
    ...actual,
    useJoinRequests: () => ({ pending: [], guests: [], refresh: vi.fn() }),
    useMyJoinRequest: () => ({ status: "none", request: vi.fn(), refresh: vi.fn() }),
  };
});

vi.mock("@/lib/coins", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/coins")>();
  return {
    ...actual,
    useCoins: () => ({ balance: 0, setBalance: vi.fn(), refresh: vi.fn() }),
  };
});

vi.mock("@/lib/christmas", () => ({
  useChristmasMode: () => false,
}));

vi.mock("@/lib/network", () => ({
  isLiteMode: () => false,
  useNetwork: () => ({ online: true }),
}));

vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: { open: boolean; children: ReactNode }) =>
    open ? <div>{children}</div> : null,
  DialogContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children }: { children: ReactNode }) => <h2>{children}</h2>,
  DialogDescription: ({ children }: { children: ReactNode }) => <p>{children}</p>,
}));

import { LiveStreamDialog } from "@/components/LiveStreamDialog";
import {
  GO_LIVE_MIN_LIKES,
  fetchGoLiveEligibility,
  goLiveGateMessage,
  isGoLiveEligible,
} from "@/lib/liveEligibility";

describe("20k likes Go LIVE requirement", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("enforces exactly 20,000 likes threshold", () => {
    expect(GO_LIVE_MIN_LIKES).toBe(20_000);
    expect(isGoLiveEligible(0)).toBe(false);
    expect(isGoLiveEligible(19_999)).toBe(false);
    expect(isGoLiveEligible(20_000)).toBe(true);
    expect(isGoLiveEligible(42_500)).toBe(true);
    expect(goLiveGateMessage({ likesReceived: 1_234, requiredLikes: 20_000 })).toBe(
      "You need 20,000 likes to go live (1,234 / 20,000 likes).",
    );
  });

  it("reads likes total from get_go_live_eligibility RPC", async () => {
    rpcMock.mockResolvedValueOnce({
      data: { ok: true, allowed: false, likes_received: 19_500, required_likes: 20_000 },
      error: null,
    });
    const under = await fetchGoLiveEligibility("user-1", "drew");
    expect(under.allowed).toBe(false);
    expect(under.likesReceived).toBe(19_500);
    expect(under.remainingLikes).toBe(500);

    rpcMock.mockResolvedValueOnce({
      data: { ok: true, allowed: true, likes_received: 20_000, required_likes: 20_000 },
      error: null,
    });
    const over = await fetchGoLiveEligibility("user-1", "drew");
    expect(over.allowed).toBe(true);
    expect(over.likesReceived).toBe(20_000);
    expect(over.remainingLikes).toBe(0);
  });

  it("blocks Go live in LiveStreamDialog when account has fewer than 20,000 likes", async () => {
    rpcMock.mockResolvedValue({
      data: { ok: true, allowed: false, likes_received: 1_500, required_likes: 20_000 },
      error: null,
    });
    const onOpenChange = vi.fn();

    render(
      <LiveStreamDialog
        open
        onOpenChange={onOpenChange}
        userId="u1"
        username="creator"
        onRecord={vi.fn()}
        onPhoto={vi.fn()}
        onUpload={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("Requires 20K likes (1,500 / 20,000)")).toBeTruthy();
    });

    fireEvent.click(screen.getByTestId("go-live-menu-button"));
    expect(toastMock.error).toHaveBeenCalledWith(
      "You need 20,000 likes to go live (1,500 / 20,000 likes).",
    );
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it("unlocks Go live in LiveStreamDialog once account reaches 20,000 likes", async () => {
    rpcMock.mockResolvedValue({
      data: { ok: true, allowed: true, likes_received: 20_000, required_likes: 20_000 },
      error: null,
    });
    const onOpenChange = vi.fn();

    render(
      <LiveStreamDialog
        open
        onOpenChange={onOpenChange}
        userId="u1"
        username="creator"
        onRecord={vi.fn()}
        onPhoto={vi.fn()}
        onUpload={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("Broadcast from your camera")).toBeTruthy();
    });

    fireEvent.click(screen.getByTestId("go-live-menu-button"));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(toastMock.error).not.toHaveBeenCalled();
  });

  it("ships SQL migration computing user_total_likes and 20,000 gate", () => {
    const sql = readFileSync(
      resolve(process.cwd(), "supabase/migrations/20261306000000_live_20k_likes_gate.sql"),
      "utf8",
    );
    expect(sql).toContain("user_total_likes");
    expect(sql).toContain("get_go_live_eligibility");
    expect(sql).toContain("20000");
  });
});

import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { VerifiedBadge } from "@/components/VerifiedBadge";
import { VideoCard } from "@/components/VideoCard";
import type { Video } from "@/lib/loop";

/**
 * A person's paid plan (Plus / Pro / VIP) must never be advertised on a video.
 * The pill still belongs next to a name on a profile or in a comment, so the
 * rule is scoped to the video surfaces.
 */

const { planBadgeQueryFn } = vi.hoisted(() => ({
  planBadgeQueryFn: vi.fn(async () => "vip" as const),
}));

vi.mock("@/lib/planBadges", () => ({
  planBadgeOptions: (username: string) => ({
    queryKey: ["profile-plan-badge", username.toLowerCase()],
    queryFn: planBadgeQueryFn,
  }),
}));

vi.mock("@/lib/accountVerification", () => ({
  verifiedAccountsOptions: {
    queryKey: ["verified-accounts"],
    queryFn: async () => new Set<string>(),
  },
  botAccountsOptions: {
    queryKey: ["bot-accounts"],
    queryFn: async () => new Set<string>(),
  },
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, className }: { children: ReactNode; className?: string }) => (
    <a className={className}>{children}</a>
  ),
  useNavigate: () => vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: null,
    handle: null,
    onboarding: { needsOnboarding: false },
  }),
}));

vi.mock("@/lib/network", () => ({
  isLiteMode: () => false,
  useLowDataMode: () => false,
  useNetwork: () => ({ online: true }),
}));

vi.mock("@/lib/safety", () => ({
  useBannedHandles: () => new Set<string>(),
}));

vi.mock("@/lib/privateAccount", () => ({
  followAccount: vi.fn(),
  getFollowRelation: vi.fn().mockResolvedValue("none"),
  unfollowAccount: vi.fn(),
}));

vi.mock("@/lib/paidVideos", () => ({
  FREE_PREVIEW_SECONDS: 5,
  formatPriceCents: (cents: number) => `$${(cents / 100).toFixed(2)}`,
  useVideoOwnership: () => ({ owned: true, loading: false, unlock: vi.fn() }),
}));

vi.mock("@/lib/matureVideos", () => ({
  MATURE_LABEL: "18+ Mature",
  isMatureVideo: () => false,
  matureBlockMessage: () => null,
  useMatureGate: () => ({
    allowed: true,
    reason: "ok",
    needsVerification: false,
    verificationStatus: "approved",
    ageYears: 25,
  }),
}));

vi.mock("@/lib/liveBroadcast", () => ({
  useChristmas: () => false,
}));

vi.mock("@/lib/moderation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/moderation")>();
  return { ...actual, hideUser: vi.fn() };
});

vi.mock("@/lib/thumbnailCache", () => ({
  useCompressedThumbnail: () => "",
}));

vi.mock("@/lib/observer", () => ({
  observeIntersection: () => () => {},
}));

vi.mock("@/lib/watchHistory", () => ({
  createWatchDurationTracker: () => ({ start: vi.fn(), pause: vi.fn(), dispose: vi.fn() }),
  recordWatchHistory: vi.fn(),
}));

vi.mock("@/lib/offline", () => ({
  getSaved: vi.fn().mockResolvedValue(null),
  saveVideo: vi.fn(),
}));

vi.mock("@/lib/offlineEvents", () => ({
  requestOfflineSync: vi.fn(),
}));

vi.mock("@/components/PaidVideoGate", () => ({
  PaidVideoGate: () => null,
}));

vi.mock("@/lib/creatorFund", () => ({
  recordVideoViewResult: vi.fn().mockResolvedValue({ counted: false }),
}));

import { FullVideoCard } from "@/components/FullVideoCard";
import type { FullVideo } from "@/lib/fullVideos";

function renderWithClient(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

/** Long enough for a fired plan-badge query to resolve and re-render. */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 25));
  });
}

const video: Video = {
  id: "vid-1",
  username: "drewmclawhorn3",
  caption: "Late night clip",
  video_url: "https://example.com/clip.mp4",
  likes_count: 14,
  comments_count: 3,
  shares_count: 1,
  views_count: 1200,
  created_at: new Date(Date.now() - 2 * 3_600_000).toISOString(),
};

beforeEach(() => {
  planBadgeQueryFn.mockClear();
});

describe("plan badge on video surfaces", () => {
  it("does not show the poster's subscription plan on the feed video card", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    // Even if the poster's subscription was already cached from viewing their profile,
    // feed videos must never show the Plus / Pro / VIP pill.
    client.setQueryData(["profile-plan-badge", "drewmclawhorn3"], "vip");

    const { container } = render(
      <QueryClientProvider client={client}>
        <VideoCard
          video={video}
          liked={false}
          muted
          onToggleMute={vi.fn()}
          onLikeChange={vi.fn()}
          preloadMode="idle"
        />
      </QueryClientProvider>,
    );

    const overlay = container.querySelector(".video-caption");
    expect(overlay).not.toBeNull();
    within(overlay as HTMLElement).getByText("@drewmclawhorn3");

    await settle();

    expect(planBadgeQueryFn).not.toHaveBeenCalled();
    expect(container.querySelector('[title="VIP subscriber"]')).toBeNull();
    expect(within(overlay as HTMLElement).queryByText(/VIP|\bPro\b|\bPlus\b/)).toBeNull();
  });

  it("still shows the plan next to a name outside videos", async () => {
    const { container } = renderWithClient(<VerifiedBadge username="drewmclawhorn3" />);

    await waitFor(() => expect(planBadgeQueryFn).toHaveBeenCalled());
    await settle();

    expect(await screen.findByText("VIP")).toBeInTheDocument();
    expect(container.querySelector('[title="VIP subscriber"]')).not.toBeNull();
  });

  it("does not show the uploader's plan on a Videos-tab card", async () => {
    const row: FullVideo = {
      id: "full-1",
      user_id: "u-1",
      username: "drewmclawhorn3",
      title: "Late night clip",
      description: "",
      video_url: "https://example.com/clip.mp4",
      thumbnail_url: null,
      duration: 42,
      views: 1200,
      category: "lifestyle",
      tags: [],
      created_at: new Date(Date.now() - 2 * 3_600_000).toISOString(),
    };

    const { container } = renderWithClient(<FullVideoCard video={row} />);

    await settle();

    expect(container.textContent).toContain("@drewmclawhorn3");
    expect(planBadgeQueryFn).not.toHaveBeenCalled();
    expect(container.querySelector('[title="VIP subscriber"]')).toBeNull();
    expect(container.textContent).not.toMatch(/VIP|\bPro\b|\bPlus\b/);
  });
});

import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Video } from "@/lib/loop";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    ...props
  }: {
    children: ReactNode;
    className?: string;
    "aria-label"?: string;
  }) => <a {...props}>{children}</a>,
  useNavigate: () => vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: null,
    handle: null,
    onboarding: { needsOnboarding: false },
  }),
}));

vi.mock("@/lib/planBadges", () => ({
  planBadgeOptions: (username: string) => ({
    queryKey: ["profile-plan-badge", username.toLowerCase()],
    queryFn: async () => "plus" as const,
  }),
}));

vi.mock("@/lib/accountVerification", () => ({
  verifiedAccountsOptions: {
    queryKey: ["verified-accounts"],
    queryFn: async () => new Set<string>(["coolerup49"]),
  },
  botAccountsOptions: {
    queryKey: ["bot-accounts"],
    queryFn: async () => new Set<string>(),
  },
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

import { VideoCard } from "@/components/VideoCard";

function renderCard(video: Video) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <VideoCard
        video={video}
        liked={false}
        muted
        onToggleMute={vi.fn()}
        onLikeChange={vi.fn()}
        overlayBottomNav
        preloadMode="idle"
      />
    </QueryClientProvider>,
  );
}

function isBefore(a: Element, b: Element): boolean {
  return Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
}

describe("For You VideoCard bottom-left info layout", () => {
  const baseVideo: Video = {
    id: "vid-100",
    username: "coolerup49",
    caption: "Evening sunset walk",
    video_url: "https://example.com/clip.mp4",
    likes_count: 5,
    comments_count: 1,
    shares_count: 0,
    views_count: 0,
    created_at: new Date(Date.now() - 60_000).toISOString(),
  };

  it("renders lines 1->2->3 in exact top-to-bottom order with no views line, 4px gap, 12px left padding, and right-rail clearance", async () => {
    const { container } = renderCard({
      ...baseVideo,
      sound_id: "sound-custom",
      sound: {
        id: "sound-custom",
        original_video_id: "other-vid",
        audio_url: "https://example.com/song.mp3",
        title: "Midnight Groove",
        creator_username: "dj",
        uses_count: 12,
      },
    });

    const overlay = container.querySelector(".video-caption") as HTMLElement;
    expect(overlay).not.toBeNull();
    expect(overlay.className).toContain("gap-1");
    expect(overlay.className).toContain("pl-3");
    expect(overlay.className).toContain("pr-[90px]");
    expect(overlay.className).toContain("pb-[calc(5rem+env(safe-area-inset-bottom))]");

    const line1Handle = within(overlay).getByText("@coolerup49");
    const line1Badge = await within(overlay).findByLabelText("Verified account");
    expect(within(overlay).queryByText("Plus")).toBeNull();
    const line1Time = within(overlay).getByTestId("video-card-posted-at");
    expect(within(overlay).queryByTestId("video-card-views")).toBeNull();
    const line2Caption = within(overlay).getByTestId("video-card-caption");
    const line3Sound = within(overlay).getByTestId("video-card-sound");

    expect(line1Handle.parentElement).toBe(line1Time.parentElement);
    expect(line1Badge.parentElement).toBe(line1Time.parentElement);
    expect(line1Time.textContent).toBe("• 1m ago");
    expect(line2Caption.textContent).toBe("Evening sunset walk");
    expect(line3Sound.textContent).toBe("♫Midnight Groove");

    expect(isBefore(line1Time, line2Caption)).toBe(true);
    expect(isBefore(line2Caption, line3Sound)).toBe(true);
    expect(overlay.lastElementChild).toBe(line3Sound);
  });

  it("keeps Sound pinned at the very bottom even with a very long caption", () => {
    const longCaption =
      "This is a super long caption about a cool weekend trip with friends that wraps across multiple lines on narrow phones without ever pushing sound into the middle";
    const { container } = renderCard({
      ...baseVideo,
      caption: longCaption,
    });

    const overlay = container.querySelector(".video-caption") as HTMLElement;
    const line1Time = within(overlay).getByTestId("video-card-posted-at");
    expect(within(overlay).queryByTestId("video-card-views")).toBeNull();
    const line2Caption = within(overlay).getByTestId("video-card-caption");
    const line3Sound = within(overlay).getByTestId("video-card-sound");

    expect(line2Caption.textContent).toBe(longCaption);
    expect(line3Sound.textContent).toBe("♫Original sound - @coolerup49");
    expect(isBefore(line1Time, line2Caption)).toBe(true);
    expect(isBefore(line2Caption, line3Sound)).toBe(true);
    expect(overlay.lastElementChild).toBe(line3Sound);
  });

  it("omits Line 2 when both title and caption are empty and still pins Sound at the bottom", () => {
    const { container } = renderCard({
      ...baseVideo,
      title: "",
      caption: "",
    });

    const overlay = container.querySelector(".video-caption") as HTMLElement;
    const line1Time = within(overlay).getByTestId("video-card-posted-at");
    expect(within(overlay).queryByTestId("video-card-views")).toBeNull();
    expect(within(overlay).queryByTestId("video-card-caption")).toBeNull();
    const line3Sound = within(overlay).getByTestId("video-card-sound");

    expect(line3Sound.textContent).toBe("♫Original sound - @coolerup49");
    expect(isBefore(line1Time, line3Sound)).toBe(true);
    expect(overlay.lastElementChild).toBe(line3Sound);
  });

  it('never duplicates "JJ" across Line 3, Line 4, or the right-rail disc label', () => {
    const { container } = renderCard({
      ...baseVideo,
      caption: "JJ",
      sound_id: "own-sound-jj",
      sound: {
        id: "own-sound-jj",
        original_video_id: baseVideo.id,
        audio_url: "https://example.com/clip.mp4",
        title: "JJ",
        creator_username: "coolerup49",
        uses_count: 1,
      },
    });

    const overlay = container.querySelector(".video-caption") as HTMLElement;
    const line3Caption = within(overlay).getByTestId("video-card-caption");
    const line4Sound = within(overlay).getByTestId("video-card-sound");

    expect(line3Caption.textContent).toBe("JJ");
    expect(line4Sound.textContent).toBe("♫Original sound - @coolerup49");

    // When a custom sound from another video is named "JJ" and caption is empty,
    // both Line 4 and the right-rail disc show "JJ" once (never "JJ" twice).
    const { container: customContainer } = renderCard({
      ...baseVideo,
      id: "vid-101",
      caption: "",
      sound_id: "custom-jj",
      sound: {
        id: "custom-jj",
        original_video_id: "other-video",
        audio_url: "https://example.com/jj.mp3",
        title: "JJ",
        creator_username: "dj",
        uses_count: 5,
      },
    });

    const customOverlay = customContainer.querySelector(".video-caption") as HTMLElement;
    expect(within(customOverlay).queryByTestId("video-card-caption")).toBeNull();
    expect(within(customOverlay).getByTestId("video-card-sound").textContent).toBe("♫JJ");
    const rightRailMatches = customContainer.querySelectorAll('[aria-label="Open sound: JJ"]');
    expect(rightRailMatches.length).toBe(2); // 1 in SoundBar link, 1 in right rail disc
    expect(rightRailMatches[1]?.textContent).toBe("JJ");
  });

  it("prefers video title over caption when title is present without duplicating both", () => {
    const { container } = renderCard({
      ...baseVideo,
      title: "My Custom Title",
      caption: "Secondary caption",
    });

    const overlay = container.querySelector(".video-caption") as HTMLElement;
    const line3Caption = within(overlay).getByTestId("video-card-caption");
    expect(line3Caption.textContent).toBe("My Custom Title");
  });
});

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { formatPostedTime, type Video } from "@/lib/loop";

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
  return {
    ...actual,
    hideUser: vi.fn(),
  };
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

vi.mock("@/lib/creatorFund", () => ({
  recordVideoViewResult: vi.fn().mockResolvedValue({ counted: false }),
}));

import { VideoCard } from "@/components/VideoCard";

describe("TikTok-style posted timestamp (formatPostedTime)", () => {
  const now = new Date(2026, 11, 1, 12, 0, 0).getTime(); // Dec 1, 2026 12:00

  it("formats Just now, minutes, hours, days, weeks, and month+day cleanly", () => {
    expect(formatPostedTime(null, now)).toBe("");
    expect(formatPostedTime("", now)).toBe("");
    expect(formatPostedTime("not-a-date", now)).toBe("");

    expect(formatPostedTime(new Date(now - 25_000).toISOString(), now)).toBe("Just now");
    expect(formatPostedTime(new Date(now - 5 * 60_000).toISOString(), now)).toBe("5m ago");
    expect(formatPostedTime(new Date(now - 32 * 60_000).toISOString(), now)).toBe("32m ago");
    expect(formatPostedTime(new Date(now - 2 * 3_600_000).toISOString(), now)).toBe("2h ago");
    expect(formatPostedTime(new Date(now - 11 * 3_600_000).toISOString(), now)).toBe("11h ago");
    expect(formatPostedTime(new Date(now - 1 * 86_400_000).toISOString(), now)).toBe("1d ago");
    expect(formatPostedTime(new Date(now - 3 * 86_400_000).toISOString(), now)).toBe("3d ago");
    expect(formatPostedTime(new Date(now - 7 * 86_400_000).toISOString(), now)).toBe("1w ago");
    expect(formatPostedTime(new Date(now - 14 * 86_400_000).toISOString(), now)).toBe("2w ago");

    expect(formatPostedTime(new Date(2026, 0, 12, 10, 0, 0).toISOString(), now)).toBe("Jan 12");
    expect(formatPostedTime(new Date(2025, 11, 1, 10, 0, 0).toISOString(), now)).toBe("Dec 1");
  });
});

describe("Short-form VideoCard posted timestamp layout", () => {
  it("shows @username and posted time on one line above caption alongside views", () => {
    const twoHoursAgo = new Date(Date.now() - 2 * 3_600_000).toISOString();
    const video: Video = {
      id: "vid-1",
      username: "drewmclawhorn3",
      caption: "Late night clip",
      video_url: "https://example.com/clip.mp4",
      likes_count: 14,
      comments_count: 3,
      shares_count: 1,
      views_count: 1200,
      created_at: twoHoursAgo,
    };

    const { container } = render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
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
    const handle = within(overlay as HTMLElement).getByText("@drewmclawhorn3");
    const posted = within(overlay as HTMLElement).getByTestId("video-card-posted-at");
    const caption = within(overlay as HTMLElement).getByText("Late night clip");

    expect(posted.textContent).toBe("• 2h ago");
    expect(within(overlay as HTMLElement).queryByTestId("video-card-views")).toBeNull();

    // Username + posted time are on the same line container
    expect(handle.parentElement).toBe(posted.parentElement);

    // Header + posted time sit ABOVE the caption in the DOM
    expect(
      Boolean(posted.compareDocumentPosition(caption) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true);
  });

  it("removes CSS nth-child reordering in SoundBar so all cards align identically", () => {
    const soundBar = readFileSync(resolve(process.cwd(), "src/components/SoundBar.tsx"), "utf8");
    expect(soundBar).not.toContain(":nth-child(1)");
    expect(soundBar).not.toContain(":nth-child(3)");
  });
});

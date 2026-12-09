import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Video } from "@/lib/loop";

const { navigateMock, soundVideosByEq } = vi.hoisted(() => ({
  navigateMock: vi.fn(),
  soundVideosByEq: [] as Video[],
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to: _to,
    params,
    ...props
  }: {
    children: ReactNode;
    to?: string;
    params?: { soundId?: string; username?: string };
    className?: string;
    "aria-label"?: string;
  }) => (
    <a
      href={
        params?.soundId
          ? `/sound/${params.soundId}`
          : params?.username
            ? `/u/${params.username}`
            : "/"
      }
      {...props}
    >
      {children}
    </a>
  ),
  useNavigate: () => navigateMock,
}));

vi.mock("@/integrations/supabase/client", () => {
  const queryChain = (rows: Video[]) => {
    const chain = {
      select: () => chain,
      in: () => chain,
      ilike: () => ({ limit: async () => ({ data: [], error: null }) }),
      eq: () => chain,
      order: async () => ({ data: rows, error: null }),
      limit: async () => ({ data: [], error: null }),
      maybeSingle: async () => ({ data: null, error: null }),
    };
    return chain;
  };
  return {
    supabase: {
      auth: {
        getUser: async () => ({ data: { user: null } }),
        getSession: async () => ({ data: { session: null } }),
      },
      from: (table: string) => {
        if (table === "videos") return queryChain(soundVideosByEq);
        return queryChain([]);
      },
      rpc: async () => ({ data: null, error: null }),
    },
  };
});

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
    queryFn: async () => null,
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
  filterVideosForPrivacy: async <T,>(rows: T[]) => rows,
}));

vi.mock("@/lib/videoPrivacy", () => ({
  filterPrivateVideos: async <T,>(rows: T[]) => rows,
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
  hasKnownSavedOffline: vi.fn().mockReturnValue(false),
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
import {
  decodeSoundNameParam,
  encodeSoundNameParam,
  getSoundVideos,
  resolveVideoSoundName,
} from "@/lib/sounds";
import { parseTikTokMusicFromHtml } from "@/lib/tiktok";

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

beforeEach(() => {
  navigateMock.mockReset();
  soundVideosByEq.length = 0;
});

describe("resolveVideoSoundName", () => {
  it("uses YouTube video/song title instead of username, JJ, or Original sound", () => {
    expect(
      resolveVideoSoundName({
        sourceProvider: "youtube",
        sourceTitle: "Song Name - Artist",
        username: "coolerup49",
      }),
    ).toBe("Song Name - Artist");
  });

  it("uses TikTok / Instagram audio name when available, otherwise falls back to original title", () => {
    expect(
      resolveVideoSoundName({
        sourceProvider: "tiktok",
        sourceSoundName: "Levitating - Dua Lipa",
        sourceTitle: "Friday dance #fyp",
        username: "coolerup49",
      }),
    ).toBe("Levitating - Dua Lipa");

    expect(
      resolveVideoSoundName({
        sourceProvider: "tiktok",
        sourceSoundName: null,
        sourceTitle: "Sunset Skateboarding",
        username: "coolerup49",
      }),
    ).toBe("Sunset Skateboarding");
  });

  it("uses 'Original sound - @username' for Coolerup original recordings with no song", () => {
    expect(
      resolveVideoSoundName({
        username: "@coolerup49",
      }),
    ).toBe("Original sound - @coolerup49");
  });

  it("uses chosen sound title when the creator picked a song", () => {
    expect(
      resolveVideoSoundName({
        chosenSoundTitle: "Midnight Groove",
        username: "coolerup49",
      }),
    ).toBe("Midnight Groove");
  });
});

describe("parseTikTokMusicFromHtml", () => {
  it("extracts the music title from TikTok HTML payloads", () => {
    expect(
      parseTikTokMusicFromHtml('{"itemInfo":{"music":{"id":"1","title":"Runaway - Aurora"}}}'),
    ).toBe("Runaway - Aurora");
    expect(parseTikTokMusicFromHtml('{"musicInfo":{"title":"City Pop &amp; Chill"}}')).toBe(
      "City Pop & Chill",
    );
    expect(parseTikTokMusicFromHtml("<html><body>no music here</body></html>")).toBeNull();
  });
});

describe("VideoCard sound display and navigation", () => {
  const baseVideo: Video = {
    id: "vid-ext-1",
    username: "coolerup49",
    caption: "My cool video",
    video_url: "https://www.tiktok.com/@creator/video/7123456789012345678",
    likes_count: 10,
    comments_count: 2,
    shares_count: 1,
    views_count: 99,
    created_at: new Date(Date.now() - 120_000).toISOString(),
  };

  it("shows persisted external sound_name once, keeps views hidden, and opens the Sound Page on tap", () => {
    const { container } = renderCard({
      ...baseVideo,
      is_tiktok: true,
      tiktok_id: "7123456789012345678",
      sound_name: "Song Name - Artist",
    });

    const overlay = container.querySelector(".video-caption") as HTMLElement;
    expect(within(overlay).queryByTestId("video-card-views")).toBeNull();
    const soundEl = within(overlay).getByTestId("video-card-sound");
    expect(soundEl.textContent).toBe("♫Song Name - Artist");

    const openButtons = screen.getAllByRole("button", { name: "Open sound: Song Name - Artist" });
    expect(openButtons.length).toBe(2); // SoundBar + right-rail SoundDisc

    fireEvent.click(openButtons[0]!);
    expect(navigateMock).toHaveBeenCalledWith({
      to: "/sound/$soundId",
      params: { soundId: encodeSoundNameParam("Song Name - Artist") },
    });
  });

  it("never repeats 'JJ' from caption on Coolerup original posts even if legacy sound_name matched caption", () => {
    const { container } = renderCard({
      ...baseVideo,
      id: "vid-jj",
      video_url: "https://example.com/clip.mp4",
      caption: "JJ",
      sound_name: "JJ",
    });

    const overlay = container.querySelector(".video-caption") as HTMLElement;
    expect(within(overlay).getByTestId("video-card-caption").textContent).toBe("JJ");
    expect(within(overlay).getByTestId("video-card-sound").textContent).toBe(
      "♫Original sound - @coolerup49",
    );
  });

  it("round-trips sound_name route params and fetches videos sharing that sound_name", async () => {
    const param = encodeSoundNameParam("Song Name - Artist");
    expect(decodeSoundNameParam(param)).toBe("Song Name - Artist");

    soundVideosByEq.push(
      {
        ...baseVideo,
        id: "vid-a",
        sound_name: "Song Name - Artist",
        created_at: "2026-12-01T10:00:00Z",
      },
      {
        ...baseVideo,
        id: "vid-b",
        sound_name: "Song Name - Artist",
        created_at: "2026-12-02T10:00:00Z",
      },
    );

    const rows = await getSoundVideos(param);
    expect(rows.map((r) => r.id)).toEqual(["vid-b", "vid-a"]);
  });
});

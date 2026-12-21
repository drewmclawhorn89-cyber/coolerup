import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  loadBannedHandles: vi.fn(),
  filterVideosForPrivacy: vi.fn(),
  dbRows: [] as Record<string, unknown>[],
  adFree: true,
  authState: {
    ready: true,
    user: { id: "user-1" } as { id: string } | null,
    handle: "creator",
    onboarding: { username: "creator" },
    signIn: vi.fn(),
  },
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({ options }),
  Link: ({ children, to, ...props }: { children: ReactNode; to: string }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
  useNavigate: () => mocks.navigate,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: { user: { id: "viewer-1" } } } }),
      getUser: async () => ({ data: { user: { id: "viewer-1" } } }),
    },
    storage: {
      from: () => ({
        createSignedUrl: async (path: string) => ({
          data: { signedUrl: `https://cdn.example/${path}` },
          error: null,
        }),
      }),
    },
  },
}));

vi.mock("@/lib/untypedDb", () => ({
  untypedDb: {
    from: () => {
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: () => builder,
        is: () => builder,
        or: () => builder,
        order: () => builder,
        range: () => builder,
        then: (resolve: (val: unknown) => unknown) =>
          Promise.resolve({ data: mocks.dbRows, error: null }).then(resolve),
      };
      return builder;
    },
  },
}));

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => mocks.authState }));
vi.mock("@/lib/safety", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/safety")>()),
  loadBannedHandles: () => mocks.loadBannedHandles(),
}));
vi.mock("@/lib/privateAccount", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/privateAccount")>()),
  filterVideosForPrivacy: (rows: unknown[]) => mocks.filterVideosForPrivacy(rows),
}));
vi.mock("@/lib/subscriptions", () => ({
  hasAdFreeAccess: () => mocks.adFree,
  useOfflineUnlocked: () => false,
  usePlanEntitlementSync: () => {},
}));
vi.mock("@/lib/offlineMode", () => ({ useIsOnline: () => true }));
vi.mock("@/lib/useYouTubeDurations", () => ({
  useYouTubeDurations: () => {},
  withYouTubeDurations: <T,>(list: T[]) => list,
}));
vi.mock("@/components/FullVideoCard", () => ({
  FullVideoCard: ({ video }: { video: { id: string; title: string } }) => (
    <div data-testid={`full-card-${video.id}`}>{video.title}</div>
  ),
}));
vi.mock("@/components/VerifiedBadge", () => ({ VerifiedBadge: () => null }));

import * as fullVideosModule from "@/lib/fullVideos";
import { Route as VideosRoute } from "@/routes/videos";

beforeEach(() => {
  mocks.navigate.mockReset();
  mocks.loadBannedHandles.mockReset().mockResolvedValue(new Set(["banneduser"]));
  mocks.filterVideosForPrivacy.mockReset().mockImplementation(async (rows: unknown[]) => rows);
  mocks.dbRows = [];
  mocks.adFree = true;
});

describe("isShortFormFullVideo & listFullVideosPage", () => {
  it("detects short-form full_videos by <=60s duration, YouTube Shorts URL, or Facebook Reel URL", () => {
    expect(
      fullVideosModule.isShortFormFullVideo({
        duration: 45,
        video_url: "storage:u1/full/clip.mp4",
      }),
    ).toBe(true);

    expect(
      fullVideosModule.isShortFormFullVideo({
        duration: 0,
        video_url: "https://www.youtube.com/shorts/abc123",
      }),
    ).toBe(true);

    expect(
      fullVideosModule.isShortFormFullVideo({
        duration: 0,
        video_url: "https://www.facebook.com/reel/987654321",
      }),
    ).toBe(true);

    expect(
      fullVideosModule.isShortFormFullVideo({
        duration: 185,
        video_url: "storage:u1/full/concert.mp4",
      }),
    ).toBe(false);

    expect(
      fullVideosModule.isShortFormFullVideo({
        duration: 0,
        video_url: "https://www.youtube.com/watch?v=long123",
      }),
    ).toBe(false);
  });

  it("partitions enabled short-form and long-form videos inside full_videos while dropping disabled rows", async () => {
    const now = new Date().toISOString();
    mocks.dbRows = [
      {
        id: "long-1",
        user_id: "u1",
        username: "alex",
        title: "Full Concert",
        description: "",
        video_url: "storage:u1/full/concert.mp4",
        thumbnail_url: null,
        duration: 600,
        views: 12,
        category: "Music",
        tags: [],
        status: "ready",
        hidden: false,
        created_at: now,
      },
      {
        id: "short-upload",
        user_id: "u2",
        username: "maya",
        title: "Quick Skate Trick",
        description: "",
        video_url: "storage:u2/full/trick.mp4",
        thumbnail_url: null,
        duration: 32,
        views: 99,
        category: "All",
        tags: [],
        status: "ready",
        hidden: false,
        created_at: now,
      },
      {
        id: "short-yt",
        user_id: "u3",
        username: "sam",
        title: "YT Short",
        description: "",
        video_url: "https://www.youtube.com/shorts/xyz999",
        thumbnail_url: null,
        is_youtube: true,
        youtube_id: "xyz999",
        duration: 0,
        views: 5,
        category: "All",
        tags: [],
        status: "ready",
        hidden: false,
        created_at: now,
      },
      {
        id: "short-disabled-hidden",
        user_id: "u4",
        username: "mod",
        title: "Hidden Short",
        description: "",
        video_url: "storage:u4/full/hidden.mp4",
        thumbnail_url: null,
        duration: 15,
        views: 0,
        category: "All",
        tags: [],
        status: "ready",
        hidden: true,
        created_at: now,
      },
      {
        id: "short-disabled-failed",
        user_id: "u4",
        username: "mod",
        title: "Failed Short",
        description: "",
        video_url: "storage:u4/full/failed.mp4",
        thumbnail_url: null,
        duration: 15,
        views: 0,
        category: "All",
        tags: [],
        status: "failed",
        hidden: false,
        created_at: now,
      },
      {
        id: "short-banned",
        user_id: "u5",
        username: "banneduser",
        title: "Banned Short",
        description: "",
        video_url: "storage:u5/full/bad.mp4",
        thumbnail_url: null,
        duration: 20,
        views: 0,
        category: "All",
        tags: [],
        status: "ready",
        hidden: false,
        created_at: now,
      },
    ];

    const longPage = await fullVideosModule.listFullVideosPage({
      lengthFilter: "long",
      viewerId: "viewer-1",
    });
    expect(longPage.videos.map((v) => v.id)).toEqual(["long-1"]);

    const shortPage = await fullVideosModule.listFullVideosPage({
      lengthFilter: "short",
      viewerId: "viewer-1",
    });
    expect(shortPage.videos.map((v) => v.id)).toEqual(["short-upload", "short-yt"]);
  });
});

describe("Videos page > Shorts sub-tab", () => {
  it("shows long-form videos in Full videos tab and enabled short-form full_videos in Shorts tab", async () => {
    const now = new Date().toISOString();
    mocks.dbRows = [
      {
        id: "long-1",
        user_id: "u1",
        username: "alex",
        title: "Full Concert",
        description: "",
        video_url: "storage:u1/full/concert.mp4",
        thumbnail_url: null,
        duration: 600,
        views: 12,
        category: "Music",
        tags: [],
        status: "ready",
        hidden: false,
        created_at: now,
      },
      {
        id: "short-1",
        user_id: "u2",
        username: "maya",
        title: "Backflip at Sunset",
        description: "",
        video_url: "storage:u2/full/flip.mp4",
        thumbnail_url: null,
        duration: 25,
        views: 120,
        category: "Funny",
        tags: [],
        status: "ready",
        hidden: false,
        created_at: now,
      },
      {
        id: "short-hidden",
        user_id: "u3",
        username: "hidden_user",
        title: "Disabled Short",
        description: "",
        video_url: "storage:u3/full/off.mp4",
        thumbnail_url: null,
        duration: 18,
        views: 0,
        category: "Funny",
        tags: [],
        status: "ready",
        hidden: true,
        created_at: now,
      },
    ];

    const VideosPage = VideosRoute.options.component as () => ReactNode;
    render(<VideosPage />);

    // Full videos tab renders only long-form videos
    expect(await screen.findByTestId("full-card-long-1")).toBeInTheDocument();
    expect(screen.queryByTestId("full-card-short-1")).toBeNull();
    expect(screen.queryByTestId("full-card-short-hidden")).toBeNull();

    // Switch to Shorts sub-tab inside Full Videos
    const shortsTab = screen.getByRole("tab", { name: /^Shorts$/i });
    fireEvent.click(shortsTab);
    expect(shortsTab).toHaveAttribute("aria-selected", "true");
    expect(screen.getByLabelText("Search short videos")).toBeInTheDocument();

    expect(await screen.findByTestId("full-card-short-1")).toBeInTheDocument();
    expect(screen.queryByTestId("full-card-long-1")).toBeNull();
    expect(screen.queryByTestId("full-card-short-hidden")).toBeNull();

    // Upload opens the full-videos uploader
    fireEvent.click(screen.getByRole("button", { name: "Upload a video" }));
    expect(mocks.navigate).toHaveBeenCalledWith({ to: "/upload-full" });

    // Switch back to Full videos
    fireEvent.click(screen.getByRole("tab", { name: /^Full videos$/i }));
    await waitFor(() => expect(screen.getByTestId("full-card-long-1")).toBeInTheDocument());
  });

  it("never shows ads in the Shorts tab even for free viewers while keeping Full videos ads", async () => {
    mocks.adFree = false;
    const now = new Date().toISOString();
    mocks.dbRows = [
      ...[1, 2, 3, 4].map((n) => ({
        id: `long-${n}`,
        user_id: "u1",
        username: "alex",
        title: `Full Video ${n}`,
        description: "",
        video_url: `storage:u1/full/long-${n}.mp4`,
        thumbnail_url: null,
        duration: 300,
        views: 10,
        category: "Music",
        tags: [],
        status: "ready",
        hidden: false,
        created_at: now,
      })),
      ...[1, 2, 3, 4].map((n) => ({
        id: `short-${n}`,
        user_id: "u2",
        username: "maya",
        title: `Short Video ${n}`,
        description: "",
        video_url: `storage:u2/full/short-${n}.mp4`,
        thumbnail_url: null,
        duration: 20,
        views: 10,
        category: "Funny",
        tags: [],
        status: "ready",
        hidden: false,
        created_at: now,
      })),
    ];

    const VideosPage = VideosRoute.options.component as () => ReactNode;
    render(<VideosPage />);

    expect(await screen.findByTestId("full-card-long-1")).toBeInTheDocument();
    expect(screen.getByText("Advertisement")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /^Shorts$/i }));
    expect(await screen.findByTestId("full-card-short-1")).toBeInTheDocument();
    expect(screen.queryByText("Advertisement")).toBeNull();
  });
});

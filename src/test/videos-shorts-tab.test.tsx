import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  listFullVideos: vi.fn(),
  listUploadedShortVideos: vi.fn(),
  fetchMyLikes: vi.fn(),
  resolveVideoUrl: vi.fn(),
  loadBannedHandles: vi.fn(),
  prewarmVideoUrls: vi.fn(),
  filterVideosForPrivacy: vi.fn(),
  dbRows: [] as Record<string, unknown>[],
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
    from: () => {
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: () => builder,
        is: () => builder,
        or: () => builder,
        order: () => builder,
        range: () => Promise.resolve({ data: mocks.dbRows, error: null }),
      };
      return builder;
    },
    rpc: () => Promise.resolve({ data: [], error: null }),
    storage: {
      from: () => ({
        createSignedUrl: async (path: string) => ({
          data: { signedUrl: `https://cdn.example/${path}` },
          error: null,
        }),
        createSignedUrls: async () => ({ data: [], error: null }),
      }),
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
vi.mock("@/lib/fullVideos", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/fullVideos")>()),
  listFullVideos: (...args: unknown[]) => mocks.listFullVideos(...args),
}));
vi.mock("@/lib/subscriptions", () => ({
  hasAdFreeAccess: () => true,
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
vi.mock("@/components/VideoCard", () => ({
  VideoCard: ({ video }: { video: { id: string; caption: string } }) => (
    <div data-testid={`short-player-${video.id}`}>{video.caption}</div>
  ),
}));
vi.mock("@/components/UploadDialog", () => ({
  UploadDialog: ({ onClose, onDone }: { onClose: () => void; onDone: () => void }) => (
    <div data-testid="short-upload-dialog">
      <button type="button" onClick={onDone}>
        Finish upload
      </button>
      <button type="button" onClick={onClose}>
        Cancel upload
      </button>
    </div>
  ),
}));

import * as loopModule from "@/lib/loop";
import { Route as VideosRoute } from "@/routes/videos";

beforeEach(() => {
  mocks.navigate.mockReset();
  mocks.listFullVideos.mockReset().mockResolvedValue([
    {
      id: "full-1",
      user_id: "u1",
      username: "alex",
      title: "Full Concert",
      description: "",
      video_url: "storage:full.mp4",
      thumbnail_url: null,
      duration: 600,
      views: 12,
      category: "Music",
      tags: [],
      created_at: new Date().toISOString(),
    },
  ]);
  mocks.loadBannedHandles.mockReset().mockResolvedValue(new Set(["banneduser"]));
  mocks.filterVideosForPrivacy.mockReset().mockImplementation(async (rows: unknown[]) => rows);
  mocks.dbRows = [];
});

describe("isUploadedShortVideo & listUploadedShortVideos", () => {
  it("keeps uploaded short videos and excludes synced TikTok, Pexels, hidden, and photo rows", () => {
    expect(
      loopModule.isUploadedShortVideo({
        video_url: "storage:user-1/clip.mp4",
        is_tiktok: false,
        tiktok_id: null,
        source_provider: null,
        hidden: false,
        hidden_at: null,
      }),
    ).toBe(true);

    expect(
      loopModule.isUploadedShortVideo({
        video_url: "https://www.tiktok.com/@x/video/123",
        is_tiktok: true,
        tiktok_id: "123",
        source_provider: null,
        hidden: false,
        hidden_at: null,
      }),
    ).toBe(false);

    expect(
      loopModule.isUploadedShortVideo({
        video_url: "storage:pexels/456.mp4",
        is_tiktok: false,
        tiktok_id: null,
        source_provider: "pexels",
        hidden: false,
        hidden_at: null,
      }),
    ).toBe(false);

    expect(
      loopModule.isUploadedShortVideo({
        video_url: "storage:user-1/photo.jpg",
        is_tiktok: false,
        tiktok_id: null,
        source_provider: null,
        hidden: false,
        hidden_at: null,
      }),
    ).toBe(false);

    expect(
      loopModule.isUploadedShortVideo({
        video_url: "storage:user-1/hidden.mp4",
        is_tiktok: false,
        tiktok_id: null,
        source_provider: null,
        hidden: true,
        hidden_at: null,
      }),
    ).toBe(false);
  });

  it("filters banned authors and private posts when listing uploaded short videos", async () => {
    mocks.dbRows = [
      {
        id: "short-ok",
        user_id: "creator-1",
        username: "creator",
        caption: "Skate clip #fyp",
        video_url: "storage:creator-1/skate.mp4",
        likes_count: 5,
        comments_count: 1,
        shares_count: 0,
        views_count: 42,
        created_at: new Date().toISOString(),
        is_tiktok: false,
        source_provider: null,
        is_private: false,
        hidden: false,
        hidden_at: null,
      },
      {
        id: "short-banned",
        user_id: "creator-2",
        username: "banneduser",
        caption: "Bad clip",
        video_url: "storage:creator-2/bad.mp4",
        likes_count: 0,
        comments_count: 0,
        shares_count: 0,
        created_at: new Date().toISOString(),
        is_tiktok: false,
        hidden: false,
      },
      {
        id: "short-private-other",
        user_id: "other-user",
        username: "secret",
        caption: "Private clip",
        video_url: "storage:other-user/priv.mp4",
        likes_count: 0,
        comments_count: 0,
        shares_count: 0,
        created_at: new Date().toISOString(),
        is_private: true,
        hidden: false,
      },
    ];

    const page = await loopModule.listUploadedShortVideos({ viewerId: "viewer-1", limit: 12 });
    expect(page.videos.map((v) => v.id)).toEqual(["short-ok"]);
    expect(page.nextOffset).toBe(3);
    expect(page.hasMore).toBe(false);
  });
});

describe("Videos page > Shorts tab", () => {
  it("switches to Shorts tab inside Full Videos, renders uploaded shorts, opens player, and supports upload", async () => {
    mocks.dbRows = [
      {
        id: "short-1",
        user_id: "creator-1",
        username: "maya",
        caption: "Backflip at sunset",
        video_url: "storage:creator-1/flip.mp4",
        likes_count: 10,
        comments_count: 2,
        shares_count: 1,
        views_count: 120,
        created_at: new Date().toISOString(),
        is_tiktok: false,
        source_provider: null,
        hidden: false,
        hidden_at: null,
      },
    ];

    const VideosPage = VideosRoute.options.component as () => ReactNode;
    render(<VideosPage />);

    expect(await screen.findByTestId("full-card-full-1")).toBeInTheDocument();

    const shortsTab = screen.getByRole("tab", { name: /^Shorts$/i });
    fireEvent.click(shortsTab);

    expect(shortsTab).toHaveAttribute("aria-selected", "true");
    expect(screen.getByLabelText("Search short videos")).toBeInTheDocument();

    const tile = await screen.findByRole("button", { name: /Backflip at sunset by @maya/i });
    fireEvent.click(tile);

    expect(await screen.findByTestId("short-player-short-1")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close short video viewer" }));
    await waitFor(() => expect(screen.queryByTestId("short-player-short-1")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "Upload a short video" }));
    expect(await screen.findByTestId("short-upload-dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel upload" }));

    fireEvent.click(screen.getByRole("tab", { name: /^Full videos$/i }));
    fireEvent.click(screen.getByRole("button", { name: "Upload a full video" }));
    expect(mocks.navigate).toHaveBeenCalledWith({ to: "/upload-full" });
  });
});

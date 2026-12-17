import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

const mockNavigate = vi.fn();
let mockParamsId = "clip-123";
const mockSafeCopyText = vi.fn();
const mockFetchVideoById = vi.fn();
const mockGetFullVideo = vi.fn();
const mockFetchMyLikes = vi.fn();
const mockFetchRepostAttribution = vi.fn();

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({
    options,
    useParams: () => ({ id: mockParamsId }),
  }),
  Link: ({ to, children, ...props }: { to: string; children: ReactNode }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
  useNavigate: () => mockNavigate,
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: null,
    handle: null,
    avatar: null,
    signIn: vi.fn(),
  }),
}));

vi.mock("@/lib/browserSafe", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/browserSafe")>();
  return {
    ...actual,
    safeCopyText: (...args: unknown[]) => mockSafeCopyText(...args),
  };
});

vi.mock("@/lib/loop", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/loop")>();
  return {
    ...actual,
    fetchVideoById: (...args: unknown[]) => mockFetchVideoById(...args),
    fetchMyLikes: (...args: unknown[]) => mockFetchMyLikes(...args),
  };
});

vi.mock("@/lib/fullVideos", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/fullVideos")>();
  return {
    ...actual,
    getFullVideo: (...args: unknown[]) => mockGetFullVideo(...args),
  };
});

vi.mock("@/lib/reposts", () => ({
  REPOST_EVENT: "loop-repost-changed",
  fetchRepostAttribution: (...args: unknown[]) => mockFetchRepostAttribution(...args),
}));

vi.mock("@/lib/subscriptions", () => ({
  useOfflineUnlocked: () => true,
}));

vi.mock("@/lib/offline", () => ({
  getSaved: vi.fn().mockResolvedValue(null),
  removeOffline: vi.fn().mockResolvedValue(undefined),
  saveOffline: vi.fn().mockResolvedValue(1024),
  formatBytes: (n: number) => `${n} B`,
}));

vi.mock("@/lib/useFullVideoOffline", () => ({
  useFullVideoOffline: () => ({
    savedSize: null,
    progress: null,
    isSaved: false,
    offlineUnlocked: true,
    paywallOpen: false,
    closePaywall: vi.fn(),
    toggle: vi.fn(),
  }),
}));

vi.mock("@/components/OfflinePaywallDialog", () => ({ OfflinePaywallDialog: () => null }));
vi.mock("@/components/EditVideoDialog", () => ({ EditVideoDialog: () => null }));
vi.mock("@/components/ShareToStoryDialog", () => ({ ShareToStoryDialog: () => null }));
vi.mock("@/components/DownloadingOverlay", () => ({ DownloadingOverlay: () => null }));

vi.mock("@/components/VideoCard", () => ({
  VideoCard: ({
    video,
    preloadMode,
  }: {
    video: { id: string; username: string; caption: string };
    preloadMode?: string;
  }) => (
    <div data-testid="deep-linked-video-card" data-preload={preloadMode}>
      <span>{video.id}</span>
      <span>@{video.username}</span>
      <span>{video.caption}</span>
    </div>
  ),
}));

import { FullVideoShareMenu } from "@/components/FullVideoShareMenu";
import { ShareMenu } from "@/components/ShareMenu";
import { Route as ShortVideoRoute } from "@/routes/v.$id";

type RouteLike = {
  options: {
    component: React.ComponentType;
  };
};

const ShortVideoPage = (ShortVideoRoute as unknown as RouteLike).options.component;

describe("Video deep linking and Copy link", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockParamsId = "clip-123";
    mockSafeCopyText.mockResolvedValue(true);
    mockFetchMyLikes.mockResolvedValue(new Set<string>());
    mockFetchRepostAttribution.mockResolvedValue(new Map<string, string>());
    mockGetFullVideo.mockResolvedValue(null);
  });

  it("copies an encoded /v/:id link on the active origin from ShareMenu", async () => {
    const onShared = vi.fn();
    render(
      <ShareMenu
        video={{
          id: "clip 123/abc",
          username: "creator",
          caption: "Short clip",
          video_url: "https://cdn.example.com/clip.mp4",
          likes_count: 5,
          comments_count: 1,
          shares_count: 0,
          created_at: "2026-12-01T00:00:00Z",
        }}
        onClose={() => {}}
        onShared={onShared}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));

    await waitFor(() => {
      expect(mockSafeCopyText).toHaveBeenCalledWith(
        `${window.location.origin}/v/${encodeURIComponent("clip 123/abc")}`,
      );
      expect(onShared).toHaveBeenCalledTimes(1);
    });
  });

  it("copies an encoded /watch/:id link on the active origin from FullVideoShareMenu", async () => {
    const onShared = vi.fn();
    render(
      <FullVideoShareMenu
        video={{
          id: "full-456",
          user_id: "u-creator",
          username: "creator",
          title: "Full clip",
          description: "",
          video_url: "https://cdn.example.com/full.mp4",
          thumbnail_url: null,
          duration: 120,
          views: 10,
          category: "General",
          tags: [],
          created_at: "2026-12-01T00:00:00Z",
        }}
        onClose={() => {}}
        onShared={onShared}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));

    await waitFor(() => {
      expect(mockSafeCopyText).toHaveBeenCalledWith(`${window.location.origin}/watch/full-456`);
      expect(onShared).toHaveBeenCalledTimes(1);
    });
  });

  it("renders the matching short video directly when visiting /v/$id", async () => {
    mockParamsId = "clip-123";
    mockFetchVideoById.mockResolvedValue({
      video: {
        id: "clip-123",
        username: "alex",
        caption: "Look at this!",
        video_url: "https://cdn.example.com/clip.mp4",
        likes_count: 12,
        comments_count: 2,
        shares_count: 1,
        created_at: "2026-12-01T00:00:00Z",
      },
      privateLocked: false,
    });

    render(<ShortVideoPage />);

    const card = await screen.findByTestId("deep-linked-video-card");
    expect(card).toHaveAttribute("data-preload", "active");
    expect(card).toHaveTextContent("clip-123");
    expect(card).toHaveTextContent("@alex");
    expect(card).toHaveTextContent("Look at this!");
    expect(mockFetchVideoById).toHaveBeenCalledWith("clip-123");
  });

  it("redirects /v/$id to /watch/$id when the id belongs to a full-length video", async () => {
    mockParamsId = "full-999";
    mockFetchVideoById.mockResolvedValue({ video: null, privateLocked: false });
    mockGetFullVideo.mockResolvedValue({
      id: "full-999",
      user_id: "u-1",
      username: "alex",
      title: "Feature film",
      description: "",
      video_url: "https://cdn.example.com/full.mp4",
      thumbnail_url: null,
      duration: 600,
      views: 1,
      category: "General",
      tags: [],
      created_at: "2026-12-01T00:00:00Z",
    });

    render(<ShortVideoPage />);

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith({
        to: "/watch/$id",
        params: { id: "full-999" },
        replace: true,
      });
    });
  });

  it("shows a private notice for locked videos and not-found state for missing videos", async () => {
    mockParamsId = "priv-1";
    mockFetchVideoById.mockResolvedValue({ video: null, privateLocked: true });

    const { rerender } = render(<ShortVideoPage />);

    expect(await screen.findByText("This video is private")).toBeInTheDocument();

    mockParamsId = "missing-1";
    mockFetchVideoById.mockResolvedValue({ video: null, privateLocked: false });
    mockGetFullVideo.mockResolvedValue(null);

    rerender(<ShortVideoPage />);

    expect(await screen.findByText("Video not found")).toBeInTheDocument();
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastLoading: vi.fn(),
  toastDismiss: vi.fn(),
  signIn: vi.fn(),
  getUser: vi.fn(),
  profilesMaybeSingle: vi.fn(),
  storiesInsert: vi.fn(),
}));

let mockAuthState: {
  user: { id: string } | null;
  handle: string | null;
  profile: { handle: string } | null;
} = {
  user: { id: "u-viewer" },
  handle: "viewer",
  profile: { handle: "viewer" },
};

vi.mock("sonner", () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
    loading: mocks.toastLoading,
    dismiss: mocks.toastDismiss,
    warning: vi.fn(),
  },
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    avatar: null,
    handle: mockAuthState.handle,
    profile: mockAuthState.profile,
    signIn: mocks.signIn,
    user: mockAuthState.user,
  }),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: mocks.getUser,
    },
    from: vi.fn((table: string) => {
      if (table === "profiles") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: mocks.profilesMaybeSingle,
            }),
          }),
        };
      }
      return {};
    }),
    storage: {
      from: vi.fn(() => ({
        createSignedUrl: vi
          .fn()
          .mockResolvedValue({ data: { signedUrl: "https://signed.test/v.mp4" }, error: null }),
      })),
    },
  },
}));

vi.mock("@/lib/untypedDb", () => ({
  untypedDb: {
    from: vi.fn((table: string) => {
      if (table === "stories") {
        return {
          insert: mocks.storiesInsert,
        };
      }
      return {};
    }),
  },
}));

vi.mock("@/lib/subscriptions", () => ({
  useOfflineUnlocked: () => false,
}));

vi.mock("@/lib/offline", () => ({
  getSaved: vi.fn().mockResolvedValue(null),
  removeOffline: vi.fn().mockResolvedValue(undefined),
  saveOffline: vi.fn().mockResolvedValue(0),
  formatBytes: (n: number) => `${n} B`,
}));

vi.mock("@/lib/useFullVideoOffline", () => ({
  useFullVideoOffline: () => ({
    savedSize: null,
    progress: null,
    isSaved: false,
    offlineUnlocked: false,
    paywallOpen: false,
    closePaywall: vi.fn(),
    toggle: vi.fn(),
  }),
}));

vi.mock("@/components/OfflinePaywallDialog", () => ({
  OfflinePaywallDialog: () => null,
}));

vi.mock("@/components/EditVideoDialog", () => ({
  EditVideoDialog: () => null,
}));

import { ShareMenu } from "@/components/ShareMenu";
import { FullVideoShareMenu } from "@/components/FullVideoShareMenu";
import { STORIES_CHANGED_EVENT, sharePostToStory, validatePostForStory } from "@/lib/stories";
import type { Video } from "@/lib/loop";
import type { FullVideo } from "@/lib/fullVideos";

const baseVideo: Video = {
  id: "v-1",
  user_id: "u-creator",
  username: "creator",
  caption: "Sunset skate",
  video_url: "storage:u-creator/sunset.mp4",
  likes_count: 12,
  comments_count: 1,
  shares_count: 0,
  created_at: "2026-12-01T00:00:00Z",
};

const baseFullVideo: FullVideo = {
  id: "fv-1",
  user_id: "u-creator",
  username: "creator",
  title: "Full skate edit",
  description: "",
  video_url: "storage:u-creator/full-edit.mp4",
  thumbnail_url: null,
  duration: 180,
  views: 25,
  category: "VIDEOS",
  tags: [],
  created_at: "2026-12-01T00:00:00Z",
};

describe("Share post to story", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthState = {
      user: { id: "u-viewer" },
      handle: "viewer",
      profile: { handle: "viewer" },
    };
    mocks.getUser.mockResolvedValue({ data: { user: { id: "u-viewer" } } });
    mocks.profilesMaybeSingle.mockResolvedValue({ data: { handle: "viewer" }, error: null });
    mocks.storiesInsert.mockResolvedValue({ error: null });
  });

  describe("validatePostForStory", () => {
    it("recognizes videos and photo posts", () => {
      expect(validatePostForStory({ video_url: "storage:u1/clip.mp4" })).toEqual({
        ok: true,
        mediaUrl: "storage:u1/clip.mp4",
        mediaType: "video",
      });
      expect(validatePostForStory({ video_url: "storage:u1/photo.webp" })).toEqual({
        ok: true,
        mediaUrl: "storage:u1/photo.webp",
        mediaType: "image",
      });
    });

    it("rejects private, paid, mature, youtube, live, processing, and tiktok embed posts", () => {
      expect(validatePostForStory({ video_url: "storage:u1/a.mp4", is_private: true }).ok).toBe(
        false,
      );
      expect(validatePostForStory({ video_url: "storage:u1/a.mp4", is_paid: true }).ok).toBe(false);
      expect(validatePostForStory({ video_url: "storage:u1/a.mp4", is_mature: true }).ok).toBe(
        false,
      );
      expect(validatePostForStory({ video_url: "https://youtu.be/abc", is_youtube: true }).ok).toBe(
        false,
      );
      expect(validatePostForStory({ video_url: "storage:u1/a.mp4", is_live: true }).ok).toBe(false);
      expect(validatePostForStory({ video_url: "storage:u1/a.mp4", status: "processing" }).ok).toBe(
        false,
      );
      expect(
        validatePostForStory({
          video_url: "https://www.tiktok.com/@creator/video/123456",
          is_tiktok: true,
          tiktok_id: "123456",
        }).ok,
      ).toBe(false);
    });
  });

  describe("sharePostToStory", () => {
    it("inserts a story row and dispatches STORIES_CHANGED_EVENT", async () => {
      const listener = vi.fn();
      window.addEventListener(STORIES_CHANGED_EVENT, listener);

      await sharePostToStory({ video_url: "storage:u-creator/pic.jpg" }, "viewer");

      expect(mocks.storiesInsert).toHaveBeenCalledWith({
        user_id: "u-viewer",
        username: "viewer",
        media_type: "image",
        media_url: "storage:u-creator/pic.jpg",
      });
      expect(listener).toHaveBeenCalledTimes(1);
      window.removeEventListener(STORIES_CHANGED_EVENT, listener);
    });

    it("maps RLS policy failure to an ID verification message", async () => {
      mocks.storiesInsert.mockResolvedValueOnce({
        error: { message: 'new row violates row-level security policy for table "stories"' },
      });

      await expect(
        sharePostToStory({ video_url: "storage:u-creator/clip.mp4" }, "viewer"),
      ).rejects.toThrow("Complete ID verification to post a story");
    });
  });

  describe("ShareMenu integration", () => {
    it("shares a feed post to the viewer's story and closes the sheet", async () => {
      let resolveInsert!: (val: { error: null }) => void;
      mocks.storiesInsert.mockImplementationOnce(
        () =>
          new Promise<{ error: null }>((resolve) => {
            resolveInsert = resolve;
          }),
      );
      const onClose = vi.fn();
      const onShared = vi.fn();

      render(<ShareMenu video={baseVideo} onClose={onClose} onShared={onShared} />);

      const btn = screen.getByRole("button", { name: "Add to story" });
      fireEvent.click(btn);

      expect(await screen.findByText("Adding...")).toBeInTheDocument();
      resolveInsert({ error: null });

      await waitFor(() => {
        expect(mocks.toastSuccess).toHaveBeenCalledWith("Added to your story");
      });
      expect(mocks.storiesInsert).toHaveBeenCalledWith({
        user_id: "u-viewer",
        username: "viewer",
        media_type: "video",
        media_url: "storage:u-creator/sunset.mp4",
      });
      expect(onShared).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("prompts sign in when signed out", () => {
      mockAuthState = { user: null, handle: null, profile: null };
      render(<ShareMenu video={baseVideo} onClose={vi.fn()} onShared={vi.fn()} />);

      fireEvent.click(screen.getByRole("button", { name: "Add to story" }));

      expect(mocks.toastError).toHaveBeenCalledWith("Sign in to share to your story");
      expect(mocks.signIn).toHaveBeenCalledTimes(1);
      expect(mocks.storiesInsert).not.toHaveBeenCalled();
    });

    it("blocks private posts from being shared to a public story", () => {
      render(
        <ShareMenu
          video={{ ...baseVideo, is_private: true }}
          onClose={vi.fn()}
          onShared={vi.fn()}
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: "Add to story" }));

      expect(mocks.toastError).toHaveBeenCalledWith("Private posts can't be shared to your story");
      expect(mocks.storiesInsert).not.toHaveBeenCalled();
    });
  });

  describe("FullVideoShareMenu integration", () => {
    it("shares an uploaded full video to the viewer's story", async () => {
      const onClose = vi.fn();
      const onShared = vi.fn();
      render(<FullVideoShareMenu video={baseFullVideo} onClose={onClose} onShared={onShared} />);

      fireEvent.click(screen.getByRole("button", { name: "Add to story" }));

      await waitFor(() => {
        expect(mocks.toastSuccess).toHaveBeenCalledWith("Added to your story");
      });
      expect(mocks.storiesInsert).toHaveBeenCalledWith({
        user_id: "u-viewer",
        username: "viewer",
        media_type: "video",
        media_url: "storage:u-creator/full-edit.mp4",
      });
      expect(onShared).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("rejects YouTube videos with a clear message", () => {
      render(
        <FullVideoShareMenu
          video={{ ...baseFullVideo, is_youtube: true, youtube_id: "dQw4w9WgXcQ" }}
          onClose={vi.fn()}
          onShared={vi.fn()}
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: "Add to story" }));

      expect(mocks.toastError).toHaveBeenCalledWith("YouTube videos can't be shared to your story");
      expect(mocks.storiesInsert).not.toHaveBeenCalled();
    });
  });
});

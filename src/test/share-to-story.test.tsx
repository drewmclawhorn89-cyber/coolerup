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
  createSignedUrl: vi.fn(),
}));

let mockAuthState: {
  user: { id: string } | null;
  handle: string | null;
  profile: { handle: string } | null;
  avatar: string | null;
} = {
  user: { id: "u-viewer" },
  handle: "viewer",
  profile: { handle: "viewer" },
  avatar: null,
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
    avatar: mockAuthState.avatar,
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
        createSignedUrl: mocks.createSignedUrl,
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
      if (table === "story_likes") {
        return {
          select: () => ({
            eq: vi.fn().mockResolvedValue({ data: [], error: null }),
          }),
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

vi.mock("@/lib/prefs", () => ({ haptic: vi.fn() }));
vi.mock("@/lib/storyReplies", () => ({
  MAX_STORY_REPLY_LENGTH: 200,
  sendStoryReply: vi.fn().mockResolvedValue({ ok: true }),
}));

import { ShareMenu } from "@/components/ShareMenu";
import { FullVideoShareMenu } from "@/components/FullVideoShareMenu";
import { StoryViewer } from "@/components/StoryViewer";
import {
  STORIES_CHANGED_EVENT,
  encodeStoryPostMeta,
  parseStoryPostMeta,
  resolveStoryUrl,
  sharePostToStory,
  storyOriginalPostHref,
  validatePostForStory,
  type Story,
} from "@/lib/stories";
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

describe("TikTok-style share post to story", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthState = {
      user: { id: "u-viewer" },
      handle: "viewer",
      profile: { handle: "viewer" },
      avatar: null,
    };
    mocks.getUser.mockResolvedValue({ data: { user: { id: "u-viewer" } } });
    mocks.profilesMaybeSingle.mockResolvedValue({ data: { handle: "viewer" }, error: null });
    mocks.storiesInsert.mockResolvedValue({ error: null });
    mocks.createSignedUrl.mockResolvedValue({
      data: { signedUrl: "https://signed.test/v.mp4" },
      error: null,
    });
  });

  describe("metadata encoding and validation", () => {
    it("round-trips shared post metadata and strips hash before signing storage URLs", async () => {
      const encoded = encodeStoryPostMeta("storage:u-creator/sunset.mp4", {
        postId: "v-1",
        kind: "short",
        author: "@creator",
        caption: "Sunset skate",
        note: "So good!",
        bg: "gradient",
      });

      const parsed = parseStoryPostMeta(encoded);
      expect(parsed.rawMediaUrl).toBe("storage:u-creator/sunset.mp4");
      expect(parsed.postMeta).toEqual({
        postId: "v-1",
        kind: "short",
        author: "creator",
        caption: "Sunset skate",
        note: "So good!",
        bg: "gradient",
      });
      expect(storyOriginalPostHref(parsed.postMeta!)).toBe("/u/creator?video=v-1");

      const resolved = await resolveStoryUrl(encoded);
      expect(mocks.createSignedUrl).toHaveBeenCalledWith(
        "u-creator/sunset.mp4",
        expect.any(Number),
      );
      expect(resolved).toBe("https://signed.test/v.mp4");
    });

    it("round-trips custom text sticker, filter, backdrop, and muted style metadata", async () => {
      const { encodeStoryStyleMeta, parseStoryStyleMeta } = await import("@/lib/storyPostMeta");
      const encoded = encodeStoryStyleMeta("storage:u-viewer/clip.mp4", {
        text: "Weekend vibes",
        textStyle: "boxed",
        textPos: "bottom",
        textColor: "cyan",
        filter: "vivid",
        bg: "gradient",
        muted: true,
      });

      expect(parseStoryPostMeta(encoded).rawMediaUrl).toBe("storage:u-viewer/clip.mp4");
      expect(parseStoryStyleMeta(encoded)).toEqual({
        text: "Weekend vibes",
        textStyle: "boxed",
        textPos: "bottom",
        textColor: "cyan",
        filter: "vivid",
        bg: "gradient",
        muted: true,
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

    it("inserts a story row and dispatches STORIES_CHANGED_EVENT", async () => {
      const listener = vi.fn();
      window.addEventListener(STORIES_CHANGED_EVENT, listener);

      await sharePostToStory(
        {
          id: "v-img",
          username: "creator",
          caption: "Pic",
          video_url: "storage:u-creator/pic.jpg",
        },
        "viewer",
        { kind: "short", note: "Love this", bg: "blur" },
      );

      expect(mocks.storiesInsert).toHaveBeenCalledTimes(1);
      const inserted = mocks.storiesInsert.mock.calls[0]![0] as {
        user_id: string;
        username: string;
        media_type: string;
        media_url: string;
      };
      expect(inserted.user_id).toBe("u-viewer");
      expect(inserted.username).toBe("viewer");
      expect(inserted.media_type).toBe("image");
      expect(parseStoryPostMeta(inserted.media_url).postMeta).toEqual({
        postId: "v-img",
        kind: "short",
        author: "creator",
        caption: "Pic",
        note: "Love this",
        bg: "blur",
      });
      expect(listener).toHaveBeenCalledTimes(1);
      window.removeEventListener(STORIES_CHANGED_EVENT, listener);
    });
  });

  describe("ShareMenu + TikTok-style Story Composer", () => {
    it("opens story editor, lets user add text & change backdrop, and posts to story", async () => {
      const onClose = vi.fn();
      const onShared = vi.fn();

      render(<ShareMenu video={baseVideo} onClose={onClose} onShared={onShared} />);

      fireEvent.click(screen.getByRole("button", { name: "Add to story" }));

      expect(await screen.findByRole("dialog", { name: "Share to story" })).toBeInTheDocument();
      expect(screen.getByText("@creator")).toBeInTheDocument();
      expect(screen.getByText("Sunset skate")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Add text to story" }));
      fireEvent.change(screen.getByLabelText("Story text"), { target: { value: "Must watch!" } });
      fireEvent.click(screen.getByRole("button", { name: "Done editing text" }));

      fireEvent.click(screen.getByRole("button", { name: "Backdrop: Blurred" }));
      expect(screen.getByRole("button", { name: "Backdrop: Gradient" })).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Add to your story" }));

      await waitFor(() => {
        expect(mocks.toastSuccess).toHaveBeenCalledWith("Added to your story");
      });
      const inserted = mocks.storiesInsert.mock.calls[0]![0] as { media_url: string };
      expect(parseStoryPostMeta(inserted.media_url).postMeta).toEqual({
        postId: "v-1",
        kind: "short",
        author: "creator",
        caption: "Sunset skate",
        note: "Must watch!",
        bg: "gradient",
      });
      expect(onShared).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("prompts sign in when signed out", () => {
      mockAuthState = { user: null, handle: null, profile: null, avatar: null };
      render(<ShareMenu video={baseVideo} onClose={vi.fn()} onShared={vi.fn()} />);

      fireEvent.click(screen.getByRole("button", { name: "Add to story" }));

      expect(mocks.toastError).toHaveBeenCalledWith("Sign in to share to your story");
      expect(mocks.signIn).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("dialog", { name: "Share to story" })).not.toBeInTheDocument();
    });

    it("blocks private posts from opening the story composer", () => {
      render(
        <ShareMenu
          video={{ ...baseVideo, is_private: true }}
          onClose={vi.fn()}
          onShared={vi.fn()}
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: "Add to story" }));

      expect(mocks.toastError).toHaveBeenCalledWith("Private posts can't be shared to your story");
      expect(screen.queryByRole("dialog", { name: "Share to story" })).not.toBeInTheDocument();
    });
  });

  describe("FullVideoShareMenu + Story Composer", () => {
    it("opens composer for uploaded full videos and tags kind as full", async () => {
      const onClose = vi.fn();
      const onShared = vi.fn();
      render(<FullVideoShareMenu video={baseFullVideo} onClose={onClose} onShared={onShared} />);

      fireEvent.click(screen.getByRole("button", { name: "Add to story" }));
      expect(await screen.findByRole("dialog", { name: "Share to story" })).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Add to your story" }));

      await waitFor(() => {
        expect(mocks.toastSuccess).toHaveBeenCalledWith("Added to your story");
      });
      const inserted = mocks.storiesInsert.mock.calls[0]![0] as { media_url: string };
      const parsed = parseStoryPostMeta(inserted.media_url).postMeta!;
      expect(parsed.kind).toBe("full");
      expect(storyOriginalPostHref(parsed)).toBe("/watch/fv-1");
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

  describe("StoryViewer shared-post playback", () => {
    it("shows @creator attribution, reaction note, and clickable Watch post link", async () => {
      const mediaUrl = encodeStoryPostMeta("https://cdn.example.com/photo.jpg", {
        postId: "v-1",
        kind: "short",
        author: "creator",
        caption: "Sunset skate",
        note: "Check this out",
        bg: "blur",
      });
      const story: Story = {
        id: "st-1",
        username: "viewer",
        media_url: mediaUrl,
        media_type: "image",
        created_at: "2026-12-11T00:00:00Z",
        expires_at: "2026-12-12T00:00:00Z",
      };
      const onClose = vi.fn();
      const onOpenPost = vi.fn();

      render(
        <StoryViewer
          stories={[story]}
          isOwn={false}
          onClose={onClose}
          onDeleted={vi.fn()}
          onOpenPost={onOpenPost}
        />,
      );

      expect(await screen.findByText("@creator")).toBeInTheDocument();
      expect(screen.getByText("Sunset skate")).toBeInTheDocument();
      expect(screen.getByText("Check this out")).toBeInTheDocument();

      const link = screen.getByRole("link", { name: /Watch @creator's post/i });
      expect(link).toHaveAttribute("href", "/u/creator?video=v-1");

      fireEvent.click(link);
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onOpenPost).toHaveBeenCalledWith({
        postId: "v-1",
        kind: "short",
        author: "creator",
        caption: "Sunset skate",
        note: "Check this out",
        bg: "blur",
      });
    });
  });
});

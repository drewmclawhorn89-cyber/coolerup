import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  postStory: vi.fn(),
  fetchFollowingStories: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  signIn: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: mocks.toastSuccess,
    error: mocks.toastError,
  }),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: "u-drew" },
    handle: "drew",
    profile: { handle: "drew" },
    avatar: null,
    signIn: mocks.signIn,
  }),
}));

vi.mock("@/lib/commentsOverlay", () => ({
  openBottomSheetOverlay: vi.fn(),
  closeBottomSheetOverlay: vi.fn(),
}));

vi.mock("@/lib/prefs", () => ({ haptic: vi.fn() }));

vi.mock("@/lib/storyReplies", () => ({
  MAX_STORY_REPLY_LENGTH: 200,
  sendStoryReply: vi.fn().mockResolvedValue({ ok: true }),
}));

vi.mock("@/lib/stories", async () => {
  const actual = await vi.importActual<typeof import("@/lib/storyPostMeta")>("@/lib/storyPostMeta");
  return {
    ...actual,
    STORIES_CHANGED_EVENT: "coolerup:stories-changed",
    STORY_SEEN_EVENT: "coolerup:story-seen",
    STORY_QUICK_REACTIONS: ["❤️", "😂", "😮", "😢", "👏", "🔥"] as const,
    postStory: (...args: unknown[]) => mocks.postStory(...args),
    fetchFollowingStories: (...args: unknown[]) => mocks.fetchFollowingStories(...args),
    resolveStoryUrl: (url: string) => Promise.resolve(url),
    fetchLikedStoryIds: () => Promise.resolve(new Set<string>()),
    setStoryLiked: () => Promise.resolve(true),
    deleteStory: () => Promise.resolve(),
    fetchStoryViewers: () => Promise.resolve([]),
    recordStoryView: () => Promise.resolve(),
    markStorySeen: vi.fn(),
    formatStoryViewTime: () => "1m",
  };
});

import { StoryCreatorDialog } from "@/components/StoryCreatorDialog";
import { StoriesTray } from "@/components/StoriesTray";

describe("StoryCreatorDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.postStory.mockResolvedValue(undefined);
    if (!URL.createObjectURL) {
      URL.createObjectURL = vi.fn(() => "blob:story-preview");
    } else {
      vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:story-preview");
    }
    if (!URL.revokeObjectURL) {
      URL.revokeObjectURL = vi.fn();
    } else {
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    }
  });

  it("edits text sticker, filter, and backdrop then publishes with StoryStyleMeta", async () => {
    const file = new File(["img"], "sunset.jpg", { type: "image/jpeg" });
    const onClose = vi.fn();
    const onPosted = vi.fn();

    render(
      <StoryCreatorDialog
        open
        username="drew"
        initialFiles={[file]}
        onClose={onClose}
        onPosted={onPosted}
      />,
    );

    expect(await screen.findByRole("dialog", { name: "Create story" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Add text to story" }));
    fireEvent.change(screen.getByLabelText("Story text sticker"), {
      target: { value: "Beach sunset" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Top" }));
    fireEvent.click(screen.getByRole("button", { name: "Neon" }));
    fireEvent.click(screen.getByRole("button", { name: "Done editing text" }));

    fireEvent.click(screen.getByRole("button", { name: "Story filters" }));
    fireEvent.click(screen.getByRole("button", { name: "Warm" }));

    fireEvent.click(screen.getByRole("button", { name: "Backdrop: Blurred" }));

    fireEvent.click(screen.getByRole("button", { name: "Add to your story" }));

    await waitFor(() =>
      expect(mocks.postStory).toHaveBeenCalledWith(file, "drew", {
        text: "Beach sunset",
        textStyle: "neon",
        textPos: "top",
        textColor: "white",
        filter: "warm",
        bg: "gradient",
        muted: false,
      }),
    );
    expect(onPosted).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("StoriesTray", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders Your story and followed creators' story rings and opens multi-user playlist", async () => {
    mocks.fetchFollowingStories.mockResolvedValue([
      {
        username: "alice",
        displayName: "Alice",
        avatarUrl: null,
        hasUnviewed: true,
        isOwn: false,
        stories: [
          {
            id: "s-alice",
            username: "alice",
            media_url: "https://cdn.test/alice.jpg",
            media_type: "image",
            created_at: "2026-12-12T10:00:00Z",
            expires_at: "2026-12-13T10:00:00Z",
          },
        ],
      },
      {
        username: "bob",
        displayName: "Bob",
        avatarUrl: null,
        hasUnviewed: false,
        isOwn: false,
        stories: [
          {
            id: "s-bob",
            username: "bob",
            media_url: "https://cdn.test/bob.jpg",
            media_type: "image",
            created_at: "2026-12-12T09:00:00Z",
            expires_at: "2026-12-13T09:00:00Z",
          },
        ],
      },
    ]);

    const onOpenCreator = vi.fn();
    render(
      <StoriesTray
        followingHandles={["alice", "bob"]}
        ownHandle="drew"
        ownAvatar={null}
        onOpenCreator={onOpenCreator}
      />,
    );

    const aliceBtn = await screen.findByRole("button", { name: "View @alice's story" });
    expect(screen.getByRole("button", { name: "View @bob's story" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Add to your story" }));
    expect(onOpenCreator).toHaveBeenCalledTimes(1);

    // Clicking Alice opens Alice's story, and Next advances to Bob's story.
    fireEvent.click(aliceBtn);
    expect(await screen.findByAltText("Story")).toHaveAttribute(
      "src",
      "https://cdn.test/alice.jpg",
    );

    fireEvent.click(screen.getByLabelText("Next"));
    expect(await screen.findByAltText("Story")).toHaveAttribute("src", "https://cdn.test/bob.jpg");
  });
});

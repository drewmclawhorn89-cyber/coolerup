import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Story, StoryViewerEntry } from "@/lib/stories";

const stories: Story[] = [
  {
    id: "s1",
    username: "drew",
    media_url: "https://cdn.test/one.jpg",
    media_type: "image",
    created_at: "2026-01-01T00:00:00.000Z",
    expires_at: "2026-01-02T00:00:00.000Z",
    likes_count: 1,
    views_count: 0,
  },
  {
    id: "s2",
    username: "drew",
    media_url: "https://cdn.test/two.jpg",
    media_type: "image",
    created_at: "2026-01-01T00:01:00.000Z",
    expires_at: "2026-01-02T00:00:00.000Z",
    likes_count: 2,
    views_count: 0,
  },
  {
    id: "s3",
    username: "drew",
    media_url: "https://cdn.test/three.jpg",
    media_type: "image",
    created_at: "2026-01-01T00:02:00.000Z",
    expires_at: "2026-01-02T00:00:00.000Z",
    likes_count: 3,
    views_count: 0,
  },
];

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  handle: null as string | null,
  fetchStoryViewers: vi.fn<() => Promise<StoryViewerEntry[]>>(),
  recordStoryView: vi.fn<() => Promise<void>>(),
}));

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }),
}));

const mockSendStoryReply = vi.hoisted(() =>
  vi.fn<() => Promise<{ ok: boolean; error?: string }>>(),
);

vi.mock("@/lib/stories", () => ({
  resolveStoryUrl: (url: string) => Promise.resolve(url),
  fetchLikedStoryIds: () => Promise.resolve(new Set<string>()),
  setStoryLiked: () => Promise.resolve(true),
  deleteStory: () => Promise.resolve(),
  fetchStoryViewers: (...args: unknown[]) => state.fetchStoryViewers(...(args as [])),
  recordStoryView: (...args: unknown[]) => state.recordStoryView(...(args as [])),
  markStorySeen: vi.fn(),
  STORY_QUICK_REACTIONS: ["❤️", "😂", "😮", "😢", "👏", "🔥"] as const,
  formatStoryViewTime: () => "2m",
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: state.user, handle: state.handle, signIn: vi.fn() }),
}));

vi.mock("@/lib/prefs", () => ({ haptic: vi.fn() }));

vi.mock("@/lib/storyReplies", () => ({
  MAX_STORY_REPLY_LENGTH: 200,
  sendStoryReply: (...args: unknown[]) => mockSendStoryReply(...(args as [])),
}));

import { StoryViewer } from "@/components/StoryViewer";

function activeSegment() {
  const segments = screen.getAllByTestId("story-progress");
  return segments.findIndex((node) => node.getAttribute("data-active") === "true");
}

describe("StoryViewer multi-story navigation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.user = null;
    state.handle = null;
    state.fetchStoryViewers.mockResolvedValue([]);
    state.recordStoryView.mockResolvedValue(undefined);
    mockSendStoryReply.mockResolvedValue({ ok: true });
  });

  it("renders one progress segment per story and starts on the first", async () => {
    render(<StoryViewer stories={stories} isOwn onClose={vi.fn()} onDeleted={vi.fn()} />);

    expect(screen.getAllByTestId("story-progress")).toHaveLength(3);
    expect(activeSegment()).toBe(0);
    expect(await screen.findByAltText("Story")).toHaveAttribute("src", stories[0]!.media_url);
  });

  it("tapping the right side advances to the next story", async () => {
    render(<StoryViewer stories={stories} isOwn onClose={vi.fn()} onDeleted={vi.fn()} />);
    await screen.findByAltText("Story");

    fireEvent.click(screen.getByLabelText("Next"));
    expect(await screen.findByAltText("Story")).toHaveAttribute("src", stories[1]!.media_url);
    expect(activeSegment()).toBe(1);

    fireEvent.click(screen.getByLabelText("Next"));
    expect(await screen.findByAltText("Story")).toHaveAttribute("src", stories[2]!.media_url);
    expect(activeSegment()).toBe(2);
  });

  it("tapping the left side goes back to the previous story", async () => {
    render(<StoryViewer stories={stories} isOwn onClose={vi.fn()} onDeleted={vi.fn()} />);
    await screen.findByAltText("Story");

    fireEvent.click(screen.getByLabelText("Next"));
    fireEvent.click(screen.getByLabelText("Next"));
    expect(activeSegment()).toBe(2);

    fireEvent.click(screen.getByLabelText("Previous"));
    expect(await screen.findByAltText("Story")).toHaveAttribute("src", stories[1]!.media_url);
    expect(activeSegment()).toBe(1);
  });

  it("rewinds the first story instead of closing when there is nothing before it", async () => {
    const onClose = vi.fn();
    render(<StoryViewer stories={stories} isOwn onClose={onClose} onDeleted={vi.fn()} />);
    await screen.findByAltText("Story");

    fireEvent.click(screen.getByLabelText("Previous"));
    expect(onClose).not.toHaveBeenCalled();
    expect(activeSegment()).toBe(0);
  });

  it("closes after tapping past the last story", async () => {
    const onClose = vi.fn();
    render(<StoryViewer stories={stories} isOwn onClose={onClose} onDeleted={vi.fn()} />);
    await screen.findByAltText("Story");

    fireEvent.click(screen.getByLabelText("Next"));
    fireEvent.click(screen.getByLabelText("Next"));
    fireEvent.click(screen.getByLabelText("Next"));
    expect(onClose).toHaveBeenCalled();
  });

  it("arrow keys move between stories too", async () => {
    render(<StoryViewer stories={stories} isOwn onClose={vi.fn()} onDeleted={vi.fn()} />);
    await screen.findByAltText("Story");

    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(await screen.findByAltText("Story")).toHaveAttribute("src", stories[1]!.media_url);

    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(await screen.findByAltText("Story")).toHaveAttribute("src", stories[0]!.media_url);
  });
});

describe("StoryViewer TikTok-style viewers tracking and sheet", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.user = { id: "viewer-1" };
    state.handle = "alice";
    state.fetchStoryViewers.mockResolvedValue([]);
    state.recordStoryView.mockResolvedValue(undefined);
  });

  it("records views for signed-in visitors watching another person's story without showing the viewers button", async () => {
    render(<StoryViewer stories={stories} isOwn={false} onClose={vi.fn()} onDeleted={vi.fn()} />);
    await waitFor(() => expect(state.recordStoryView).toHaveBeenCalledWith("s1"));
    expect(screen.queryByLabelText("View story viewers")).toBeNull();
    expect(state.fetchStoryViewers).not.toHaveBeenCalled();

    fireEvent.click(screen.getByLabelText("Next"));
    await waitFor(() => expect(state.recordStoryView).toHaveBeenCalledWith("s2"));
  });

  it("shows TikTok-style views count and viewers list with liked heart badges for the story author", async () => {
    state.user = { id: "owner-1" };
    state.handle = "drew";
    state.fetchStoryViewers.mockResolvedValue([
      {
        viewer_id: "v1",
        handle: "alice",
        display_name: "Alice Keys",
        avatar_url: null,
        viewed_at: "2026-01-01T00:01:00.000Z",
        liked: true,
        verified: true,
      },
      {
        viewer_id: "v2",
        handle: "bob",
        display_name: null,
        avatar_url: "https://cdn.test/bob.jpg",
        viewed_at: "2026-01-01T00:00:30.000Z",
        liked: false,
        verified: false,
      },
    ]);

    const onClose = vi.fn();
    const onOpenProfile = vi.fn();
    render(
      <StoryViewer
        stories={stories}
        isOwn
        onClose={onClose}
        onDeleted={vi.fn()}
        onOpenProfile={onOpenProfile}
      />,
    );

    const trigger = await screen.findByRole("button", { name: "View story viewers" });
    await waitFor(() => expect(trigger.textContent).toContain("2 views"));
    expect(state.recordStoryView).not.toHaveBeenCalled();

    fireEvent.click(trigger);

    const dialog = await screen.findByRole("dialog", { name: "Story viewers" });
    expect(dialog).toBeInTheDocument();
    expect(screen.getByText("Alice Keys")).toBeInTheDocument();
    expect(screen.getByText("@alice · 2m")).toBeInTheDocument();
    expect(screen.getByLabelText("Liked story")).toBeInTheDocument();
    expect(screen.getByLabelText("Verified account")).toBeInTheDocument();
    expect(screen.getByText("@bob")).toBeInTheDocument();

    // Pressing Escape closes only the viewers sheet, not the StoryViewer.
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Story viewers" })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    // Reopen and tap a viewer row to jump to their profile.
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByText("Alice Keys"));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOpenProfile).toHaveBeenCalledWith("alice");
  });

  it("shows an empty state when nobody has viewed the story yet", async () => {
    state.user = { id: "owner-1" };
    state.handle = "drew";
    state.fetchStoryViewers.mockResolvedValue([]);

    render(<StoryViewer stories={stories} isOwn onClose={vi.fn()} onDeleted={vi.fn()} />);

    const trigger = await screen.findByRole("button", { name: "View story viewers" });
    expect(trigger.textContent).toContain("0 views");

    fireEvent.click(trigger);
    expect(await screen.findByText("No views yet")).toBeInTheDocument();
  });

  it("enforces owner-only story viewer access and non-self views in SQL migration", () => {
    const sql = readFileSync(
      resolve(process.cwd(), "supabase/migrations/20261343000000_story_views.sql"),
      "utf8",
    );
    expect(sql).toContain("enable row level security");
    expect(sql).toContain("s.user_id = (select auth.uid())");
    expect(sql).toContain("s.user_id <> (select auth.uid())");
    expect(sql).toContain("create or replace function public.get_story_viewers(_story_id uuid)");
    expect(sql).toContain("create or replace function public.record_story_view(_story_id uuid)");
  });

  it("does not loop fetchStoryViewers when parent updates stories via inline onViewChange", async () => {
    const { useState } = await import("react");
    state.user = { id: "owner-1" };
    state.handle = "drew";
    state.fetchStoryViewers.mockResolvedValue([
      {
        viewer_id: "v1",
        handle: "alice",
        display_name: "Alice Keys",
        avatar_url: null,
        viewed_at: "2026-01-01T00:01:00.000Z",
        liked: false,
        verified: false,
      },
    ]);

    function Harness() {
      const [items, setItems] = useState(stories);
      return (
        <StoryViewer
          stories={items}
          isOwn
          onClose={vi.fn()}
          onDeleted={vi.fn()}
          onViewChange={(id, count) =>
            setItems((prev) => prev.map((s) => (s.id === id ? { ...s, views_count: count } : s)))
          }
        />
      );
    }

    render(<Harness />);
    const trigger = await screen.findByRole("button", { name: "View story viewers" });
    await waitFor(() => expect(trigger.textContent).toContain("1 view"));

    // Only one preload fetch should occur for s1 despite parent re-rendering with updated stories.
    expect(state.fetchStoryViewers).toHaveBeenCalledTimes(1);

    fireEvent.click(trigger);
    expect(await screen.findByRole("dialog", { name: "Story viewers" })).toBeInTheDocument();
    expect(state.fetchStoryViewers).toHaveBeenCalledTimes(2);
  });
});

describe("StoryViewer TikTok playback, stickers, reactions & tray navigation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.user = { id: "viewer-1" };
    state.handle = "alice";
    state.fetchStoryViewers.mockResolvedValue([]);
    state.recordStoryView.mockResolvedValue(undefined);
    mockSendStoryReply.mockResolvedValue({ ok: true });
  });

  it("renders author header, pause toggle, and custom text sticker + CSS filter", async () => {
    const { encodeStoryStyleMeta } = await import("@/lib/storyPostMeta");
    const styledUrl = encodeStoryStyleMeta("https://cdn.test/styled.jpg", {
      text: "Golden hour!",
      textStyle: "neon",
      textPos: "top",
      textColor: "pink",
      filter: "warm",
      bg: "gradient",
    });

    const styledStories: Story[] = [
      {
        ...stories[0]!,
        id: "styled-1",
        media_url: styledUrl,
      },
    ];

    render(
      <StoryViewer
        stories={styledStories}
        isOwn={false}
        authorAvatar="https://cdn.test/avatar.jpg"
        onClose={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );

    expect(screen.getByText("@drew")).toBeInTheDocument();
    expect(await screen.findByTestId("story-text-sticker")).toHaveTextContent("Golden hour!");

    const img = screen.getByAltText("Story");
    expect(img).toHaveStyle({ filter: "sepia(0.22) saturate(1.28) brightness(1.04)" });

    const pauseBtn = screen.getByRole("button", { name: "Pause story" });
    fireEvent.click(pauseBtn);
    expect(screen.getByRole("button", { name: "Play story" })).toBeInTheDocument();
  });

  it("sends quick emoji reactions for non-owners and advances across tray users", async () => {
    const onNextUser = vi.fn();
    render(
      <StoryViewer
        stories={[stories[0]!]}
        isOwn={false}
        hasNextUser
        onNextUser={onNextUser}
        onClose={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );

    const reactFire = await screen.findByRole("button", { name: "React 🔥" });
    fireEvent.click(reactFire);

    await waitFor(() =>
      expect(mockSendStoryReply).toHaveBeenCalledWith(
        stories[0],
        { id: "viewer-1", handle: "alice" },
        "Reacted 🔥 to your story",
      ),
    );

    fireEvent.click(screen.getByLabelText("Next"));
    expect(onNextUser).toHaveBeenCalledTimes(1);
  });

  it("shows TikTok display name header, add-to-story badge, and options sheet on owner stories", async () => {
    const onAddStory = vi.fn();
    render(
      <StoryViewer
        stories={[stories[0]!]}
        isOwn
        authorName="Drew McLawhorn"
        onAddStory={onAddStory}
        onClose={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );

    expect(screen.getByText("Drew McLawhorn")).toBeInTheDocument();
    expect(screen.getByText("Viewers")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Add to story" }));
    expect(onAddStory).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Story options" }));
    const optionsDialog = await screen.findByRole("dialog", { name: "Story options" });
    expect(optionsDialog).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete story" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Share story" })).toBeInTheDocument();
  });
});

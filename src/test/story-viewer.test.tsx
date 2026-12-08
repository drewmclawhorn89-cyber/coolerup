import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Story } from "@/lib/stories";

const stories: Story[] = [
  {
    id: "s1",
    username: "drew",
    media_url: "https://cdn.test/one.jpg",
    media_type: "image",
    created_at: "2026-01-01T00:00:00.000Z",
    expires_at: "2026-01-02T00:00:00.000Z",
    likes_count: 1,
  },
  {
    id: "s2",
    username: "drew",
    media_url: "https://cdn.test/two.jpg",
    media_type: "image",
    created_at: "2026-01-01T00:01:00.000Z",
    expires_at: "2026-01-02T00:00:00.000Z",
    likes_count: 2,
  },
  {
    id: "s3",
    username: "drew",
    media_url: "https://cdn.test/three.jpg",
    media_type: "image",
    created_at: "2026-01-01T00:02:00.000Z",
    expires_at: "2026-01-02T00:00:00.000Z",
    likes_count: 3,
  },
];

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }),
}));

vi.mock("@/lib/stories", () => ({
  resolveStoryUrl: (url: string) => Promise.resolve(url),
  fetchLikedStoryIds: () => Promise.resolve(new Set<string>()),
  setStoryLiked: () => Promise.resolve(true),
  deleteStory: () => Promise.resolve(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: null, handle: null, signIn: vi.fn() }),
}));

vi.mock("@/lib/prefs", () => ({ haptic: vi.fn() }));

vi.mock("@/lib/storyReplies", () => ({
  MAX_STORY_REPLY_LENGTH: 200,
  sendStoryReply: () => Promise.resolve({ ok: true }),
}));

import { StoryViewer } from "@/components/StoryViewer";

function activeSegment() {
  const segments = screen.getAllByTestId("story-progress");
  return segments.findIndex((node) => node.getAttribute("data-active") === "true");
}

describe("StoryViewer multi-story navigation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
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

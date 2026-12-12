import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Story } from "@/lib/stories";
import type { StoryHighlight } from "@/lib/storyHighlights";

const state = vi.hoisted(() => ({
  user: { id: "owner-1" } as { id: string } | null,
  handle: "drew" as string | null,
  profileHighlights: [] as StoryHighlight[],
  ownHighlights: [] as StoryHighlight[],
  storyHighlightIds: [] as string[],
  pickerStories: [] as Story[],
  recordStoryView: vi.fn<() => Promise<void>>(),
  fetchStoryViewers: vi.fn<() => Promise<never[]>>(),
  createHighlight: vi.fn(),
  toggleStoryInHighlight: vi.fn(),
  renameHighlight: vi.fn(),
  removeHighlightItem: vi.fn(),
  deleteHighlight: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: state.user, handle: state.handle, signIn: vi.fn() }),
}));

vi.mock("@/lib/prefs", () => ({ haptic: vi.fn() }));

vi.mock("@/lib/commentsOverlay", () => ({
  openBottomSheetOverlay: vi.fn(),
  closeBottomSheetOverlay: vi.fn(),
}));

vi.mock("@/lib/storyReplies", () => ({
  MAX_STORY_REPLY_LENGTH: 200,
  sendStoryReply: vi.fn().mockResolvedValue({ ok: true }),
}));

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

vi.mock("@/lib/storyHighlights", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/storyHighlights")>();
  return {
    ...actual,
    fetchProfileHighlights: vi.fn(() => Promise.resolve(state.profileHighlights)),
    fetchOwnHighlights: vi.fn(() => Promise.resolve(state.ownHighlights)),
    fetchStoryHighlightIds: vi.fn(() => Promise.resolve(state.storyHighlightIds)),
    fetchHighlightPickerStories: vi.fn(() => Promise.resolve(state.pickerStories)),
    resolveHighlightCoverUrl: vi.fn((hl: StoryHighlight) =>
      Promise.resolve(hl.cover_url || hl.items[0]?.media_url || ""),
    ),
    createHighlight: (...args: unknown[]) => state.createHighlight(...args),
    toggleStoryInHighlight: (...args: unknown[]) => state.toggleStoryInHighlight(...args),
    renameHighlight: (...args: unknown[]) => state.renameHighlight(...args),
    removeHighlightItem: (...args: unknown[]) => state.removeHighlightItem(...args),
    deleteHighlight: (...args: unknown[]) => state.deleteHighlight(...args),
  };
});

import { StoryViewer } from "@/components/StoryViewer";
import { HighlightsRow } from "@/components/HighlightsRow";
import { highlightToStories, sanitizeHighlightTitle } from "@/lib/storyHighlights";

const sampleStory: Story = {
  id: "s1",
  username: "drew",
  media_url: "https://cdn.test/one.jpg",
  media_type: "image",
  created_at: "2026-01-01T00:00:00.000Z",
  expires_at: "2026-01-02T00:00:00.000Z",
  likes_count: 2,
  views_count: 5,
};

const sampleHighlights: StoryHighlight[] = [
  {
    id: "hl-1",
    user_id: "owner-1",
    username: "drew",
    title: "Summer",
    cover_url: "https://cdn.test/hl-cover.jpg",
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    items: [
      {
        id: "item-1",
        highlight_id: "hl-1",
        user_id: "owner-1",
        story_id: "s1",
        media_url: "https://cdn.test/hl-1.jpg",
        media_type: "image",
        story_created_at: "2026-01-01T00:00:00.000Z",
        position: 0,
        created_at: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "item-2",
        highlight_id: "hl-1",
        user_id: "owner-1",
        story_id: "s2",
        media_url: "https://cdn.test/hl-2.jpg",
        media_type: "image",
        story_created_at: "2026-01-01T01:00:00.000Z",
        position: 1,
        created_at: "2026-01-01T01:00:00.000Z",
      },
    ],
  },
];

describe("Story Highlights", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.user = { id: "owner-1" };
    state.handle = "drew";
    state.profileHighlights = sampleHighlights;
    state.ownHighlights = sampleHighlights;
    state.storyHighlightIds = ["hl-1"];
    state.pickerStories = [sampleStory];
    state.recordStoryView.mockResolvedValue(undefined);
    state.fetchStoryViewers.mockResolvedValue([]);
    state.toggleStoryInHighlight.mockResolvedValue(false);
    state.createHighlight.mockImplementation(async ({ title }: { title: string }) => ({
      ...sampleHighlights[0]!,
      id: "hl-new",
      title,
    }));
    state.renameHighlight.mockImplementation(async (_id: string, title: string) => title.trim());
    state.removeHighlightItem.mockResolvedValue(undefined);
    state.deleteHighlight.mockResolvedValue(undefined);
  });

  it("sanitizes highlight titles and maps highlight items into StoryViewer slides", () => {
    expect(sanitizeHighlightTitle("  Skate   Trips \n  ")).toBe("Skate Trips");
    expect(sanitizeHighlightTitle("A".repeat(60))).toHaveLength(40);

    const slides = highlightToStories(sampleHighlights[0]!);
    expect(slides).toHaveLength(2);
    expect(slides[0]?.id).toBe("item-1");
    expect(slides[0]?.media_url).toBe("https://cdn.test/hl-1.jpg");
    expect(slides[0]?.username).toBe("drew");
  });

  it("opens Add to Highlights from the owner story viewer bar and lets the owner toggle or create", async () => {
    render(<StoryViewer stories={[sampleStory]} isOwn onClose={vi.fn()} onDeleted={vi.fn()} />);

    const addBtn = await screen.findByRole("button", { name: "Add to highlights" });
    fireEvent.click(addBtn);

    const dialog = await screen.findByRole("dialog", { name: "Add to highlights" });
    expect(dialog).toBeInTheDocument();

    const existingBtn = await screen.findByRole("button", { name: /Summer/i });
    fireEvent.click(existingBtn);
    await waitFor(() =>
      expect(state.toggleStoryInHighlight).toHaveBeenCalledWith("hl-1", sampleStory),
    );

    fireEvent.click(screen.getByRole("button", { name: "New highlight" }));
    fireEvent.change(screen.getByLabelText("New highlight title"), {
      target: { value: "Beach Day" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() =>
      expect(state.createHighlight).toHaveBeenCalledWith({
        username: "drew",
        title: "Beach Day",
        stories: [sampleStory],
      }),
    );
  });

  it("renders profile highlight bubbles, enforces private gating, and lets owner create a highlight", async () => {
    const { rerender } = render(<HighlightsRow username="drew" isOwn isLockedPrivate={false} />);

    expect(
      await screen.findByRole("button", { name: "Open highlight Summer" }),
    ).toBeInTheDocument();
    const newBtn = screen.getByRole("button", { name: "New highlight" });
    fireEvent.click(newBtn);

    const createDialog = await screen.findByRole("dialog", { name: "Create highlight" });
    expect(createDialog).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Highlight title"), {
      target: { value: "Roadtrip" },
    });
    const pickStory = await screen.findByRole("button", { name: "Select story s1" });
    fireEvent.click(pickStory);
    fireEvent.click(screen.getByRole("button", { name: "Create highlight" }));

    await waitFor(() =>
      expect(state.createHighlight).toHaveBeenCalledWith({
        username: "drew",
        title: "Roadtrip",
        stories: [sampleStory],
        files: [],
      }),
    );

    rerender(<HighlightsRow username="drew" isOwn={false} isLockedPrivate />);
    expect(screen.queryByRole("region", { name: "Story highlights" })).toBeNull();
  });

  it("plays a highlight in StoryViewer and supports rename, remove slide, and delete highlight", async () => {
    render(<HighlightsRow username="drew" isOwn />);

    const bubble = await screen.findByRole("button", { name: "Open highlight Summer" });
    fireEvent.click(bubble);

    expect(await screen.findByText("Summer · 1 / 2")).toBeInTheDocument();
    expect(state.recordStoryView).not.toHaveBeenCalled();
    expect(state.fetchStoryViewers).not.toHaveBeenCalled();

    // Open options sheet to rename highlight
    fireEvent.click(screen.getByRole("button", { name: "Story options" }));
    fireEvent.click(await screen.findByRole("button", { name: "Rename highlight" }));

    const renameDialog = await screen.findByRole("dialog", { name: "Rename highlight" });
    expect(renameDialog).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Highlight name"), {
      target: { value: "Winter" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save title" }));

    await waitFor(() => expect(state.renameHighlight).toHaveBeenCalledWith("hl-1", "Winter"));
    expect(await screen.findByText("Winter · 1 / 2")).toBeInTheDocument();

    // Remove first item from highlight
    fireEvent.click(screen.getByRole("button", { name: "Story options" }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove from highlight" }));
    await waitFor(() => expect(state.removeHighlightItem).toHaveBeenCalledWith("hl-1", "item-1"));
    await screen.findByText("Winter · 1 / 1");

    // Delete entire highlight
    fireEvent.click(screen.getByRole("button", { name: "Story options" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete highlight" }));
    await waitFor(() => expect(state.deleteHighlight).toHaveBeenCalledWith("hl-1"));
  });

  it("enforces RLS, privacy checks, and safety triggers in SQL migration", () => {
    const sql = readFileSync(
      resolve(process.cwd(), "supabase/migrations/20261344000000_story_highlights.sql"),
      "utf8",
    );
    expect(sql).toContain("alter table public.story_highlights enable row level security");
    expect(sql).toContain("alter table public.story_highlight_items enable row level security");
    expect(sql).toContain("public.can_view_story_highlight(user_id)");
    expect(sql).toContain("(select auth.uid()) = user_id");
    expect(sql).toContain("story_highlights_safety_trigger");
    expect(sql).toContain("story_highlight_items_sync_trigger");
  });
});

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ShareMenu } from "@/components/ShareMenu";
import { FullVideoShareMenu } from "@/components/FullVideoShareMenu";
import { QualitySelector } from "@/components/QualitySelector";
import { useBottomSheetOpen } from "@/lib/commentsOverlay";
import type { FullVideo } from "@/lib/fullVideos";
import type { Video } from "@/lib/loop";

let mockHandle: string | null = "viewer";
let mockUser: { id: string } | null = { id: "u-viewer" };
let mockOfflineUnlocked = true;

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    avatar: null,
    handle: mockHandle,
    signIn: vi.fn(),
    user: mockUser,
  }),
}));

vi.mock("@/lib/subscriptions", () => ({
  useOfflineUnlocked: () => mockOfflineUnlocked,
}));

vi.mock("@/lib/offline", () => ({
  getSaved: vi.fn().mockResolvedValue(null),
  removeOffline: vi.fn().mockResolvedValue(undefined),
  saveOffline: vi.fn().mockResolvedValue(1024),
  formatBytes: (n: number) => `${n} B`,
}));

vi.mock("@/components/OfflinePaywallDialog", () => ({
  OfflinePaywallDialog: () => null,
}));

vi.mock("@/components/EditVideoDialog", () => ({
  EditVideoDialog: () => null,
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

const sampleVideo: Video = {
  id: "v-123",
  username: "creator",
  caption: "Test video",
  video_url: "https://cdn.example.com/v.mp4",
  likes_count: 10,
  comments_count: 0,
  shares_count: 0,
  created_at: "2026-11-26T00:00:00Z",
};

describe("ShareMenu", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockHandle = "viewer";
    mockUser = { id: "u-viewer" };
    mockOfflineUnlocked = true;
  });

  it("portals solid theme sheet above bottom nav, hides bottom nav, and closes on X", () => {
    function NavWatcher() {
      const hidden = useBottomSheetOpen();
      return <div data-testid="bottom-nav-hidden">{String(hidden)}</div>;
    }

    const onClose = vi.fn();
    const { rerender } = render(
      <>
        <NavWatcher />
        <div style={{ contain: "layout paint style" }}>
          <ShareMenu
            video={sampleVideo}
            qualityLabel="Auto"
            onOpenQuality={() => {}}
            onReport={() => {}}
            onClose={onClose}
            onShared={() => {}}
          />
        </div>
      </>,
    );

    expect(screen.getByTestId("bottom-nav-hidden")).toHaveTextContent("true");

    const dialog = screen.getByRole("dialog", { name: "Share" });
    expect(dialog.parentElement).toBe(document.body);

    const aside = dialog.querySelector("aside");
    expect(aside).not.toBeNull();
    expect(aside?.className).toContain("fixed");
    expect(aside?.className).toContain("bottom-0");
    expect(aside?.className).toContain("left-0");
    expect(aside?.className).toContain("w-screen");
    expect(aside?.className).toContain("bg-background");
    expect(aside?.className).toContain("text-white");

    // No raw link URL peeking out at the bottom of the sheet.
    expect(aside?.textContent).not.toContain("/v/v-123");

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender(<NavWatcher />);
    expect(screen.getByTestId("bottom-nav-hidden")).toHaveTextContent("false");
  });

  it("lines up all ShareMenu buttons row by row in a single 4-column grid without empty spacer holes", () => {
    render(
      <ShareMenu
        video={sampleVideo}
        qualityLabel="Auto"
        muted={false}
        repostCount={42}
        onOpenQuality={() => {}}
        onReport={() => {}}
        onToggleMute={() => {}}
        onToggleRepost={() => {}}
        onClose={() => {}}
        onShared={() => {}}
      />,
    );

    const dialog = screen.getByRole("dialog", { name: "Share" });
    const grids = dialog.querySelectorAll("div.grid.grid-cols-4");
    expect(grids).toHaveLength(1);

    const expectedOrder = [
      "Share",
      "Copy link",
      "Download",
      "Save offline",
      "Add to story",
      "Mute",
      "Repost · 42",
      "Quality · Auto",
      "Report",
    ];
    const children = Array.from(grids[0]!.children);
    expect(children).toHaveLength(expectedOrder.length);
    expect(children.every((el) => el.tagName === "BUTTON")).toBe(true);
    expect(children.some((el) => el.getAttribute("aria-hidden") === "true")).toBe(false);

    expectedOrder.forEach((label, idx) => {
      const btn = screen.getByRole("button", { name: label });
      expect(children[idx]).toBe(btn);
      const circle = btn.querySelector("div");
      expect(circle?.className).toContain("h-16");
      expect(circle?.className).toContain("w-16");
      expect(circle?.className).toContain("shrink-0");
    });
  });

  it("keeps optional rows compact when Quality or Mute are omitted, and hides Share URL footer", () => {
    render(
      <ShareMenu video={sampleVideo} onReport={() => {}} onClose={() => {}} onShared={() => {}} />,
    );

    const dialog = screen.getByRole("dialog", { name: "Share" });
    const grid = dialog.querySelector("div.grid.grid-cols-4");
    const buttons = Array.from(grid?.children ?? []);
    expect(buttons.map((b) => b.textContent)).toEqual([
      "Share",
      "Copy link",
      "Download",
      "Save offline",
      "Add to story",
      "Report",
    ]);
  });

  it("also hides bottom nav when QualitySelector is open and enforces theme/safe-area in source", () => {
    function NavWatcher() {
      const hidden = useBottomSheetOpen();
      return <div data-testid="bottom-nav-hidden">{String(hidden)}</div>;
    }

    const { rerender } = render(
      <>
        <NavWatcher />
        <QualitySelector open quality="auto" onSelect={() => {}} onClose={() => {}} />
      </>,
    );
    expect(screen.getByTestId("bottom-nav-hidden")).toHaveTextContent("true");

    rerender(
      <>
        <NavWatcher />
        <QualitySelector open={false} quality="auto" onSelect={() => {}} onClose={() => {}} />
      </>,
    );
    expect(screen.getByTestId("bottom-nav-hidden")).toHaveTextContent("false");

    const shareSource = readFileSync(join(__dirname, "..", "components", "ShareMenu.tsx"), "utf8");
    expect(shareSource).toContain('backgroundColor: "var(--background)"');
    expect(shareSource).toContain("calc(env(safe-area-inset-bottom) + 16px)");
  });

  it("lines up every button across ShareMenu (owner) and FullVideoShareMenu", () => {
    mockHandle = "creator";
    const { unmount } = render(
      <ShareMenu
        video={sampleVideo}
        qualityLabel="Auto"
        muted={false}
        repostCount={42}
        onOpenQuality={() => {}}
        onReport={() => {}}
        onToggleMute={() => {}}
        onToggleRepost={() => {}}
        onClose={() => {}}
        onShared={() => {}}
      />,
    );

    const dialog = screen.getByRole("dialog", { name: "Share" });
    const grids = dialog.querySelectorAll("div.grid.grid-cols-4");
    expect(grids).toHaveLength(1);

    const tileButtons = Array.from(dialog.querySelectorAll("div.grid.grid-cols-4 button"));
    expect(tileButtons).toHaveLength(11);
    for (const btn of tileButtons) {
      expect(btn.className).toContain("w-full");
      expect(btn.className).toContain("min-w-0");
      expect(btn.className).toContain("justify-start");
      expect(btn.className).toContain("text-center");

      const circle = btn.querySelector("div");
      expect(circle?.className).toContain("h-16");
      expect(circle?.className).toContain("w-16");
      expect(circle?.className).toContain("shrink-0");

      const text = btn.querySelector("span");
      expect(text?.className).toContain("w-full");
      expect(text?.className).toContain("text-center");
      expect(text?.className).toContain("min-h-[2rem]");
    }

    unmount();

    const sampleFullVideo: FullVideo = {
      id: "fv-align-1",
      user_id: "u-creator",
      username: "creator",
      title: "Aligned full video",
      description: "",
      video_url: "https://cdn.example.com/full.mp4",
      thumbnail_url: null,
      duration: 120,
      views: 0,
      category: "General",
      tags: [],
      created_at: "2026-11-26T00:00:00Z",
    };

    render(
      <FullVideoShareMenu
        video={sampleFullVideo}
        muted={false}
        onToggleMute={() => {}}
        onClose={() => {}}
      />,
    );

    const fullDialog = screen.getByRole("dialog", { name: "Share video" });
    const fullButtons = Array.from(fullDialog.querySelectorAll("div.grid.grid-cols-4 button"));
    expect(fullButtons).toHaveLength(6);
    for (const btn of fullButtons) {
      expect(btn.className).toContain("w-full");
      expect(btn.className).toContain("min-w-0");
      expect(btn.className).toContain("justify-start");
      expect(btn.className).toContain("text-center");

      const circle = btn.querySelector("div");
      expect(circle?.className).toContain("h-16");
      expect(circle?.className).toContain("w-16");
      expect(circle?.className).toContain("shrink-0");

      const text = btn.querySelector("span");
      expect(text?.className).toContain("w-full");
      expect(text?.className).toContain("text-center");
      expect(text?.className).toContain("leading-tight");
    }
  });
});

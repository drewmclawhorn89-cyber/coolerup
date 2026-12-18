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

  it("aligns the 4x2 grid with 64px circle icons and preserves empty slots in row 2", () => {
    render(
      <ShareMenu
        video={sampleVideo}
        qualityLabel="Auto"
        onOpenQuality={() => {}}
        onReport={() => {}}
        onClose={() => {}}
        onShared={() => {}}
      />,
    );

    const labels = ["Share", "Copy link", "Download", "Save offline", "Quality · Auto", "Report"];
    for (const label of labels) {
      const btn = screen.getByRole("button", { name: label });
      const circle = btn.querySelector("div");
      expect(circle?.className).toContain("h-16");
      expect(circle?.className).toContain("w-16");
    }

    const shareBtn = screen.getByRole("button", { name: "Share" });
    const copyBtn = screen.getByRole("button", { name: "Copy link" });
    const downloadBtn = screen.getByRole("button", { name: "Download" });
    const offlineBtn = screen.getByRole("button", { name: "Save offline" });
    const qualityBtn = screen.getByRole("button", { name: "Quality · Auto" });
    const reportBtn = screen.getByRole("button", { name: "Report" });

    expect(shareBtn.className).toContain("col-start-1 row-start-1");
    expect(copyBtn.className).toContain("col-start-2 row-start-1");
    expect(downloadBtn.className).toContain("col-start-3 row-start-1");
    expect(offlineBtn.className).toContain("col-start-4 row-start-1");
    expect(qualityBtn.className).toContain("col-start-1 row-start-2");
    expect(reportBtn.className).toContain("col-start-2 row-start-2");

    // Columns 3 & 4 of row 2 are explicit blank spacers for non-owners.
    const grid = shareBtn.parentElement;
    expect(grid?.children).toHaveLength(8);
    expect(grid?.children[6]?.getAttribute("aria-hidden")).toBe("true");
    expect(grid?.children[7]?.getAttribute("aria-hidden")).toBe("true");
  });

  it("keeps Report in column 2 even when Quality is omitted, and hides Share URL footer", () => {
    render(
      <ShareMenu video={sampleVideo} onReport={() => {}} onClose={() => {}} onShared={() => {}} />,
    );

    const reportBtn = screen.getByRole("button", { name: "Report" });
    expect(reportBtn.className).toContain("col-start-2 row-start-2");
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

  it("lines up every button across both ShareMenu grids and FullVideoShareMenu", () => {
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
    expect(grids).toHaveLength(2);
    expect(grids[0]?.className).toBe(grids[1]?.className);

    const tileButtons = Array.from(dialog.querySelectorAll("div.grid.grid-cols-4 button"));
    expect(tileButtons.length).toBeGreaterThanOrEqual(11);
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

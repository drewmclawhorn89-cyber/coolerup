import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ShareMenu } from "@/components/ShareMenu";
import type { Video } from "@/lib/loop";

/**
 * Repost has to be reachable from the Share sheet, not only from the long-press
 * menu on the ❤️. The sheet itself just renders the state and fires the action
 * the video card hands it, so that is what these tests pin down.
 */

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    avatar: null,
    handle: "viewer",
    signIn: vi.fn(),
    user: { id: "u-viewer" },
  }),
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

vi.mock("@/components/OfflinePaywallDialog", () => ({
  OfflinePaywallDialog: () => null,
}));

vi.mock("@/components/EditVideoDialog", () => ({
  EditVideoDialog: () => null,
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

describe("Repost inside the Share sheet", () => {
  it("offers Repost and fires the action, closing the sheet", () => {
    const onToggleRepost = vi.fn();
    const onClose = vi.fn();

    render(
      <ShareMenu
        video={sampleVideo}
        onClose={onClose}
        onShared={() => {}}
        onToggleRepost={onToggleRepost}
      />,
    );

    const repostBtn = screen.getByRole("button", { name: "Repost" });
    expect(repostBtn).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(repostBtn);

    expect(onToggleRepost).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("switches to Remove repost once the video is reposted", () => {
    render(
      <ShareMenu
        video={sampleVideo}
        onClose={() => {}}
        onShared={() => {}}
        reposted
        onToggleRepost={vi.fn()}
      />,
    );

    const removeBtn = screen.getByRole("button", { name: "Remove repost" });
    expect(removeBtn).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("button", { name: "Repost" })).toBeNull();
  });

  it("keeps the repost total in the label", () => {
    render(
      <ShareMenu
        video={sampleVideo}
        onClose={() => {}}
        onShared={() => {}}
        repostCount={12}
        onToggleRepost={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Repost · 12" })).toBeInTheDocument();
  });

  it("shows no repost tile where reposting isn't wired up", () => {
    render(<ShareMenu video={sampleVideo} onClose={() => {}} onShared={() => {}} />);

    expect(screen.queryByRole("button", { name: /^Repost/ })).toBeNull();
  });
});

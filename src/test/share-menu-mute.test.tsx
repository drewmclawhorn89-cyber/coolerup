import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { FullVideoShareMenu } from "@/components/FullVideoShareMenu";
import { ShareMenu } from "@/components/ShareMenu";
import type { FullVideo } from "@/lib/fullVideos";
import type { Video } from "@/lib/loop";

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

vi.mock("@/components/OfflinePaywallDialog", () => ({
  OfflinePaywallDialog: () => null,
}));

vi.mock("@/components/EditVideoDialog", () => ({
  EditVideoDialog: () => null,
}));

vi.mock("@/components/ShareToStoryDialog", () => ({
  ShareToStoryDialog: () => null,
}));

const sampleVideo: Video = {
  id: "v-mute-1",
  username: "creator",
  caption: "Test video",
  video_url: "https://cdn.example.com/v.mp4",
  likes_count: 10,
  comments_count: 0,
  shares_count: 0,
  created_at: "2026-11-26T00:00:00Z",
};

const sampleFullVideo: FullVideo = {
  id: "fv-mute-1",
  user_id: "u-creator",
  username: "creator",
  title: "Full video",
  description: "",
  video_url: "https://cdn.example.com/full.mp4",
  thumbnail_url: null,
  duration: 120,
  views: 0,
  category: "General",
  tags: [],
  created_at: "2026-11-26T00:00:00Z",
};

describe("Mute and Unmute inside Share menus while videos start unmuted", () => {
  it("shows Mute when unmuted (default) and fires onToggleMute without closing ShareMenu", () => {
    const onToggleMute = vi.fn();
    const onClose = vi.fn();

    render(
      <ShareMenu
        video={sampleVideo}
        muted={false}
        onToggleMute={onToggleMute}
        onClose={onClose}
        onShared={() => {}}
      />,
    );

    const muteBtn = screen.getByRole("button", { name: "Mute" });
    expect(muteBtn).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByRole("button", { name: "Unmute" })).toBeNull();

    fireEvent.click(muteBtn);

    expect(onToggleMute).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("shows Unmute when muted and fires onToggleMute", () => {
    const onToggleMute = vi.fn();

    render(
      <ShareMenu
        video={sampleVideo}
        muted
        onToggleMute={onToggleMute}
        onClose={() => {}}
        onShared={() => {}}
      />,
    );

    const unmuteBtn = screen.getByRole("button", { name: "Unmute" });
    expect(unmuteBtn).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("button", { name: "Mute" })).toBeNull();

    fireEvent.click(unmuteBtn);

    expect(onToggleMute).toHaveBeenCalledTimes(1);
  });

  it("omits the mute button when onToggleMute is not provided", () => {
    render(<ShareMenu video={sampleVideo} onClose={() => {}} onShared={() => {}} />);

    expect(screen.queryByRole("button", { name: /^(Mute|Unmute)$/ })).toBeNull();
  });

  it("supports Mute / Unmute inside FullVideoShareMenu", () => {
    const onToggleMute = vi.fn();

    const { rerender } = render(
      <FullVideoShareMenu
        video={sampleFullVideo}
        muted={false}
        onToggleMute={onToggleMute}
        onClose={() => {}}
      />,
    );

    const muteBtn = screen.getByRole("button", { name: "Mute" });
    expect(muteBtn).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(muteBtn);
    expect(onToggleMute).toHaveBeenCalledTimes(1);

    rerender(
      <FullVideoShareMenu
        video={sampleFullVideo}
        muted
        onToggleMute={onToggleMute}
        onClose={() => {}}
      />,
    );

    const unmuteBtn = screen.getByRole("button", { name: "Unmute" });
    expect(unmuteBtn).toHaveAttribute("aria-pressed", "true");
  });

  it("wires ShareMenu mute control from VideoCard while keeping feeds unmuted by default", () => {
    const cardSrc = readFileSync(resolve(process.cwd(), "src/components/VideoCard.tsx"), "utf8");
    const indexSrc = readFileSync(resolve(process.cwd(), "src/routes/index.tsx"), "utf8");

    expect(cardSrc).not.toContain("Tap for sound");
    expect(cardSrc).not.toContain("Mute sound");
    expect(cardSrc).toContain("muted={muted}");
    expect(cardSrc).toContain("onToggleMute={!matureLocked ? handleMuteToggle : undefined}");
    expect(indexSrc).toContain("const [muted, setMuted] = useState(false);");
  });
});

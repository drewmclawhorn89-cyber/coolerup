import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { FullVideoShareMenu } from "@/components/FullVideoShareMenu";
import { GroupVideo } from "@/components/GroupVideo";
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

describe("No mute button on feed videos or Share menus", () => {
  it("renders ShareMenu without any Mute or Unmute button", () => {
    render(<ShareMenu video={sampleVideo} onClose={() => {}} onShared={() => {}} />);

    expect(screen.queryByRole("button", { name: /^(Mute|Unmute)$/i })).toBeNull();
  });

  it("renders FullVideoShareMenu without any Mute or Unmute button", () => {
    render(<FullVideoShareMenu video={sampleFullVideo} onClose={() => {}} />);

    expect(screen.queryByRole("button", { name: /^(Mute|Unmute)$/i })).toBeNull();
  });

  it("renders GroupVideo unmuted without a floating mute button", () => {
    const { container } = render(<GroupVideo src="https://cdn.example.com/group.mp4" />);

    const videoEl = container.querySelector("video") as HTMLVideoElement | null;
    expect(videoEl).not.toBeNull();
    expect(videoEl?.muted).toBe(false);
    expect(screen.queryByRole("button", { name: /mute video/i })).toBeNull();
  });

  it("keeps the mute/unmute button off VideoCard and ShareMenu", () => {
    const cardSrc = readFileSync(resolve(process.cwd(), "src/components/VideoCard.tsx"), "utf8");
    const shareSrc = readFileSync(resolve(process.cwd(), "src/components/ShareMenu.tsx"), "utf8");
    const fullShareSrc = readFileSync(
      resolve(process.cwd(), "src/components/FullVideoShareMenu.tsx"),
      "utf8",
    );

    expect(cardSrc).not.toContain("Tap for sound");
    expect(cardSrc).not.toContain("Mute sound");
    expect(cardSrc).not.toContain("handleMuteToggle");
    expect(shareSrc).not.toContain("onToggleMute");
    expect(fullShareSrc).not.toContain("onToggleMute");
  });
});

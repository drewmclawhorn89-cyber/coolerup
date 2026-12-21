// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { computeVideoMediaLayout } from "@/lib/videoFit";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, ...props }: { children: React.ReactNode }) => <a {...props}>{children}</a>,
  useNavigate: () => vi.fn(),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: null,
    handle: null,
    avatar: null,
    onboarding: { needsOnboarding: false },
    signIn: vi.fn(),
  }),
}));
vi.mock("@/lib/subscriptions", () => ({
  planById: () => undefined,
  useQualityEntitlement: () => ({ maxQuality: "1080p", has4k: false, has8k: false }),
}));
vi.mock("@/lib/network", () => ({
  isLiteMode: () => false,
  useLowDataMode: () => false,
  useNetwork: () => ({ effectiveType: "4g", downlink: 10 }),
}));
vi.mock("@/lib/autoNext", () => ({
  scrollToNextFeedCard: vi.fn(),
  useAutoNext: () => false,
}));
vi.mock("@/lib/christmas", () => ({ useChristmasMode: () => false }));
vi.mock("@/lib/matureVideos", () => ({
  MATURE_LABEL: "18+",
  useMatureGate: () => ({
    mature: false,
    allowed: true,
    needsVerification: false,
    needsBirthday: false,
  }),
}));
vi.mock("@/lib/paidVideos", () => ({
  FREE_PREVIEW_SECONDS: 10,
  useVideoOwnership: () => true,
}));
vi.mock("@/lib/videoQuality", () => ({
  QUALITY_OPTIONS: [],
  clampRenditionForEntitlement: (q: string) => q,
  resolveQualitySource: () => ({ url: "https://cdn.example.com/clip.mp4", badge: null }),
  useVideoQuality: () => ({ quality: "auto", setQuality: vi.fn() }),
}));
vi.mock("@/lib/youtubeSoundOverlay", () => ({
  pauseYouTubeSoundOverlay: vi.fn(),
  playYouTubeSoundOverlay: vi.fn(async () => {}),
  setYouTubeSoundOverlayMuted: vi.fn(),
  setYouTubeSoundOverlayVisible: vi.fn(),
  stopYouTubeSoundOverlay: vi.fn(),
  useYouTubeSoundOverlay: () => ({
    status: "idle",
    videoId: "",
    owner: "",
    muted: false,
    visible: false,
  }),
}));
vi.mock("@/lib/loop", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/loop")>();
  return {
    ...actual,
    resolveVideoUrl: async (url: string) => url,
  };
});

const { VideoCard } = await import("@/components/VideoCard");

afterEach(() => {
  cleanup();
});

describe("computeVideoMediaLayout", () => {
  it("keeps object-cover when media aspect ratio closely matches the container", () => {
    expect(computeVideoMediaLayout(1080, 1920, 450, 800)).toEqual({
      fit: "cover",
      isLandscape: false,
    });
    expect(computeVideoMediaLayout(390, 844, 390, 844)).toEqual({
      fit: "cover",
      isLandscape: false,
    });
  });

  it("resizes to object-contain for landscape, square, 4:3, or mismatched portrait videos so the full video is visible", () => {
    expect(computeVideoMediaLayout(1920, 1080, 390, 844)).toEqual({
      fit: "contain",
      isLandscape: true,
    });
    expect(computeVideoMediaLayout(1200, 900, 450, 800)).toEqual({
      fit: "contain",
      isLandscape: true,
    });
    expect(computeVideoMediaLayout(1080, 1080, 450, 800)).toEqual({
      fit: "contain",
      isLandscape: false,
    });
    // 9:16 video on a tall 390x844 phone would clip >18% horizontally with cover
    expect(computeVideoMediaLayout(1080, 1920, 390, 844)).toEqual({
      fit: "contain",
      isLandscape: false,
    });
  });

  it("falls back safely before dimensions load", () => {
    expect(computeVideoMediaLayout(0, 0, 390, 844)).toEqual({
      fit: "cover",
      isLandscape: false,
    });
  });
});

describe("VideoCard and fullscreen player responsive video resizing", () => {
  it("switches VideoCard <video> from object-cover to object-contain when a widescreen video loads metadata", async () => {
    const { act } = await import("@testing-library/react");
    const { container } = render(
      <VideoCard
        video={{
          id: "v-wide-1",
          user_id: "u1",
          username: "creator",
          caption: "Wide clip",
          video_url: "https://cdn.example.com/clip.mp4",
          likes_count: 0,
          comments_count: 0,
          shares_count: 0,
          created_at: new Date().toISOString(),
        }}
        liked={false}
        muted
        onToggleMute={vi.fn()}
        onLikeChange={vi.fn()}
        preloadMode="active"
      />,
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const videoEl = container.querySelector("video") as HTMLVideoElement;
    expect(videoEl).toBeTruthy();

    Object.defineProperty(videoEl, "videoWidth", { configurable: true, value: 1920 });
    Object.defineProperty(videoEl, "videoHeight", { configurable: true, value: 1080 });
    fireEvent.loadedMetadata(videoEl);

    expect(videoEl.className).toContain("object-contain");
    expect(videoEl.className).not.toContain("object-cover");
  });

  it("uses object-contain in YouTubePlayer fullscreen and RecordDialog review video", () => {
    const ytPlayerSrc = readFileSync(
      resolve(process.cwd(), "src/components/YouTubePlayer.tsx"),
      "utf8",
    );
    expect(ytPlayerSrc).toContain("object-contain");
    expect(ytPlayerSrc).not.toContain("h-full w-full bg-black object-cover");

    const recordSrc = readFileSync(
      resolve(process.cwd(), "src/components/RecordDialog.tsx"),
      "utf8",
    );
    expect(recordSrc).toContain("absolute inset-0 block h-full w-full object-contain");
  });
});

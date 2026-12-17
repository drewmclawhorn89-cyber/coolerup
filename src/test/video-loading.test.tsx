import { describe, expect, it, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen } from "@testing-library/react";
import { FEED_PAGE_SIZE } from "@/lib/network";
import { FEED_BATCH_SIZE, PRELOAD_AHEAD, preloadModeFor } from "@/lib/feedPaging";

const { createSignedUrlMock, fromMock } = vi.hoisted(() => ({
  createSignedUrlMock: vi.fn(),
  fromMock: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: fromMock,
    storage: {
      from: () => ({
        createSignedUrl: createSignedUrlMock,
      }),
    },
  },
}));

import {
  fetchVideos,
  invalidateResolvedVideoUrl,
  resetFeedOrder,
  resolveVideoUrl,
} from "@/lib/loop";
import { FeedSkeleton } from "@/components/Skeletons";

const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), "utf8");

describe("video URL resolution & broken URL handling", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetFeedOrder();
  });

  it("returns empty string for blank or whitespace-only URLs without signing", async () => {
    expect(await resolveVideoUrl("")).toBe("");
    expect(await resolveVideoUrl("   ")).toBe("");
    expect(createSignedUrlMock).not.toHaveBeenCalled();
  });

  it("signs storage: and legacy /object/public/videos/ paths and returns '' on missing/private errors", async () => {
    createSignedUrlMock.mockResolvedValueOnce({
      data: { signedUrl: "https://cdn.example/signed-1.mp4" },
      error: null,
    });
    expect(await resolveVideoUrl("storage:u1/clip1.mp4")).toBe("https://cdn.example/signed-1.mp4");
    expect(createSignedUrlMock).toHaveBeenCalledWith("u1/clip1.mp4", 60 * 60 * 6);

    createSignedUrlMock.mockResolvedValueOnce({
      data: { signedUrl: "https://cdn.example/signed-2.mp4" },
      error: null,
    });
    expect(
      await resolveVideoUrl(
        "https://proj.supabase.co/storage/v1/object/public/videos/u2/clip%202.mp4",
      ),
    ).toBe("https://cdn.example/signed-2.mp4");
    expect(createSignedUrlMock).toHaveBeenLastCalledWith("u2/clip 2.mp4", 60 * 60 * 6);

    createSignedUrlMock.mockResolvedValueOnce({
      data: null,
      error: { message: "Object not found" },
    });
    expect(await resolveVideoUrl("storage:missing/deleted.mp4")).toBe("");

    // After invalidating, retry signs again cleanly.
    invalidateResolvedVideoUrl("storage:u1/clip1.mp4");
    createSignedUrlMock.mockResolvedValueOnce({
      data: { signedUrl: "https://cdn.example/signed-1-refreshed.mp4" },
      error: null,
    });
    expect(await resolveVideoUrl("storage:u1/clip1.mp4")).toBe(
      "https://cdn.example/signed-1-refreshed.mp4",
    );
  });

  it("filters out non-TikTok videos with empty video_url when fetching a page", async () => {
    const idRows = [{ id: "v-valid" }, { id: "v-empty" }, { id: "v-tiktok" }];
    const videoRows = [
      {
        id: "v-valid",
        username: "drewmclawhorn3",
        caption: "Real clip",
        video_url: "storage:drew/clip.mp4",
        likes_count: 1,
        comments_count: 0,
        shares_count: 0,
        created_at: "2026-01-01T00:00:00Z",
        user_id: "u-1",
      },
      {
        id: "v-empty",
        username: "drewmclawhorn3",
        caption: "Broken empty url",
        video_url: "   ",
        likes_count: 0,
        comments_count: 0,
        shares_count: 0,
        created_at: "2026-01-01T00:00:00Z",
        user_id: "u-1",
      },
      {
        id: "v-tiktok",
        username: "drewmclawhorn3",
        caption: "TikTok clip",
        video_url: "",
        is_tiktok: true,
        tiktok_id: "123456",
        likes_count: 2,
        comments_count: 0,
        shares_count: 0,
        created_at: "2026-01-01T00:00:00Z",
        user_id: "u-1",
      },
    ];

    fromMock.mockImplementation((table: string) => {
      if (table === "videos") {
        return {
          select: (cols: string) => {
            if (cols.trim() === "id") {
              return {
                eq: () => ({
                  is: () => ({
                    order: () => ({
                      range: async () => ({ data: idRows, error: null }),
                    }),
                  }),
                  order: () => ({
                    range: async () => ({ data: idRows, error: null }),
                  }),
                }),
              };
            }
            return {
              in: async () => ({ data: videoRows, error: null }),
            };
          },
        };
      }
      if (table === "profiles") {
        return {
          select: () => ({
            in: async () => ({ data: [{ id: "u-1", handle: "drewmclawhorn3" }], error: null }),
          }),
        };
      }
      return {
        select: () => ({ in: async () => ({ data: [], error: null }) }),
      };
    });

    const result = await fetchVideos(0, 10);
    const ids = result.map((v) => v.id);
    expect(ids).toContain("v-valid");
    expect(ids).toContain("v-tiktok");
    expect(ids).not.toContain("v-empty");
  });
});

describe("full-screen video playback, loading UI & pagination guardrails", () => {
  it("renders FeedSkeleton full screen without a centered dark gray rounded box", () => {
    render(<FeedSkeleton />);
    const status = screen.getByRole("status", { name: "Loading feed" });
    expect(status.className).toContain("bg-black");
    expect(status.innerHTML).not.toContain("rounded-2xl");
    expect(status.innerHTML).not.toContain("h-64");
    expect(status.innerHTML).not.toContain("Loading");
  });

  it("removes the stuck Loading... box and sets full-bleed attributes + 3s retry on VideoCard", () => {
    const src = read("src/components/VideoCard.tsx");
    expect(src).not.toContain("h-64 w-full animate-pulse rounded-2xl bg-zinc-800/80");
    expect(src).not.toContain(">Loading…</p>");
    expect(src).toContain("Tap to retry");
    expect(src).toContain("3000");
    expect(src).toContain("autoPlay={isCardActive && autoplay && !matureLocked}");
    expect(src).toContain("muted={muted || hasAnyBorrowedSound}");
    expect(src).toContain("playsInline");
    expect(src).toContain('preload={shouldLoad && (!lowData || manualLoad) ? "auto" : "none"}');
    expect(src).toContain("object-cover");
    expect(src).toContain("onToggleMute={!matureLocked ? handleMuteToggle : undefined}");
    expect(src).toContain("max-w-[calc(100vw-90px)]");
    const shareMenuSrc = read("src/components/ShareMenu.tsx");
    expect(shareMenuSrc).toContain("Mute");
    expect(shareMenuSrc).toContain("Unmute");
  });

  it("keeps SoundBar text clamped inside mobile safe width so handles do not cut off", () => {
    const soundBarSrc = read("src/components/SoundBar.tsx");
    expect(soundBarSrc).toContain("max-w-[calc(100vw-90px)]");
    expect(soundBarSrc).toContain("truncate");
  });

  it("loads 10 videos at a time, preloads only next 2, starts muted for autoplay, and skips broken videos", () => {
    expect(FEED_PAGE_SIZE).toBe(10);
    expect(FEED_BATCH_SIZE).toBe(10);
    expect(PRELOAD_AHEAD).toBe(2);
    expect(preloadModeFor(0, 0)).toBe("active");
    expect(preloadModeFor(1, 0)).toBe("next");
    expect(preloadModeFor(2, 0)).toBe("next");
    expect(preloadModeFor(3, 0)).toBe("idle");

    const indexSrc = read("src/routes/index.tsx");
    expect(indexSrc).toContain("const [muted, setMuted] = useState(true);");
    expect(indexSrc).toContain("onAutoMute={handleAutoMute}");
    expect(indexSrc).toContain("brokenVideoIds");
    expect(indexSrc).toContain("onBrokenVideo={handleBrokenVideo}");

    const kidsSrc = read("src/components/KidsModeHome.tsx");
    expect(kidsSrc).toContain("const [muted, setMuted] = useState(false);");

    const groupSrc = read("src/components/GroupVideo.tsx");
    expect(groupSrc).toContain("const [muted, setMuted] = useState(false);");

    const videosRouteSrc = read("src/routes/videos.tsx");
    expect(videosRouteSrc).toContain("const PAGE_SIZE = 10;");
  });
});

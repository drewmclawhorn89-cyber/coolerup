import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Opening the app must show a video without first downloading the whole
 * library's id list. The opening batch is one small request; the shuffled
 * order loads behind it and later pages never repeat what was already shown.
 */

const { VIDEOS, state } = vi.hoisted(() => {
  const VIDEOS = Array.from({ length: 60 }, (_, i) => ({
    id: `v${String(i).padStart(3, "0")}`,
    username: "creator",
    caption: `video ${i}`,
    video_url: "https://cdn.example.com/clip.mp4",
    likes_count: 0,
    comments_count: 0,
    shares_count: 0,
    reposts_count: 0,
    created_at: new Date(Date.UTC(2024, 0, 1, 0, i)).toISOString(),
  }));
  const state = {
    releaseIds: () => {},
    idsGate: Promise.resolve(),
    quickLimits: [] as number[],
  };
  return { VIDEOS, state };
});

vi.mock("@/integrations/supabase/client", () => {
  function makeBuilder() {
    let idOnly = false;
    let cursor: string | null = null;
    const api = {
      select: (cols: string) => {
        idOnly = cols.trim() === "id";
        return api;
      },
      eq: () => api,
      is: () => api,
      or: () => api,
      order: () => api,
      gte: (_col: string, value: string) => {
        cursor = value;
        return api;
      },
      limit: (n: number) => {
        state.quickLimits.push(n);
        const rows = VIDEOS.filter((v) => cursor === null || v.id >= cursor).slice(0, n);
        return Promise.resolve({ data: rows, error: null });
      },
      range: (from: number, to: number) =>
        state.idsGate.then(() => ({
          data: VIDEOS.slice(from, to + 1).map((v) => (idOnly ? { id: v.id } : v)),
          error: null,
        })),
      in: (_col: string, ids: string[]) =>
        Promise.resolve({
          data: ids.map((id) => VIDEOS.find((v) => v.id === id)).filter(Boolean),
          error: null,
        }),
    };
    return api;
  }
  return { supabase: { from: () => makeBuilder() } };
});

import { fetchVideos, resetFeedOrder } from "@/lib/loop";

beforeEach(() => {
  resetFeedOrder();
  state.quickLimits = [];
  state.idsGate = new Promise<void>((resolve) => {
    state.releaseIds = resolve;
  });
});

describe("quick opening batch", () => {
  it("returns the first videos while the full library list is still loading", async () => {
    const opening = await fetchVideos(0, 20, { fastStart: true });
    expect(opening.length).toBeGreaterThan(0);
    expect(opening.length).toBeLessThanOrEqual(6);
    expect(state.quickLimits).toEqual([6]);
    state.releaseIds();
  });

  it("never repeats the opening videos and still reaches the whole library", async () => {
    const opening = await fetchVideos(0, 20, { fastStart: true });
    state.releaseIds();
    const seen = new Set(opening.map((v) => v.id));
    for (let page = 1; page <= 3; page++) {
      const batch = await fetchVideos(page, 20);
      for (const v of batch) {
        expect(seen.has(v.id)).toBe(false);
        seen.add(v.id);
      }
    }
    expect(seen.size).toBe(VIDEOS.length);
  });

  it("keeps the normal full-page load when the quick batch is not requested", async () => {
    state.releaseIds();
    const first = await fetchVideos(0, 20);
    expect(first).toHaveLength(20);
    expect(state.quickLimits).toEqual([]);
  });
});

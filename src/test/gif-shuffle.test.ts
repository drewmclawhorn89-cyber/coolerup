import { beforeEach, describe, expect, it, vi } from "vitest";

const rows = Array.from({ length: 35 }, (_, i) => ({
  id: `gif-${i}`,
  user_id: `maker-${Math.floor(i / 6)}`,
  gif_url: `g/${i}.gif`,
  title: null,
  is_public: true,
  source_video_id: null,
  use_count: 0,
  created_at: new Date(2026, 0, 35 - i).toISOString(),
}));
const range = vi.hoisted(() => vi.fn());

vi.mock("@/integrations/supabase/client", () => {
  const gifs = { select: () => gifs, eq: () => gifs, order: () => gifs, range };
  const profiles = { select: () => ({ in: async () => ({ data: [], error: null }) }) };
  return { supabase: { from: (table: string) => (table === "gifs" ? gifs : profiles) } };
});

import { listTrendingGifs, shuffleGifs } from "@/lib/gif";

describe("Coolerup-made GIFs are mixed and random", () => {
  beforeEach(() => {
    range.mockReset();
    range.mockResolvedValue({ data: rows, error: null });
  });

  it("shuffles without losing or repeating a GIF", () => {
    const out = shuffleGifs(rows);
    expect(out.map((r) => r.id).sort()).toEqual(rows.map((r) => r.id).sort());
    expect(out.map((r) => r.id)).not.toEqual(rows.map((r) => r.id));
  });

  it("pages through one shuffle so scrolling shows every GIF exactly once", async () => {
    const seen: string[] = [];
    for (let offset = 0; offset < rows.length; offset += 10) {
      seen.push(...(await listTrendingGifs(10, offset)).map((r) => r.id));
    }
    expect(seen).toHaveLength(35);
    expect(new Set(seen).size).toBe(35);
    expect(seen).not.toEqual(rows.map((r) => r.id));
    expect(range).toHaveBeenCalledTimes(1);
  });

  it("reshuffles each time the list is opened again", async () => {
    const first = (await listTrendingGifs(35, 0)).map((r) => r.id);
    const second = (await listTrendingGifs(35, 0)).map((r) => r.id);
    expect(second).not.toEqual(first);
  });
});

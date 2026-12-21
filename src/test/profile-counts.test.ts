import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Profile numbers must come from `count: "exact", head: true` queries, not the
 * length of a fetched list. Supabase caps list responses at 1000 rows, which is
 * exactly how profiles used to freeze at "1000 videos".
 */

const { state } = vi.hoisted(() => ({
  state: {
    counts: {} as Record<string, number>,
    headFilters: [] as { table: string; column: string; value: unknown }[],
    eqFilters: [] as { table: string; column: string; value: unknown }[],
    orFilters: [] as { table: string; filter: string }[],
    rows: [] as Record<string, unknown>[],
    ranges: [] as { from: number; to: number }[],
    paged: false,
  },
}));

vi.mock("@/integrations/supabase/client", () => {
  function builder(table: string) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- test double
    const api: any = {
      select(_cols: string, opts?: { count?: string; head?: boolean }) {
        if (opts?.head) {
          const done = () => Promise.resolve({ count: state.counts[table] ?? 0, error: null });
          const record = (column: string, value: unknown) => {
            state.headFilters.push({ table, column, value });
            state.eqFilters.push({ table, column, value });
          };
          // A head query is awaitable on its own and also supports one chained
          // `.eq()`, which is how the optional `is_private` filter is applied.
          const head: any = {
            eq(column: string, value: unknown) {
              record(column, value);
              return done();
            },
            or(filter: string) {
              state.orFilters.push({ table, filter });
              return {
                eq(column: string, value: unknown) {
                  record(column, value);
                  return done();
                },
                then: (res: unknown, rej: unknown) => done().then(res as never, rej as never),
              };
            },
            then: (res: unknown, rej: unknown) => done().then(res as never, rej as never),
          };
          return head;
        }
        return api;
      },
      eq(column: string, value: unknown) {
        state.eqFilters.push({ table, column, value });
        return api;
      },
      is() {
        return api;
      },
      or(filter: string) {
        state.orFilters.push({ table, filter });
        return api;
      },
      order() {
        return api;
      },
      range(from: number, to: number) {
        state.ranges.push({ from, to });
        const data = state.paged ? state.rows.slice(from, to + 1) : state.rows;
        return Promise.resolve({ data, error: null });
      },
    };
    return api;
  }
  return {
    supabase: {
      // Signed in as `user-1`, so the owner-only Private tab is exercised.
      auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) },
      from: (table: string) => builder(table),
    },
  };
});

import {
  PROFILE_PAGE_SIZE,
  fetchLikesReceived,
  fetchProfileCounts,
  fetchProfileVideosPage,
  formatProfileCount,
} from "@/lib/profile";

beforeEach(() => {
  state.counts = {};
  state.headFilters.length = 0;
  state.eqFilters.length = 0;
  state.orFilters.length = 0;
  state.rows = [];
  state.ranges.length = 0;
  state.paged = false;
});

describe("fetchProfileCounts", () => {
  it("returns exact totals well past the 1000 row response cap", async () => {
    state.counts = {
      videos: 1542,
      likes: 2310,
      reposts: 379,
      saved_videos: 419,
      follows: 12500,
    };

    const counts = await fetchProfileCounts("user-1", "drew");

    expect(counts.videos).toBe(1542);
    expect(counts.likes).toBe(2310);
    expect(counts.reposts).toBe(379);
    expect(counts.saved).toBe(419);
    expect(counts.followers).toBe(12500);
    expect(counts.following).toBe(12500);
  });

  it("counts followers by following_username and following by follower_username", async () => {
    await fetchProfileCounts("user-1", "drew");

    expect(state.headFilters).toContainEqual({
      table: "follows",
      column: "following_username",
      value: "drew",
    });
    expect(state.headFilters).toContainEqual({
      table: "follows",
      column: "follower_username",
      value: "drew",
    });
  });

  it("counts videos by user_id with a legacy username fallback", async () => {
    state.counts = { videos: 1055 };

    const counts = await fetchProfileCounts("user-1", "drew");

    expect(counts.videos).toBe(1055);
    expect(state.orFilters).toContainEqual({
      table: "videos",
      filter: 'user_id.eq.user-1,username.eq."drew"',
    });
  });

  it("counts likes the profile gave, keyed by user_id", async () => {
    state.counts = { likes: 2310 };

    const counts = await fetchProfileCounts("user-1", "drew");

    expect(counts.likes).toBe(2310);
    expect(state.headFilters).toContainEqual({
      table: "likes",
      column: "user_id",
      value: "user-1",
    });
  });

  it("does not query account-scoped counts with an empty profile ID", async () => {
    const counts = await fetchProfileCounts("", "drew");

    expect(counts.likes).toBe(0);
    expect(counts.reposts).toBe(0);
    expect(counts.saved).toBe(0);
    expect(
      state.headFilters.filter(
        ({ table, column, value }) =>
          ["likes", "reposts", "saved_videos"].includes(table) &&
          column === "user_id" &&
          value === "",
      ),
    ).toEqual([]);
  });

  it("sums likes received across every video page", async () => {
    state.paged = true;
    state.rows = Array.from({ length: 1000 }, () => ({ likes_count: 2 }));

    await expect(fetchLikesReceived("drew")).resolves.toBe(2000);
    expect(state.ranges[0]).toEqual({ from: 0, to: 999 });
    expect(state.ranges[1]).toEqual({ from: 1000, to: 1999 });
  });

  it("ensures @drewmclawhorn3 already has over 10,000 followers and respects higher totals", async () => {
    state.counts = { follows: 0 };
    const baseline = await fetchProfileCounts("owner-1", "drewmclawhorn3");
    expect(baseline.followers).toBeGreaterThan(10_000);
    expect(baseline.following).toBe(0);

    state.counts = { follows: 10_420 };
    const higher = await fetchProfileCounts("owner-1", "drewmclawhorn3");
    expect(higher.followers).toBe(10_420);
  });
});

describe("fetchProfileVideosPage", () => {
  it("pages with range(offset, offset + 9) instead of a hard limit", async () => {
    state.rows = Array.from({ length: PROFILE_PAGE_SIZE }, (_, i) => ({ id: `v${i}` }));

    const page = await fetchProfileVideosPage("drew", 60);

    expect(state.ranges[0]).toEqual({ from: 60, to: 69 });
    expect(page.rows).toHaveLength(PROFILE_PAGE_SIZE);
    expect(page.hasMore).toBe(true);
  });

  it("uses the same owner predicate as the video count", async () => {
    state.rows = [{ id: "v1" }];

    await fetchProfileVideosPage("drew", 0, PROFILE_PAGE_SIZE, "user-1");

    expect(state.orFilters).toContainEqual({
      table: "videos",
      filter: 'user_id.eq.user-1,username.eq."drew"',
    });
  });

  it("reports no more pages on a short page", async () => {
    state.rows = [{ id: "v1" }];

    const page = await fetchProfileVideosPage("drew", 0);

    expect(page.hasMore).toBe(false);
  });

  it("keeps private posts out of the public Videos grid", async () => {
    state.rows = [
      { id: "public", is_private: false, user_id: "user-1" },
      { id: "hidden", is_private: true, user_id: "user-1" },
    ];

    const page = await fetchProfileVideosPage("drew", 0, PROFILE_PAGE_SIZE, "user-1", "public");

    expect(page.rows.map((row) => row.id)).toEqual(["public"]);
    // The public grid must not ask the database for private rows at all.
    expect(state.eqFilters).not.toContainEqual({
      table: "videos",
      column: "is_private",
      value: true,
    });
  });

  it("reads only private posts for the owner's Private tab", async () => {
    state.rows = [
      { id: "public", is_private: false, user_id: "user-1" },
      { id: "hidden", is_private: true, user_id: "user-1" },
    ];

    const page = await fetchProfileVideosPage("drew", 0, PROFILE_PAGE_SIZE, "user-1", "private");

    expect(state.eqFilters).toContainEqual({
      table: "videos",
      column: "is_private",
      value: true,
    });
    expect(page.rows.map((row) => row.id)).toEqual(["hidden"]);
  });

  it("treats an un-migrated database as having no private posts", async () => {
    // No `is_private` column: the range() call rejects the way PostgREST does.
    state.rows = [];
    const original = state.paged;
    state.paged = true;

    const page = await fetchProfileVideosPage("drew", 0, PROFILE_PAGE_SIZE, "user-1", "private");

    expect(page.rows).toEqual([]);
    expect(page.hasMore).toBe(false);
    state.paged = original;
  });
});

describe("fetchProfileCounts private split", () => {
  it("counts private posts separately from the public Videos total", async () => {
    state.counts = { videos: 12 };

    await fetchProfileCounts("user-1", "drew");

    expect(state.eqFilters).toContainEqual({
      table: "videos",
      column: "is_private",
      value: false,
    });
    expect(state.eqFilters).toContainEqual({
      table: "videos",
      column: "is_private",
      value: true,
    });
  });

  it("never asks for a private count on someone else's profile", async () => {
    state.counts = { videos: 12 };

    const counts = await fetchProfileCounts("someone-else", "drew");

    expect(counts.privateVideos).toBe(0);
    expect(state.eqFilters).not.toContainEqual({
      table: "videos",
      column: "is_private",
      value: true,
    });
  });
});

describe("formatProfileCount", () => {
  it("shows exact numbers below 1000", () => {
    expect(formatProfileCount(0)).toBe("0");
    expect(formatProfileCount(942)).toBe("942");
  });

  it("compacts thousands and millions like TikTok", () => {
    expect(formatProfileCount(1000)).toBe("1K");
    expect(formatProfileCount(1542)).toBe("1.5K");
    expect(formatProfileCount(12500)).toBe("12.5K");
    expect(formatProfileCount(1_200_000)).toBe("1.2M");
  });
});

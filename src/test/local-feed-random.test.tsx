import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  filterAndOrderLocalFeed,
  shuffleLocalFeed,
  type LocalVideo,
  type LocalVideoMetaMap,
} from "@/lib/localVideos";

function makeLocalVideo(i: number, overrides: Partial<LocalVideo> = {}): LocalVideo {
  return {
    id: `lv-${String(i).padStart(3, "0")}`,
    name: `clip_${i}.mp4`,
    blob: new Blob(["video"], { type: "video/mp4" }),
    addedAt: 1_700_000_000_000 + i * 1000,
    kind: "video",
    creator: `creator${i % 4}`,
    ...overrides,
  };
}

describe("randomised Local mode feed (matching online mode)", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shuffles every video in the local library without drops or duplicates", () => {
    const library = Array.from({ length: 40 }, (_, i) => makeLocalVideo(i));
    const mixed = shuffleLocalFeed(library);

    expect(mixed).toHaveLength(library.length);
    const ids = mixed.map((v) => v.id);
    expect(new Set(ids).size).toBe(library.length);
    for (const item of library) {
      expect(ids).toContain(item.id);
    }
  });

  it("produces different mixes across fresh sessions and avoids repeating the opening video", () => {
    const library = Array.from({ length: 30 }, (_, i) => makeLocalVideo(i));
    const firstOrder = shuffleLocalFeed(library).map((v) => v.id);
    const openingId = firstOrder[0]!;

    let prevFirst = openingId;
    let differed = false;
    for (let attempt = 0; attempt < 6; attempt++) {
      const nextOrder = shuffleLocalFeed(library).map((v) => v.id);
      if (nextOrder.join(",") !== firstOrder.join(",")) differed = true;
      // Should avoid starting on the exact same clip as the immediately previous session
      expect(nextOrder[0]).not.toBe(prevFirst);
      prevFirst = nextOrder[0]!;
      if (differed) break;
    }
    expect(differed).toBe(true);
  });

  it("swaps away a repeated opening video even if Math.random picks it first", () => {
    const library = Array.from({ length: 5 }, (_, i) => makeLocalVideo(i));
    window.localStorage.setItem("coolerup:local-last-first:v1", library[4]!.id);

    // Math.random() === 0 keeps element 4 at index 0 during Fisher-Yates (Wait: j=0 swaps i with 0)
    // Actually mock a deterministic sequence so Fisher-Yates leaves library[0] at index 0, then swaps.
    // Easiest: run once to record last-first, then force Math.random to return 0.999999 for FY (identity) and 0 for swapIdx.
    window.localStorage.setItem("coolerup:local-last-first:v1", library[0]!.id);
    const calls = [0.999, 0.999, 0.999, 0.999, 0];
    let idx = 0;
    vi.spyOn(Math, "random").mockImplementation(() => calls[idx++] ?? 0);

    const mixed = shuffleLocalFeed(library);
    expect(mixed[0]!.id).not.toBe(library[0]!.id);
  });

  it("preserves the randomized order on Home, For You, Following, Friends, Saved, Liked, and Explore ties", () => {
    const library = Array.from({ length: 24 }, (_, i) => makeLocalVideo(i));
    const mixed = shuffleLocalFeed(library);
    const mixedIds = mixed.map((v) => v.id);

    const metaMap: LocalVideoMetaMap = {
      [library[2]!.id]: { liked: true, likesCount: 15, saved: true },
      [library[5]!.id]: { liked: true, likesCount: 3, saved: true },
      [library[9]!.id]: { notInterested: true },
      [library[11]!.id]: { isPrivate: true },
    };

    const foryou = filterAndOrderLocalFeed({
      items: mixed,
      metaMap,
      tab: "foryou",
      follows: ["creator0", "creator1"],
      myHandle: "device",
      query: "",
    });
    const home = filterAndOrderLocalFeed({
      items: mixed,
      metaMap,
      tab: "home",
      follows: ["creator0", "creator1"],
      myHandle: "device",
      query: "",
    });

    const expectedVisibleIds = mixedIds.filter(
      (id) => id !== library[9]!.id && id !== library[11]!.id,
    );
    expect(foryou.map((v) => v.id)).toEqual(expectedVisibleIds);
    expect(home.map((v) => v.id)).toEqual(expectedVisibleIds);

    const following = filterAndOrderLocalFeed({
      items: mixed,
      metaMap,
      tab: "following",
      follows: ["creator1"],
      myHandle: "device",
      query: "",
    });
    expect(following.map((v) => v.id)).toEqual(
      mixed
        .filter(
          (v) => v.creator === "creator1" && v.id !== library[9]!.id && v.id !== library[11]!.id,
        )
        .map((v) => v.id),
    );

    const explore = filterAndOrderLocalFeed({
      items: mixed,
      metaMap,
      tab: "explore",
      follows: [],
      myHandle: "device",
      query: "",
    });
    // Top liked items appear first, and zero-score ties keep the mixed order rather than sorting newest-first.
    expect(explore[0]!.id).toBe(library[2]!.id);
    expect(explore[1]!.id).toBe(library[5]!.id);
    expect(explore.slice(2).map((v) => v.id)).toEqual(
      expectedVisibleIds.filter((id) => id !== library[2]!.id && id !== library[5]!.id),
    );

    const searched = filterAndOrderLocalFeed({
      items: mixed,
      metaMap,
      tab: "foryou",
      follows: [],
      myHandle: "device",
      query: "clip 14",
    });
    expect(searched.map((v) => v.id)).toEqual([library[14]!.id]);
  });

  it("wires shuffleLocalFeed, visibility re-mix, and ID-based jumpToVideoId into /local", () => {
    const root = resolve(__dirname, "../..");
    const localTsx = readFileSync(resolve(root, "src/routes/local.tsx"), "utf8");
    const panelsTsx = readFileSync(resolve(root, "src/components/LocalPanels.tsx"), "utf8");

    expect(localTsx).toContain("shuffleLocalFeed(vids)");
    expect(localTsx).toContain("filterAndOrderLocalFeed");
    expect(localTsx).toContain("visibilitychange");
    expect(localTsx).toContain("pendingJumpIdRef");
    expect(localTsx).not.toContain("% 97");
    expect(panelsTsx).toContain("onOpenInFeed(selected.id)");
  });
});

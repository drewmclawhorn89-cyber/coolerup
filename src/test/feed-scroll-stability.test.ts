import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { scrollToNextFeedCard } from "@/lib/autoNext";

const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), "utf8");

describe("feed next-video scroll stability", () => {
  it("scrolls the .snap-y container directly to the next feed slot without calling scrollIntoView", () => {
    const scroller = document.createElement("div");
    scroller.className = "snap-y snap-mandatory overflow-y-scroll";
    scroller.scrollTop = 0;

    const slot1 = document.createElement("div");
    slot1.setAttribute("data-feed-slot", "true");
    const video1 = document.createElement("video");
    slot1.appendChild(video1);

    const slot2 = document.createElement("div");
    slot2.setAttribute("data-feed-slot", "true");

    scroller.appendChild(slot1);
    scroller.appendChild(slot2);
    document.body.appendChild(scroller);

    const scrollToMock = vi.fn();
    scroller.scrollTo = scrollToMock as unknown as typeof scroller.scrollTo;
    const scrollIntoViewMock = vi.fn();
    slot2.scrollIntoView = scrollIntoViewMock;

    scroller.getBoundingClientRect = () =>
      ({
        top: 0,
        bottom: 800,
        left: 0,
        right: 400,
        width: 400,
        height: 800,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;
    slot2.getBoundingClientRect = () =>
      ({
        top: 800,
        bottom: 1600,
        left: 0,
        right: 400,
        width: 400,
        height: 800,
        x: 0,
        y: 800,
        toJSON: () => ({}),
      }) as DOMRect;

    expect(scrollToNextFeedCard(video1)).toBe(true);
    expect(scrollToMock).toHaveBeenCalledWith({ top: 800, behavior: "smooth" });
    expect(scrollIntoViewMock).not.toHaveBeenCalled();

    // At the last slot, returns false instead of jumping backward.
    const video2 = document.createElement("video");
    slot2.appendChild(video2);
    expect(scrollToNextFeedCard(video2)).toBe(false);

    scroller.remove();
  });

  it("keeps feed scroll-snap stable without mid-swipe DOM swaps, rogue scroll resets, or content-visibility jumps", () => {
    const indexSrc = read("src/routes/index.tsx");
    expect(indexSrc).toContain("[overflow-anchor:none]");
    expect(indexSrc).toContain('data-feed-slot="true"');
    expect(indexSrc).toContain("nestedSnap");
    expect(indexSrc).toContain("scrollend");
    expect(indexSrc).toContain("videosCountRef.current === 0");
    expect(indexSrc).not.toContain('document.querySelector(".no-scrollbar")');

    const stylesCss = read("src/styles.css");
    expect(stylesCss).not.toContain("content-visibility: auto");
    expect(stylesCss).not.toContain("contain-intrinsic-size: auto 480px");

    const videoCardSrc = read("src/components/VideoCard.tsx");
    expect(videoCardSrc).toContain("tearingDownRef");
    expect(videoCardSrc).toContain("onPointerMove");
    expect(videoCardSrc).toContain("nestedSnap = false");

    for (const viewerPath of [
      "src/routes/u.$username.tsx",
      "src/routes/search.tsx",
      "src/routes/sound.$soundId.tsx",
    ]) {
      const src = read(viewerPath);
      expect(src).toContain("[overflow-anchor:none]");
      expect(src).toContain("nestedSnap");
    }

    const kidsSrc = read("src/components/KidsModeHome.tsx");
    expect(kidsSrc).toContain("activeVideoIdRef");
    expect(kidsSrc).toContain("preservedIdx");
  });
});

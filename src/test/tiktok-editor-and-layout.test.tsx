import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  buildCssFilterString,
  buildFfmpegAudioFilters,
  buildFfmpegVideoFilters,
  createDefaultEditOptions,
  hasPixelOrTimingEdits,
} from "@/lib/videoEdit";
import { TikTokVideoEditor } from "@/components/TikTokVideoEditor";

const root = resolve(__dirname, "../..");
const read = (rel: string) => readFileSync(resolve(root, rel), "utf8");

describe("TikTok-style video editing engine & studio", () => {
  it("detects edits across trim, speed, filters, adjustments, transforms, volume, text, and stickers", () => {
    const base = createDefaultEditOptions(12);
    expect(hasPixelOrTimingEdits(base)).toBe(false);

    expect(hasPixelOrTimingEdits({ ...base, startSeconds: 1.5 })).toBe(true);
    expect(hasPixelOrTimingEdits({ ...base, speed: 2 })).toBe(true);
    expect(hasPixelOrTimingEdits({ ...base, filterId: "vivid" })).toBe(true);
    expect(hasPixelOrTimingEdits({ ...base, brightness: 0.12 })).toBe(true);
    expect(hasPixelOrTimingEdits({ ...base, flipHorizontal: true })).toBe(true);
    expect(hasPixelOrTimingEdits({ ...base, rotation: 90 })).toBe(true);
    expect(hasPixelOrTimingEdits({ ...base, originalVolume: 0 })).toBe(true);
    expect(
      hasPixelOrTimingEdits({
        ...base,
        textOverlays: [
          {
            id: "t1",
            text: "Wait for it",
            xPercent: 50,
            yPercent: 50,
            color: "#FFFFFF",
            style: "box",
            fontScale: 1,
          },
        ],
      }),
    ).toBe(true);
    expect(
      hasPixelOrTimingEdits({
        ...base,
        stickerOverlays: [{ id: "s1", emoji: "🔥", xPercent: 50, yPercent: 40, scale: 1 }],
      }),
    ).toBe(true);
  });

  it("builds accurate ffmpeg video & audio filters and CSS filter strings", () => {
    const opts = {
      ...createDefaultEditOptions(15),
      speed: 3 as const,
      filterId: "vivid",
      brightness: 0.1,
      contrast: 1.2,
      saturation: 1.3,
      rotation: 90 as const,
      flipHorizontal: true,
      originalVolume: 0.5,
    };

    const vf = buildFfmpegVideoFilters(opts);
    expect(vf).toContain("hflip");
    expect(vf).toContain("transpose=1");
    expect(vf).toContain("eq=saturation=1.6:contrast=1.1");
    expect(vf).toContain("eq=brightness=0.10:contrast=1.20:saturation=1.30");
    expect(vf).toContain("setpts=0.3333*PTS");

    const af = buildFfmpegAudioFilters(opts);
    expect(af).toEqual({
      muted: false,
      filters: ["atempo=2.0", "atempo=1.5", "volume=0.50"],
    });
    expect(buildFfmpegAudioFilters({ speed: 1, originalVolume: 0 })).toEqual({
      muted: true,
      filters: [],
    });

    const css = buildCssFilterString(opts);
    expect(css).toContain("saturate(1.6) contrast(1.1)");
    expect(css).toContain("brightness(1.10)");
  });

  it("renders all TikTok editor tool tabs and applies Speed, Filter, Text, Sticker, and Audio controls", () => {
    let latest = createDefaultEditOptions(20);
    const onChange = vi.fn((next) => {
      latest = next;
    });

    const { rerender } = render(
      <TikTokVideoEditor previewSrc="" options={latest} onChange={onChange} />,
    );

    for (const label of ["Edit", "Speed", "Filters", "Text", "Stickers", "Audio"]) {
      expect(screen.getByRole("tab", { name: label })).toBeInTheDocument();
    }

    fireEvent.click(screen.getByRole("tab", { name: "Speed" }));
    fireEvent.click(screen.getByRole("button", { name: "2x" }));
    expect(latest.speed).toBe(2);

    rerender(<TikTokVideoEditor previewSrc="" options={latest} onChange={onChange} />);
    fireEvent.click(screen.getByRole("tab", { name: "Filters" }));
    fireEvent.click(screen.getByRole("button", { name: "Vivid" }));
    expect(latest.filterId).toBe("vivid");

    rerender(<TikTokVideoEditor previewSrc="" options={latest} onChange={onChange} />);
    fireEvent.click(screen.getByRole("tab", { name: "Text" }));
    fireEvent.change(screen.getByPlaceholderText("Type text to place on video…"), {
      target: { value: "Talk to me Boogieee." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add text" }));
    expect(latest.textOverlays[0]?.text).toBe("Talk to me Boogieee.");

    rerender(<TikTokVideoEditor previewSrc="" options={latest} onChange={onChange} />);
    fireEvent.click(screen.getByRole("tab", { name: "Stickers" }));
    fireEvent.click(screen.getByRole("button", { name: "🔥" }));
    expect(latest.stickerOverlays[0]?.emoji).toBe("🔥");

    rerender(<TikTokVideoEditor previewSrc="" options={latest} onChange={onChange} />);
    fireEvent.click(screen.getByRole("tab", { name: "Audio" }));
    fireEvent.click(screen.getByRole("button", { name: "Mute original" }));
    expect(latest.originalVolume).toBe(0);
  });
});

describe("TikTok feed & nav layout parity without removing any controls", () => {
  it("keeps top bar tabs, LIVE TV shortcut, unboxed search, black bottom bar, and red/orange split + button", () => {
    const indexTsx = read("src/routes/index.tsx");
    expect(indexTsx).toContain('aria-label="Watch LIVE"');
    expect(indexTsx).toContain('label: "Home"');
    expect(indexTsx).toContain('label: "Following"');
    expect(indexTsx).toContain('label: "For You"');
    expect(indexTsx).toContain('label: "Videos"');
    expect(indexTsx).toContain('label: "Music"');
    expect(indexTsx).toContain('label: "More"');
    expect(indexTsx).toContain("border-t border-white/10 bg-black");
    expect(indexTsx).toContain("m-auto h-8 w-11 rounded-[9px] create-split-accent px-0 text-white");

    const bottomNavMatch = indexTsx.match(/aria-label="Phone navigation"[\s\S]*?<\/nav>/);
    const bottomNav = bottomNavMatch?.[0] ?? "";
    expect(bottomNav).toBeTruthy();
    expect(bottomNav).toContain("grid-cols-7");
    expect(bottomNav).not.toContain("grid-cols-6");
    expect(bottomNav).not.toContain('"following"');
    expect(bottomNav).toContain('aria-label="Friends"');
    expect(bottomNav).toContain('to="/search"');
    expect(bottomNav).toContain('to="/maps"');
    expect(bottomNav.indexOf('to="/maps"')).toBeLessThan(bottomNav.indexOf('aria-label="Profile"'));

    const localTsx = read("src/routes/local.tsx");
    const localBottomNav = localTsx.match(/aria-label="Phone navigation"[\s\S]*?<\/nav>/);
    const localNav = localBottomNav?.[0] ?? "";
    expect(localNav).toBeTruthy();
    expect(localNav).toContain("grid-cols-7");
    expect(localNav).not.toContain("grid-cols-6");
    expect(localNav).toContain('aria-label="Friends"');
    expect(localNav).toContain('aria-label="Search"');
    expect(localNav).toContain('to="/maps"');
    expect(localNav.indexOf('to="/maps"')).toBeLessThan(localNav.indexOf('aria-label="Profile"'));

    const css = read("src/styles.css");
    expect(css).toContain("--create-blue: #25f4ee;");
    expect(css).toContain("--create-orange: #fe2c55;");
    expect(css).toContain("--create-side-red: #ff1f1f;");
    expect(css).toContain("--create-side-blue: #2563eb;");
    expect(css).toContain("--create-side-orange: #ff8a00;");
  });

  it("uses filled white right-rail icons, 48px avatar, vinyl sound disc, and preserves caption/follow/share invariants", () => {
    const videoCardTsx = read("src/components/VideoCard.tsx");
    expect(videoCardTsx).toContain("TikTokCommentIcon");
    expect(videoCardTsx).toContain("TikTokShareIcon");
    expect(videoCardTsx).toContain("fill-white text-white");
    expect(videoCardTsx).not.toContain("christmas-heart fill-current");
    expect(videoCardTsx).toContain("christmas-tree-pop flex h-8 w-8 items-center justify-center");
    expect(videoCardTsx).toContain(
      "h-12 w-12 items-center justify-center overflow-hidden rounded-full border-2 border-white",
    );
    expect(videoCardTsx).toContain("SoundDisc spinning={playing} coverUrl={authorAvatar}");
    expect(videoCardTsx).toContain("SoundRailLabel title={soundTitle}");
  });
});

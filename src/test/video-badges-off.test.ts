import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The price pill and the 18+ pill used to sit on top of the video itself, so a
 * creator watching their own paid or mature post saw a badge over the picture.
 * The badges are gone; the gates that actually protect the content stay.
 */

const read = (file: string) => readFileSync(resolve(process.cwd(), file), "utf8");

const card = read("src/components/VideoCard.tsx");
const fullCard = read("src/components/FullVideoCard.tsx");
const profile = read("src/routes/u.$username.tsx");

describe("no price or 18+ badge drawn on the video", () => {
  it("drops the price pill from the short-form feed card", () => {
    expect(card).not.toContain("formatPriceCents(video.price_cents)");
    // The preview gate is still what locks an unowned paid video.
    expect(card).toContain("PaidVideoGate");
    expect(card).toContain("FREE_PREVIEW_SECONDS");
  });

  it("drops the 18+ pill from the short-form feed card", () => {
    expect(card).not.toContain("left-[calc(env(safe-area-inset-top)+8.5rem)]");
    // The lock overlay still names the gate and offers the ID check.
    expect(card).toContain("MATURE_LABEL");
    expect(card).toContain("matureLocked");
    expect(card).toContain("Verify my ID");
  });

  it("drops both pills from the long-form card in grid and list layouts", () => {
    expect(fullCard).not.toContain("formatPriceCents(video.price_cents)");
    expect(fullCard).not.toContain("MATURE_LABEL");
    // Blur + gate survive.
    expect(fullCard).toContain("blur-xl");
    expect(fullCard).toContain("PaidVideoGate");
  });

  it("drops the 18+ pill from the profile grid tile", () => {
    expect(profile).not.toContain("</span>18+");
    // The tile is still blurred for mature posts.
    expect(profile).toContain("mature={Boolean(v.is_mature)}");
  });
});

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

const uploadDialog = read("src/components/UploadDialog.tsx");
const matureFields = read("src/components/MatureVideoFields.tsx");
const videoCard = read("src/components/VideoCard.tsx");
const profilePage = read("src/routes/u.$username.tsx");

/**
 * A photo post is stored in the same `videos` table as a clip, so it already
 * carries `is_mature`. What used to stop a photo being 18+ was the upload form
 * itself: the switch was wrapped in `!isPhoto`. These tests pin the fix so a
 * refactor cannot quietly make photos un-markable again, and cannot leave a
 * marked photo unblurred.
 */
describe("18+ on photo posts", () => {
  it("lets a photo be marked mature at post time", () => {
    expect(uploadDialog).toContain("const matureForPost = isMature;");
    expect(uploadDialog).not.toContain("const matureForPost = !isPhoto && isMature;");
  });

  it("shows the 18+ switch for photos, not just videos", () => {
    // The switch must not sit inside a `!isPhoto` block.
    const idx = uploadDialog.indexOf("<MatureVideoFields");
    expect(idx).toBeGreaterThan(-1);
    const before = uploadDialog.slice(0, idx);
    const lastGuard = before.lastIndexOf("{!isPhoto && (");
    const lastClose = before.lastIndexOf(")}");
    // Either there is no guard, or it was already closed before the switch.
    expect(lastGuard === -1 || lastGuard < lastClose).toBe(true);
  });

  it("passes the media kind so the copy says photo", () => {
    expect(uploadDialog).toContain('mediaKind={isPhoto ? "photo" : "video"}');
  });

  it("accepts a mediaKind prop and words the switch per kind", () => {
    expect(matureFields).toContain('mediaKind?: "video" | "photo"');
    expect(matureFields).toContain('const noun = mediaKind === "photo" ? "photo" : "video";');
  });

  it("blurs a locked 18+ photo in the feed", () => {
    const imgBlock = videoCard.slice(
      videoCard.indexOf("{(cachedPhotoSrc || src) && isImage && !isTikTok && ("),
    );
    const end = imgBlock.indexOf("/>");
    expect(imgBlock.slice(0, end)).toContain('matureLocked ? "scale-110 blur-2xl" : ""');
  });

  it("does not load full resolution for a locked 18+ photo", () => {
    expect(videoCard).toContain("if (!fullImageLoaded && !matureLocked) setFullImageLoaded(true);");
  });

  it("blurs and labels 18+ tiles in the profile grid", () => {
    expect(profilePage).toContain("mature?: boolean");
    expect(profilePage).toContain('const blurClass = mature ? "scale-110 blur-xl" : "";');
    expect(profilePage).toContain("mature={Boolean(v.is_mature)}");
    expect(profilePage).toContain("18+");
  });

  it("still keeps 18+ posts out of Coolerup Kids", () => {
    expect(uploadDialog).toContain(
      "const kidsForPost = !isPhoto && kidSafe && !paidForPost && !matureForPost;",
    );
  });
});

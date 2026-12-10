import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const watchPage = readFileSync(resolve(process.cwd(), "src/routes/watch.$id.tsx"), "utf8");
const fullCard = readFileSync(resolve(process.cwd(), "src/components/FullVideoCard.tsx"), "utf8");

describe("watch page hides YouTube provenance UI", () => {
  it("does not render the Playing from YouTube banner or Watch on YouTube button", () => {
    expect(watchPage).not.toContain("Playing from YouTube");
    expect(watchPage).not.toContain("Watch on YouTube");
    expect(watchPage).not.toContain("bg-youtube");
    expect(watchPage).toContain("<YouTubeEmbed");
  });

  it("keeps the thumbnail YouTube badge off by default on full video cards", () => {
    expect(fullCard).toContain("showBadge = false");
  });
});

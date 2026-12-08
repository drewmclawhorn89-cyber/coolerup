import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "../..");
const read = (rel: string) => readFileSync(resolve(root, rel), "utf8");

describe("Profile tabs non-scrolling layout", () => {
  it("renders all profile tabs in an equal-width CSS grid with zero horizontal scroll", () => {
    const profileTsx = read("src/routes/u.$username.tsx");
    const tablistStart = profileTsx.indexOf('role="tablist"');
    const tablistEnd = profileTsx.indexOf("{isLockedPrivate ?", tablistStart);
    expect(tablistStart).toBeGreaterThan(-1);
    expect(tablistEnd).toBeGreaterThan(tablistStart);
    const tablistBlock = profileTsx.slice(tablistStart, tablistEnd);

    expect(tablistBlock).toContain('aria-label="Profile posts"');
    expect(tablistBlock).toContain("grid w-full border-b border-border");
    // Owner sees 8 tabs (Saved + Private are owner-only), visitors see 6.
    expect(tablistBlock).toContain('isOwn ? "grid-cols-8" : "grid-cols-6"');
    expect(tablistBlock).not.toContain("overflow-x-auto");
    expect(tablistBlock).not.toContain("min-w-14 flex-1 shrink-0");
    expect(tablistBlock).toContain("w-full min-w-0 flex-col");
    expect(tablistBlock).toContain("max-w-full truncate text-[10px]");
  });
});

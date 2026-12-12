import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Facebook lives in the top bar's "More" menu and plays inside its own tab:
 * the panel renders Facebook through Coolerup's proxy instead of handing the
 * visitor off to another app. These assertions keep the wiring in place.
 */
const source = () => readFileSync(resolve(process.cwd(), "src/routes/index.tsx"), "utf8");

describe("More menu Facebook tab", () => {
  it("lists Facebook in the More menu", () => {
    const src = source();
    expect(src).toContain('key: "facebook"');
    expect(src).toContain('label: "Facebook"');
    expect(src).toContain('onClick: () => pickFeedTab("facebook")');
    expect(src).toContain('active: topTab === "facebook"');
  });

  it("renders the in-app Facebook panel inside the tab", () => {
    const src = source();
    expect(src).toContain('| "facebook"');
    expect(src).toContain('feedTab === "facebook"');
    expect(src).toContain("<FacebookPanel />");
    // The panel must be lazy-loaded like the other heavy panels.
    expect(src).toContain('import("@/components/FacebookPanel")');
  });

  it("supports the ?feed=facebook deep link", () => {
    expect(source()).toContain('wantedFeed === "facebook"');
  });

  it("gates the Facebook tab and panel to UK viewers only and falls back outside the UK", () => {
    const src = source();
    expect(src).toContain("const { ready: ukRegionReady, isUk } = useViewerIsUk();");
    expect(src).toContain('if (ukRegionReady && !isUk && feedTab === "facebook")');
    expect(src).toContain("...(isUk");
    expect(src).toContain('activeTab === "foryou" && isUk && feedTab === "facebook"');
    expect(src).toContain('(isUk && feedTab === "facebook")');
  });
});

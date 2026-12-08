import { describe, expect, it } from "vitest";
import { appendBrowserAddress } from "@/lib/browserNavigation";

describe("browser navigation history", () => {
  it("records frame navigation so Back returns to the previous page", () => {
    const nav = appendBrowserAddress({ entries: ["https://example.com/start"], index: 0 }, "https://example.com/next");
    expect(nav.entries[nav.index - 1]).toBe("https://example.com/start");
    expect(nav.entries[nav.index]).toBe("https://example.com/next");
    expect(appendBrowserAddress(nav,"https://example.com/next")).toBe(nav);
  });
  it("discards forward history after a new navigation from an older page", () => {
    const nav = appendBrowserAddress({ entries: ["https://example.com/a","https://example.com/b"],index:0 }, "https://example.com/c");
    expect(nav.entries).toEqual(["https://example.com/a","https://example.com/c"]);
    expect(nav.index).toBe(1);
  });
});
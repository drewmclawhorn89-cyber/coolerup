import { describe, expect, it } from "vitest";
import { appendBrowserAddress, browserSearchQuery } from "@/lib/browserNavigation";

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

describe("browser local search routing", () => {
  it("routes Google text searches to real local results instead of a blocked frame", () => {
    expect(browserSearchQuery("https://www.google.com/search?igu=1&safe=active&q=cats%20and%20dogs")).toBe("cats and dogs");
    expect(browserSearchQuery("https://www.google.co.uk/search?q=cats")).toBe("cats");
  });
  it("routes the home address to the working search form", () => {
    expect(browserSearchQuery("https://www.google.com/webhp?igu=1")).toBe("");
    expect(browserSearchQuery("https://google.com/")).toBe("");
  });
  it("keeps websites and image searches distinct from text search", () => {
    expect(browserSearchQuery("https://en.wikipedia.org/wiki/Cat")).toBeNull();
    expect(browserSearchQuery("https://google.com.evil.example/search?q=cats")).toBeNull();
    expect(browserSearchQuery("https://www.google.com/search?q=cats&tbm=isch")).toBeNull();
  });
});
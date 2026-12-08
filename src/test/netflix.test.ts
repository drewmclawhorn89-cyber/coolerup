import { describe, expect, it } from "vitest";
import {
  NETFLIX_CATALOG,
  extractNetflixId,
  filterNetflixItems,
  netflixThumbnailUrl,
  normalizeNetflixUrl,
} from "@/lib/netflix";

describe("Netflix link helpers", () => {
  it("extracts numeric title ids from title, watch, locale, and bare id inputs", () => {
    expect(extractNetflixId("https://www.netflix.com/title/80057281")).toBe("80057281");
    expect(extractNetflixId("https://www.netflix.com/watch/81040344?trackId=123")).toBe("81040344");
    expect(extractNetflixId("netflix.com/us/title/81231974")).toBe("81231974");
    expect(extractNetflixId("80217863")).toBe("80217863");
  });

  it("rejects non-Netflix and unsafe links", () => {
    expect(extractNetflixId("https://example.com/title/80057281")).toBeNull();
    expect(extractNetflixId("javascript:alert(1)")).toBeNull();
    expect(normalizeNetflixUrl("https://evil.test/watch/123456")).toBeNull();
  });

  it("normalizes valid links to canonical Netflix title URLs", () => {
    expect(normalizeNetflixUrl("https://www.netflix.com/watch/81040344")).toBe(
      "https://www.netflix.com/title/81040344",
    );
  });
});

describe("Netflix catalog and filtering", () => {
  it("provides valid Netflix links and thumbnails for every built-in title", () => {
    expect(NETFLIX_CATALOG.length).toBeGreaterThanOrEqual(12);
    for (const item of NETFLIX_CATALOG) {
      expect(normalizeNetflixUrl(item.netflixUrl)).toBe(item.netflixUrl);
      expect(netflixThumbnailUrl(item)).toContain("i.ytimg.com/vi/");
    }
  });

  it("filters by category, search query, and My List", () => {
    const myList = new Set(["nf-80057281", "nf-81458416"]);
    expect(filterNetflixItems(NETFLIX_CATALOG, "My List", "", myList).map((x) => x.id)).toEqual([
      "nf-80057281",
      "nf-81458416",
    ]);
    expect(filterNetflixItems(NETFLIX_CATALOG, "All", "stranger", myList).map((x) => x.title)).toEqual([
      "Stranger Things",
    ]);
    const movies = filterNetflixItems(NETFLIX_CATALOG, "Movies", "", myList);
    expect(movies.length).toBeGreaterThan(0);
    expect(movies.every((m) => m.type === "Movie")).toBe(true);
  });
});

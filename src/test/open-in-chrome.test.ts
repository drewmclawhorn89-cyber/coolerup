import { describe, expect, it } from "vitest";
import { chromeLaunchUrl } from "@/lib/openInChrome";

describe("Chrome opening", () => {
  it("opens Chrome on Android with the original website as fallback", () => {
    expect(chromeLaunchUrl("https://www.google.com/search?q=cats", "Android")).toBe("intent://www.google.com/search?q=cats#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=https%3A%2F%2Fwww.google.com%2Fsearch%3Fq%3Dcats;end");
  });
  it("uses Chrome's secure iPhone URL scheme", () => {
    expect(chromeLaunchUrl("https://www.google.com/search?q=cats", "iPhone")).toBe("googlechromes://www.google.com/search?q=cats");
  });
  it("opens a normal external website on desktop", () => {
    expect(chromeLaunchUrl("https://www.wikipedia.org/", "Windows")).toBe("https://www.wikipedia.org/");
  });
  it("refuses unsafe addresses and arbitrary intents", () => {
    expect(chromeLaunchUrl("javascript:alert(1)", "Android")).toBeNull();
    expect(chromeLaunchUrl("https://pornhub.com/", "iPhone")).toBeNull();
    expect(chromeLaunchUrl("http://127.0.0.1/", "Windows")).toBeNull();
  });
  it("prevents website fragments from changing the selected Android app", () => {
    const href = chromeLaunchUrl("https://example.com/#Intent;package=other.app;end", "Android");
    expect(href?.split("#Intent;")).toHaveLength(2);
    expect(href).toContain("%23Intent%3Bpackage=other.app%3Bend#Intent;scheme=https;package=com.android.chrome;");
  });
});
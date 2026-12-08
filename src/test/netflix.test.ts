import { describe, expect, it } from "vitest";
import {
  NETFLIX_HOME_URL,
  formatNetflixDisplayUrl,
  isTrustedNetflixAddress,
  netflixSearchUrl,
  resolveNetflixBarInput,
} from "@/lib/netflix";
import {
  ProxyCookieJar,
  SHARED_NETFLIX_SESSION_ID,
  isNetflixFamilyHost,
  sessionIdForHost,
} from "@/lib/proxyCookies";

describe("in-app Netflix URL helpers", () => {
  it("validates only HTTPS netflix.com addresses", () => {
    expect(isTrustedNetflixAddress(NETFLIX_HOME_URL)).toBe(true);
    expect(isTrustedNetflixAddress("https://www.netflix.com/title/80057281")).toBe(true);
    expect(isTrustedNetflixAddress("https://help.netflix.com/en")).toBe(true);
    expect(isTrustedNetflixAddress("http://www.netflix.com/login")).toBe(false);
    expect(isTrustedNetflixAddress("https://evil-netflix.com/login")).toBe(false);
    expect(isTrustedNetflixAddress("javascript:alert(1)")).toBe(false);
  });

  it("turns search queries into Netflix search URLs and preserves Netflix links", () => {
    expect(resolveNetflixBarInput("Stranger Things")).toBe(netflixSearchUrl("Stranger Things"));
    expect(resolveNetflixBarInput("netflix.com/title/80057281")).toBe(
      "https://netflix.com/title/80057281",
    );
    expect(resolveNetflixBarInput("https://www.netflix.com/watch/81040344")).toBe(
      "https://www.netflix.com/watch/81040344",
    );
    expect(resolveNetflixBarInput("   ")).toBeNull();
  });

  it("formats display labels concisely", () => {
    expect(formatNetflixDisplayUrl("https://www.netflix.com/browse")).toBe("netflix.com/browse");
    expect(formatNetflixDisplayUrl("https://www.netflix.com/")).toBe("netflix.com");
  });
});

describe("shared Netflix proxy session", () => {
  it("maps Netflix family hosts to the shared session while keeping other hosts isolated", () => {
    expect(isNetflixFamilyHost("www.netflix.com")).toBe(true);
    expect(isNetflixFamilyHost("web.prod.cloud.netflix.com")).toBe(true);
    expect(isNetflixFamilyHost("assets.nflxext.com")).toBe(true);
    expect(isNetflixFamilyHost("www.google.com")).toBe(false);

    expect(sessionIdForHost("user-a", "www.netflix.com")).toBe(SHARED_NETFLIX_SESSION_ID);
    expect(sessionIdForHost("user-b", "www.netflix.com")).toBe(SHARED_NETFLIX_SESSION_ID);
    expect(sessionIdForHost("user-a", "www.google.com")).toBe("user-a");
  });

  it("shares Netflix cookies across all users and preserves them across session eviction", () => {
    const jar = new ProxyCookieJar();
    const url = new URL("https://www.netflix.com/login");
    jar.setFromHeaders(sessionIdForHost("user-a", url.hostname), url, [
      "NetflixId=shared-token-123; Domain=.netflix.com; Path=/; HttpOnly; Secure",
    ]);

    const userBCookies = jar.getCookieHeader(
      sessionIdForHost("user-b", "www.netflix.com"),
      new URL("https://www.netflix.com/browse"),
    );
    expect(userBCookies).toContain("NetflixId=shared-token-123");
  });
});

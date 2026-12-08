/**
 * Pure URL & navigation helpers for Coolerup's dedicated in-app Netflix tab.
 */

export const NETFLIX_HOME_URL = "https://www.netflix.com/browse";
export const NETFLIX_LOGIN_URL = "https://www.netflix.com/login";
export const NETFLIX_MY_LIST_URL = "https://www.netflix.com/browse/my-list";

export function netflixSearchUrl(query: string): string {
  return `https://www.netflix.com/search?q=${encodeURIComponent(query.trim())}`;
}

/** Only real HTTPS Netflix URLs may drive the in-app Netflix address bar. */
export function isTrustedNetflixAddress(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return host === "netflix.com" || host.endsWith(".netflix.com");
  } catch {
    return false;
  }
}

/**
 * Turns a search box entry into a Netflix destination URL:
 * - A Netflix link (with or without protocol) opens directly on Netflix.
 * - Any other text searches Netflix.
 */
export function resolveNetflixBarInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const looksLikeNetflixUrl = /^(https?:\/\/)?([a-z0-9-]+\.)*netflix\.com(\/|$)/i.test(trimmed);
  if (looksLikeNetflixUrl) {
    try {
      const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
      const parsed = new URL(withProto);
      parsed.protocol = "https:";
      return isTrustedNetflixAddress(parsed.href) ? parsed.href : null;
    } catch {
      return null;
    }
  }

  return netflixSearchUrl(trimmed);
}

/** Clean short label for the Netflix search bar placeholder. */
export function formatNetflixDisplayUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./i, "");
    const path = parsed.pathname === "/" ? "" : parsed.pathname;
    const label = `${host}${path}`;
    return label.length > 42 ? `${label.slice(0, 41)}…` : label;
  } catch {
    return "netflix.com";
  }
}

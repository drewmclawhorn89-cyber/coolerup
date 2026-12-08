export type BrowserNavigation = { entries: string[]; index: number };

/** Google home/search addresses are rendered locally, not in an unreliable frame. */
export function browserSearchQuery(url: string): string | null {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, "");
    if (host !== "google.com" && host !== "google.co.uk") return null;
    if (parsed.pathname === "/" || parsed.pathname === "/webhp") return "";
    if (parsed.pathname === "/search" && !parsed.searchParams.has("tbm")) {
      return parsed.searchParams.get("q")?.trim() ?? "";
    }
    return null;
  } catch {
    return null;
  }
}

export function appendBrowserAddress(nav: BrowserNavigation, url: string): BrowserNavigation {
  if (nav.entries[nav.index] === url) return nav;
  const entries = [...nav.entries.slice(0, nav.index + 1), url];
  return { entries, index: entries.length - 1 };
}
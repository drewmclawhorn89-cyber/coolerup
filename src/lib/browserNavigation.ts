export type BrowserNavigation = { entries: string[]; index: number };

export function appendBrowserAddress(nav: BrowserNavigation, url: string): BrowserNavigation {
  if (nav.entries[nav.index] === url) return nav;
  const entries = [...nav.entries.slice(0, nav.index + 1), url];
  return { entries, index: entries.length - 1 };
}
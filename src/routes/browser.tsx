import { createFileRoute, Outlet } from "@tanstack/react-router";

/**
 * Layout for everything under /browser.
 *
 * `browser.tsx` is the parent route for `browser.index.tsx` (/browser),
 * `browser.history.tsx` (/browser/history) and `browser.bookmarks.tsx`
 * (/browser/bookmarks), so it must render an <Outlet />.
 */
export const Route = createFileRoute("/browser")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: "Web browser \u2014 Coolerup" },
      { name: "description", content: "Browse the web with Coolerup." },
      { property: "og:title", content: "Web browser \\u2014 Coolerup" },
      { property: "og:description", content: "Browse the web with Coolerup." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: BrowserLayout,
});

function BrowserLayout() {
  return <Outlet />;
}

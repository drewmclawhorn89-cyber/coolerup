import { createFileRoute } from "@tanstack/react-router";
import { ChromeBrowser } from "@/components/ChromeBrowser";

export const Route = createFileRoute("/browser/")({
  staticData: { sitemap: true },
  validateSearch: (search: Record<string, unknown>) => {
    const out: { q?: string; url?: string } = {};
    if (typeof search["q"] === "string" && search["q"].trim()) out.q = search["q"];
    if (typeof search["url"] === "string" && search["url"]) out.url = search["url"];
    return out;
  },
  head: () => ({
    meta: [
      { title: "Coolerup Browser — Search and Browse the Web" },
      {
        name: "description",
        content: "Open searches and websites in Chrome or your regular browser from Coolerup.",
      },
      { property: "og:title", content: "Coolerup Browser — Search and Browse the Web" },
      {
        property: "og:description",
        content: "Open searches and websites in Chrome or your regular browser from Coolerup.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
    links: [{ rel: "canonical", href: "https://coolerloop.app/browser" }],
  }),
  component: ChromeBrowser,
});

import { createFileRoute } from "@tanstack/react-router";
import { CoolerupBrowser } from "@/components/CoolerupBrowser";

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
        content: "Search the web, open websites, and save favorites inside Coolerup Browser.",
      },
      { property: "og:title", content: "Coolerup Browser — Search and Browse the Web" },
      {
        property: "og:description",
        content: "Search the web, open websites, and save favorites inside Coolerup Browser.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
    links: [{ rel: "canonical", href: "https://coolerloop.app/browser" }],
  }),
  component: CoolerupBrowser,
});

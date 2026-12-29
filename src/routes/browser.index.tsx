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
      { title: "Google — Coolerup Browser" },
      {
        name: "description",
        content: "Search with Google and browse the web directly inside Coolerup.",
      },
      { property: "og:title", content: "Google — Coolerup Browser" },
      {
        property: "og:description",
        content: "Search with Google and browse the web directly inside Coolerup.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
    links: [{ rel: "canonical", href: "https://coolerup.lovable.app/browser" }],
  }),
  component: CoolerupBrowser,
});

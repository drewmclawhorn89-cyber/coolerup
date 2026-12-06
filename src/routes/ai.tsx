import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/ai")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: "Coolerup AI — Coolerup" },
      { name: "robots", content: "noindex" },
      { name: "description", content: "Chat and call with Coolerup AI." },
      { property: "og:title", content: "Coolerup AI \u2014 Coolerup" },
      { property: "og:description", content: "Chat and call with Coolerup AI." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: () => <Outlet />,
});

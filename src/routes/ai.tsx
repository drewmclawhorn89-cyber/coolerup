import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/ai")({
  staticData: { sitemap: false },
  head: () => ({ meta: [{ title: "Coolerup AI — Coolerup" }, { name: "robots", content: "noindex" }] }),
  component: () => <Outlet />,
});

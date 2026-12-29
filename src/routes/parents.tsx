import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { ParentDashboard } from "@/components/ParentDashboard";

export const Route = createFileRoute("/parents")({
  staticData: { sitemap: true },
  head: () => ({
    meta: [
      { title: "Parent Controls — Coolerup Kids" },
      {
        name: "description",
        content: "Manage Coolerup Kids age group, time limits, and watch history.",
      },
      { property: "og:title", content: "Parent Controls \u2014 Coolerup Kids" },
      {
        property: "og:description",
        content: "Manage Coolerup Kids age group, time limits, and watch history.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
    links: [{ rel: "canonical", href: "https://coolerup.lovable.app/parents" }],
  }),
  component: ParentsRoutePage,
});

function ParentsRoutePage() {
  return (
    <div className="min-h-dvh w-full bg-background px-4 pb-[calc(2.5rem+env(safe-area-inset-bottom))] pt-[calc(1.5rem+env(safe-area-inset-top))] text-white">
      <div className="mx-auto max-w-3xl space-y-5">
        <div className="flex items-center gap-3">
          <Link to="/" aria-label="Back to home" className="text-white">
            <ArrowLeft className="h-5 w-5" />
          </Link>
          <h1 className="font-display text-2xl font-bold text-white">Parent Controls</h1>
        </div>
        <ParentDashboard />
      </div>
    </div>
  );
}

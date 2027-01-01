import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Settings } from "lucide-react";
import { AppCustomizationStudio } from "@/components/AppCustomizationStudio";

export const Route = createFileRoute("/customize")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: "Customize App & Tabs — Coolerup" },
      {
        name: "description",
        content:
          "Customize Coolerup's tab positions, navigation order, colors, fonts, corners, and video player layout.",
      },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: CustomizePage,
});

function CustomizePage() {
  return (
    <div className="min-h-dvh bg-background pb-[calc(3rem+env(safe-area-inset-bottom))] text-foreground">
      <header className="sticky top-0 z-20 border-b border-white/10 bg-background/90 backdrop-blur">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 pb-3 pt-[calc(env(safe-area-inset-top)+0.75rem)] sm:px-6">
          <div className="flex items-center gap-3">
            <Link
              to="/"
              aria-label="Back to Feed"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/15 bg-white/5 text-white transition hover:bg-white/15"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>
            <div>
              <h1 className="font-display text-xl leading-tight sm:text-2xl">
                Customize App &amp; Tabs
              </h1>
              <p className="text-xs text-muted-foreground">
                Move tabs anywhere, reorder navigation, and style every pixel
              </p>
            </div>
          </div>

          <Link
            to="/settings"
            className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-white/15"
          >
            <Settings className="h-3.5 w-3.5" />
            Settings
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 pt-5 sm:px-6">
        <AppCustomizationStudio />
      </main>
    </div>
  );
}

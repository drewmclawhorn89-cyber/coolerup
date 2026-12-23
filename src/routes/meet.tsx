import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Video } from "lucide-react";
import { GoogleMeetWorkspace } from "@/components/GoogleMeetWorkspace";
import { publicUrl } from "@/lib/siteIdentity";

export const Route = createFileRoute("/meet")({
  staticData: { sitemap: true },
  head: () => ({
    meta: [
      { title: "Google Meet — Coolerup" },
      {
        name: "description",
        content:
          "Start Google Meet video rooms, copy invite links, and review conference activity directly inside Coolerup.",
      },
      { property: "og:title", content: "Google Meet — Coolerup" },
      {
        property: "og:description",
        content:
          "Start Google Meet video rooms, copy invite links, and review conference activity directly inside Coolerup.",
      },
      { property: "og:type", content: "website" },
      { property: "og:url", content: publicUrl("/meet") },
      { name: "twitter:card", content: "summary" },
      { name: "twitter:title", content: "Google Meet — Coolerup" },
    ],
    links: [{ rel: "canonical", href: publicUrl("/meet") }],
  }),
  component: MeetPage,
});

function MeetPage() {
  return (
    <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain bg-background pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] text-white">
      <div className="mx-auto w-full max-w-3xl px-4 pt-5">
        <header className="mb-6 flex items-center justify-between gap-3 border-b border-white/10 pb-4">
          <div className="flex items-center gap-3">
            <Link
              to="/"
              aria-label="Back to Coolerup"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-white/80 transition hover:bg-white/[0.1] hover:text-white"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>
            <div>
              <h1 className="flex items-center gap-2 font-display text-xl font-bold tracking-tight text-foreground sm:text-2xl">
                <Video className="h-5 w-5 text-primary" />
                <span>Google Meet</span>
              </h1>
              <p className="text-xs text-muted-foreground">
                Video rooms, access controls, and conference history
              </p>
            </div>
          </div>
        </header>

        <GoogleMeetWorkspace />
      </div>
    </div>
  );
}

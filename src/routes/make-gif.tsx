import { useEffect, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Loader2 } from "lucide-react";
import { EditGifStudio } from "@/components/EditGifStudio";
import { MakeGif } from "@/components/MakeGif";
import { getGifById, type GifRow } from "@/lib/gif";

export const Route = createFileRoute("/make-gif")({
  staticData: { sitemap: false },
  validateSearch: (search: Record<string, unknown>) => ({
    edit: typeof search["edit"] === "string" ? search["edit"] : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Make a GIF — Coolerup" },
      {
        name: "description",
        content:
          "Turn your own videos into 3-second GIFs with text, stickers, speed and square crop — then use them in comments, LIVE chat and DMs.",
      },
      { property: "og:title", content: "Make a GIF — Coolerup" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      {
        property: "og:description",
        content:
          "Turn your own videos into 3-second GIFs with text, stickers, speed and square crop \u2014 then use them in comments, LIVE chat and DMs.",
      },
    ],
  }),
  component: MakeGifPage,
});

function MakeGifPage() {
  const navigate = useNavigate();
  const { edit } = Route.useSearch();
  const [targetGif, setTargetGif] = useState<GifRow | null>(null);
  const [loadingEdit, setLoadingEdit] = useState(Boolean(edit));

  useEffect(() => {
    if (!edit) {
      setTargetGif(null);
      setLoadingEdit(false);
      return;
    }
    let alive = true;
    setLoadingEdit(true);
    void getGifById(edit)
      .then((row) => {
        if (alive) setTargetGif(row);
      })
      .finally(() => {
        if (alive) setLoadingEdit(false);
      });
    return () => {
      alive = false;
    };
  }, [edit]);

  return (
    <main className="mx-auto min-h-dvh w-full max-w-lg px-4 pb-24 pt-[calc(env(safe-area-inset-top)+1rem)]">
      <div className="mb-3 flex items-center gap-2">
        <button
          type="button"
          onClick={() => navigate({ to: "/" })}
          aria-label="Back"
          className="rounded-full p-2 hover:bg-secondary"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div>
          <h1 className="text-lg font-extrabold">{targetGif ? "Edit GIF" : "Make a GIF"}</h1>
          <p className="text-xs text-muted-foreground">
            {targetGif
              ? "Trim frames, add text & stickers, rotate, filter, or rename"
              : "Your own videos · 0.5–3s · max 5 MB · made for comments, LIVE and DMs"}
          </p>
        </div>
      </div>
      <div className="flex max-h-[calc(100dvh-9rem)] flex-col overflow-hidden rounded-2xl border bg-card">
        {loadingEdit ? (
          <div className="flex h-64 items-center justify-center">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : targetGif ? (
          <EditGifStudio
            gif={targetGif}
            expand
            onSaved={() => void navigate({ to: "/make-gif", search: { edit: undefined } })}
            onClose={() => void navigate({ to: "/make-gif", search: { edit: undefined } })}
          />
        ) : (
          <MakeGif onClose={() => navigate({ to: "/" })} className="border-t-0" expand />
        )}
      </div>
    </main>
  );
}

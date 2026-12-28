import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowLeft, HardDrive, Play, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { addLocalVideo, listLocalVideos, removeLocalVideo, type LocalVideo } from "@/lib/localVideos";

export const Route = createFileRoute("/local")({
  staticData: { sitemap: false },
  head: () => ({ meta: [
    { title: "Local mode — Coolerup" },
    { name: "description", content: "Watch videos from your device while Coolerup's online service is unavailable." },
    { property: "og:title", content: "Local mode — Coolerup" },
    { property: "og:description", content: "A separate device-only video player. Nothing is uploaded." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
    { name: "robots", content: "noindex, nofollow" },
  ] }),
  component: LocalPage,
});

function LocalPage() {
  const [items, setItems] = useState<LocalVideo[]>([]);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<LocalVideo | null>(null);
  const [url, setUrl] = useState("");

  useEffect(() => {
    let active = true;
    void listLocalVideos().then((rows) => { if (active) setItems(rows); })
      .catch((e: unknown) => { if (active) setError(e instanceof Error ? e.message : "Couldn't open device storage."); })
      .finally(() => { if (active) setReady(true); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!selected) { setUrl(""); return; }
    const next = URL.createObjectURL(selected.blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [selected]);

  async function importFiles(files: File[]) {
    setBusy(true); setError("");
    try {
      for (const file of files) await addLocalVideo(file);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't add this video.");
    } finally {
      try { setItems(await listLocalVideos()); } catch { setError("Couldn't read device storage."); }
      setBusy(false);
    }
  }

  async function remove(item: LocalVideo) {
    if (!window.confirm(`Remove ${item.name} from local mode? The original file will not be deleted.`)) return;
    setBusy(true); setError("");
    try {
      await removeLocalVideo(item.id);
      setItems((rows) => rows.filter((row) => row.id !== item.id));
      if (selected?.id === item.id) setSelected(null);
    } catch (e) { setError(e instanceof Error ? e.message : "Couldn't remove this video."); }
    finally { setBusy(false); }
  }

  return (
    <main className="min-h-dvh bg-background text-foreground px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))]">
      <div className="mx-auto max-w-3xl space-y-6">
        <Link to="/" className="inline-flex items-center gap-2 text-sm text-muted-foreground"><ArrowLeft className="size-4" /> Return to online app</Link>
        <header className="space-y-2">
          <div className="flex items-center gap-2"><HardDrive className="size-6 shrink-0" /><h1 className="text-2xl font-semibold">Local mode</h1></div>
          <p className="text-sm text-muted-foreground">Watch videos from this device while Lovable Cloud is paused. No sign-in needed. Nothing is uploaded.</p>
        </header>
        <section className="rounded-2xl border bg-card p-4 space-y-3" aria-label="Add device videos">
          <label htmlFor="local-video-files" className="block font-semibold">Add videos from your device</label>
          <input id="local-video-files" type="file" accept="video/*,.mp4,.mov,.webm,.m4v" multiple disabled={!ready || busy} className="block w-full min-w-0 text-sm file:mr-3 file:rounded-lg file:border file:border-input file:bg-background file:px-3 file:py-2 file:text-foreground" onChange={(event) => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = "";
            if (files.length) void importFiles(files);
          }} />
          <p className="text-xs text-muted-foreground">Saved only in this browser on this device. Clearing browser data removes this library. Videos do not sync or become posts.</p>
          {busy && <p role="status" className="text-sm">Updating local library…</p>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </section>
        {selected && url && <section aria-label="Local video player" className="rounded-2xl border bg-card p-3 space-y-3">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3"><h2 className="truncate font-semibold">{selected.name}</h2><Button variant="outline" onClick={() => setSelected(null)}>Close player</Button></div>
          <video key={url} src={url} controls playsInline preload="metadata" aria-label={selected.name} className="w-full max-h-[60dvh] rounded-xl bg-background" onError={() => setError("This browser can't play this video format. Try an MP4 video.")} />
        </section>}
        <section aria-label="Local library" className="space-y-3">
          <h2 className="font-semibold">On this device · {items.length}</h2>
          {!ready ? <p role="status">Opening device library…</p> : items.length === 0 ? <p className="text-sm text-muted-foreground">No local videos yet. Choose a video above to get started.</p> : items.map((item) => (
            <div key={item.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-xl border bg-card p-3">
              <div className="min-w-0"><p className="truncate text-sm font-medium">{item.name}</p><p className="text-xs text-muted-foreground">{(item.blob.size / 1024 / 1024).toFixed(1)} MB · Device only</p></div>
              <div className="flex gap-2"><Button variant="outline" size="icon" aria-label={`Play ${item.name}`} onClick={() => { setError(""); setSelected(item); }}><Play className="size-4" /></Button><Button variant="outline" size="icon" disabled={busy} aria-label={`Remove ${item.name}`} onClick={() => void remove(item)}><Trash2 className="size-4" /></Button></div>
            </div>
          ))}
        </section>
        <p className="text-sm text-muted-foreground">Online videos, accounts, messages, payments and AI are unavailable here. Return to the online app when Lovable Cloud is awake. Local videos are not automatically uploaded.</p>
      </div>
    </main>
  );
}
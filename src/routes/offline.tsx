import { parseCaption, type Video } from "@/lib/loop";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Download, Lock, Trash2, ArrowLeft, Play, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  formatBytes,
  getSaved,
  listSaved,
  listSavedFullVideos,
  onOfflineChange,
  removeOffline,
  removeFullVideoOffline,
  type SavedFullVideo,
} from "@/lib/offline";
import { useAuth } from "@/hooks/useAuth";
import { offlinePlan, useOfflineUnlocked } from "@/lib/subscriptions";
import { toast } from "sonner";
import { DownloadingOverlay } from "@/components/DownloadingOverlay";
import {
  prepareWatermarkedFile,
  resolveSavedExternalWatermark,
  saveFileToDisk,
  watermarkCause,
} from "@/lib/watermark";

export const Route = createFileRoute("/offline")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: "Offline videos — Coolerup" },
      { name: "description", content: "Your saved videos for offline viewing on Coolerup." },
      { property: "og:title", content: "Offline videos \u2014 Coolerup" },
      { property: "og:description", content: "Your saved videos for offline viewing on Coolerup." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex, follow" },
    ],
  }),
  component: OfflinePage,
});

type FeedItem = { id: string; video: Video; size: number };

function OfflinePage() {
  const auth = useAuth();
  const unlocked = useOfflineUnlocked(auth.handle);
  const [items, setItems] = useState<FeedItem[] | null>(null);
  const [fullItems, setFullItems] = useState<SavedFullVideo[] | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [playing, setPlaying] = useState<{ url: string; title: string } | null>(null);

  useEffect(() => {
    let mounted = true;
    const refresh = async () => {
      try {
        const [saved, savedFull] = await Promise.all([listSaved(), listSavedFullVideos()]);
        if (!mounted) return;
        setItems(saved.map((s) => ({ id: s.id, video: s.video, size: s.size })));
        setFullItems(savedFull);
      } catch (e) {
        console.error(e);
        if (!mounted) return;
        setItems([]);
        setFullItems([]);
      }
    };
    void refresh();
    const off = onOfflineChange(refresh);
    return () => {
      mounted = false;
      off();
    };
  }, []);

  useEffect(
    () => () => {
      if (playing?.url) URL.revokeObjectURL(playing.url);
    },
    [playing?.url],
  );

  const handleView = async (id: string) => {
    try {
      const saved = await getSaved(id);
      if (!saved?.blob) {
        toast.error("Couldn't find saved video");
        return;
      }
      // Play in the in-app player rather than opening the raw blob in a new tab
      // — a blob tab exposes the browser's own "save video" button, which would
      // hand out a copy without the watermark.
      const url = URL.createObjectURL(saved.blob);
      setPlaying({
        url,
        title: parseCaption(saved.video?.caption ?? "").text || `@${saved.video?.username ?? ""}`,
      });
    } catch (e) {
      console.error(e);
      toast.error("Couldn't open saved video");
    }
  };

  const handleDownload = async (id: string) => {
    if (downloading) return;
    setDownloading(true);
    try {
      const saved = await getSaved(id);
      if (!saved?.blob) {
        setDownloading(false);
        toast.error("Couldn't download. Try again.");
        return;
      }
      // Coolerup's moving watermark applies to other creators' unwatermarked videos;
      // owner downloads and already-watermarked external uploads stay untouched.
      const file = await prepareWatermarkedFile({
        blob: saved.blob,
        username: saved.video?.username,
        filename: `coolerup-${id}.mp4`,
        hasExternalWatermark: saved.video ? resolveSavedExternalWatermark(saved.video) : undefined,
        originalSource: saved.video?.original_source,
        videoUrl: saved.video?.video_url,
        sourceUrl: saved.video?.source_url,
        sourceProvider: saved.video?.source_provider,
        isTiktok: saved.video?.is_tiktok,
        tiktokId: saved.video?.tiktok_id,
        ownerUserId: saved.video?.user_id,
        viewerUserId: auth.user?.id,
        viewerHandle: auth.handle,
      });
      saveFileToDisk(file);
      setDownloading(false);
      toast.success("Saved to camera roll", { duration: 2000 });
    } catch (e) {
      console.error("Download failed:", watermarkCause(e) || e);
      setDownloading(false);
      toast.error("Couldn't download. Try again.");
    } finally {
      setDownloading(false);
    }
  };

  const handleRemove = async (id: string) => {
    setRemovingId(id);
    try {
      await removeOffline(id);
      setItems((cur) => (cur ?? []).filter((item) => item.id !== id));
      toast.success("Removed from offline");
    } catch (e) {
      console.error(e);
      toast.error("Couldn't remove saved video");
    } finally {
      setRemovingId(null);
    }
  };

  const handleFullView = async (item: SavedFullVideo) => {
    try {
      const url = URL.createObjectURL(item.blob);
      setPlaying({ url, title: item.video.title });
    } catch (e) {
      console.error(e);
      toast.error("Couldn't open saved video");
    }
  };

  const handleFullDownload = async (item: SavedFullVideo) => {
    if (downloading) return;
    setDownloading(true);
    try {
      // Coolerup's moving watermark applies to other creators' unwatermarked videos;
      // owner downloads and already-watermarked external uploads stay untouched.
      const file = await prepareWatermarkedFile({
        blob: item.blob,
        username: item.video?.username,
        filename: `coolerup-${item.id}.mp4`,
        hasExternalWatermark: item.video ? resolveSavedExternalWatermark(item.video) : undefined,
        originalSource: item.video?.original_source,
        videoUrl: item.video?.video_url,
        sourceProvider: item.video?.source_provider,
        isTiktok: item.video?.is_tiktok,
        tiktokId: item.video?.tiktok_id,
        isYoutube: item.video?.is_youtube,
        ownerUserId: item.video?.user_id,
        viewerUserId: auth.user?.id,
        viewerHandle: auth.handle,
      });
      saveFileToDisk(file);
      setDownloading(false);
      toast.success("Saved to camera roll", { duration: 2000 });
    } catch (e) {
      console.error("Download failed:", watermarkCause(e) || e);
      setDownloading(false);
      toast.error("Couldn't download. Try again.");
    } finally {
      setDownloading(false);
    }
  };

  const handleFullRemove = async (id: string) => {
    setRemovingId(id);
    try {
      await removeFullVideoOffline(id);
      setFullItems((cur) => (cur ?? []).filter((item) => item.id !== id));
      toast.success("Removed from offline");
    } catch (e) {
      console.error(e);
      toast.error("Couldn't remove saved video");
    } finally {
      setRemovingId(null);
    }
  };

  if (!unlocked) {
    const plan = offlinePlan();
    return (
      <div className="mx-auto max-w-xl space-y-6 px-4 pb-10 pt-6">
        <div className="flex items-center gap-3">
          <Link
            to="/settings"
            aria-label="Back to settings"
            className="text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-5 w-5" />
          </Link>
          <h1 className="font-display text-2xl">Offline videos</h1>
        </div>
        <div className="rounded-2xl border bg-card p-6 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-muted">
            <Lock className="h-6 w-6 text-muted-foreground" />
          </div>
          <h2 className="mt-3 font-semibold">Offline Mode requires {plan.label}</h2>
          <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
            {`Offline Mode is free with ${plan.label} (${plan.requiredFollowers} followers), Pro (200 followers), and VIP (300 followers).`}
          </p>
          <Link
            to="/"
            search={{ tab: "subscriptions" }}
            className="mt-4 inline-flex rounded-md bg-black px-4 py-2 font-medium text-white"
          >
            Unlock {plan.label} — Free ({plan.requiredFollowers} followers)
          </Link>
          <p className="mt-3 text-xs text-muted-foreground">
            {auth.handle
              ? "Already subscribed? Offline mode unlocks as soon as your plan is active."
              : "Sign in first so we can check your plan."}
          </p>
        </div>
      </div>
    );
  }

  const isEmpty = items?.length === 0 && fullItems?.length === 0;

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 pb-10 pt-6">
      <div className="flex items-center gap-3">
        <Link
          to="/settings"
          aria-label="Back to settings"
          className="text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <h1 className="font-display text-2xl">Offline videos</h1>
      </div>

      {playing && (
        <div className="rounded-2xl border bg-card p-4">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="truncate font-semibold">{playing.title}</h2>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setPlaying(null)}
              aria-label="Close offline player"
            >
              <X className="mr-1 h-4 w-4" /> Close
            </Button>
          </div>
          <video
            src={playing.url}
            controls
            autoPlay
            playsInline
            className="max-h-[70vh] w-full rounded-xl bg-black"
          />
        </div>
      )}

      <section className="space-y-3">
        <h2 className="font-semibold">Short videos</h2>
        <div className="rounded-2xl border bg-card p-4">
          {!items || !fullItems ? (
            <div className="text-sm text-muted-foreground">Loading saved videos…</div>
          ) : items.length === 0 ? (
            <div className="text-sm text-muted-foreground">No saved short videos</div>
          ) : (
            <div className="space-y-3">
              {items.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-md border bg-background px-3 py-2"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-12 w-16 items-center justify-center overflow-hidden rounded bg-zinc-800 text-white/60">
                      {/* The videos table has no poster column, so this used to
                          test `item.video.poster_url` and always render nothing.
                          Show a play badge instead of an empty black box. */}
                      <Play className="h-4 w-4" aria-hidden />
                    </div>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">
                        {parseCaption(item.video?.caption ?? "").text || `@${item.video?.username}`}
                      </div>
                      <div className="text-xs text-muted-foreground">{formatBytes(item.size)}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="outline" onClick={() => void handleView(item.id)}>
                      View
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void handleDownload(item.id)}
                    >
                      <Download className="mr-1 h-4 w-4" />
                      Download
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() => void handleRemove(item.id)}
                      disabled={removingId === item.id}
                    >
                      <Trash2 className="mr-1 h-4 w-4" />
                      {removingId === item.id ? "Removing…" : "Remove"}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="font-semibold">Full-length videos</h2>
        <div className="rounded-2xl border bg-card p-4">
          {!fullItems || !items ? (
            <div className="text-sm text-muted-foreground">Loading saved videos…</div>
          ) : fullItems.length === 0 ? (
            <div className="text-sm text-muted-foreground">No saved full-length videos</div>
          ) : (
            <div className="space-y-3">
              {fullItems.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-md border bg-background px-3 py-2"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="h-12 w-16 shrink-0 overflow-hidden rounded bg-zinc-800">
                      {item.video.thumbnail_url ? (
                        <img
                          src={item.video.thumbnail_url}
                          alt=""
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <Play className="m-auto h-5 w-5" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">{item.video.title}</div>
                      <div className="truncate text-xs text-muted-foreground">
                        @{item.video.username} · {formatBytes(item.size)}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="outline" onClick={() => void handleFullView(item)}>
                      View
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void handleFullDownload(item)}
                    >
                      <Download className="mr-1 h-4 w-4" />
                      Download
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() => void handleFullRemove(item.id)}
                      disabled={removingId === item.id}
                    >
                      <Trash2 className="mr-1 h-4 w-4" />
                      {removingId === item.id ? "Removing…" : "Remove"}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
      {isEmpty && (
        <p className="text-center text-sm text-muted-foreground">
          No saved videos yet. Save videos from the feed or Videos tab.
        </p>
      )}
      <DownloadingOverlay open={downloading} />
    </div>
  );
}

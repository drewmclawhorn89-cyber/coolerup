import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Fragment, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Film, Play, Plus, Search, Upload, WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useYouTubeDurations, withYouTubeDurations } from "@/lib/useYouTubeDurations";
import { FullVideoCard } from "@/components/FullVideoCard";
import { FullVideoGridSkeleton } from "@/components/Skeletons";
import { FeedLoadingSpinner } from "@/components/FeedLoadingSpinner";
import { useAuth } from "@/hooks/useAuth";
import { hasAdFreeAccess, useOfflineUnlocked, usePlanEntitlementSync } from "@/lib/subscriptions";
import { FULL_VIDEO_CATEGORIES, listFullVideosPage, type FullVideo } from "@/lib/fullVideos";
import { showMatureVideos } from "@/lib/matureVideos";
import { type Video } from "@/lib/loop";
import {
  MAX_OFFLINE_VIDEOS,
  clearAllDownloads,
  formatStorage,
  getOfflineUsage,
  getSaved,
  getSavedFullVideo,
  listSaved,
  listSavedFullVideos,
  onOfflineChange,
  type OfflineUsage,
} from "@/lib/offline";
import { useIsOnline } from "@/lib/offlineMode";
import { VideoAdBreak } from "@/components/VideoAdBreak";
import { AdTile } from "@/components/AdTile";
import { markPreRoll, recordVideoWatch, resetAdCounter } from "@/lib/adBreaks";
import { isFacebookFullVideo, isYouTubeFullVideo } from "@/lib/creatorVideoAds";

const AddFacebookModal = lazy(() =>
  import("@/components/AddFacebookModal").then((m) => ({ default: m.AddFacebookModal })),
);
const AddYouTubeModal = lazy(() =>
  import("@/components/AddYouTubeModal").then((m) => ({ default: m.AddYouTubeModal })),
);
const EditFullVideoDialog = lazy(() =>
  import("@/components/EditFullVideoDialog").then((m) => ({ default: m.EditFullVideoDialog })),
);
const OfflinePaywallDialog = lazy(() =>
  import("@/components/OfflinePaywallDialog").then((m) => ({ default: m.OfflinePaywallDialog })),
);

/**
 * Load 10 videos at a time and fetch the next 10 when scrolling to the bottom.
 */
const PAGE_SIZE = 10;

export const Route = createFileRoute("/videos")({
  staticData: { sitemap: true },
  head: () => ({
    meta: [
      { title: "Videos — Coolerup" },
      {
        name: "description",
        content: "Watch full-length videos on Coolerup — music, gaming, comedy and more.",
      },
      { property: "og:title", content: "Videos — Coolerup" },
      {
        property: "og:description",
        content: "Watch full-length videos and YouTube picks on Coolerup.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
    links: [{ rel: "canonical", href: "https://coolerloop.app/videos" }],
  }),
  component: VideosPage,
});

function VideosPage() {
  const auth = useAuth();
  // Offline Mode is paid-only: a live, active subscription on any paid tier.
  const offlineUnlocked = useOfflineUnlocked(auth.handle);
  usePlanEntitlementSync(auth.handle);
  const adFree = hasAdFreeAccess(auth.handle);
  const online = useIsOnline();
  const navigate = useNavigate();

  const [activeTab, setActiveTab] = useState<"full" | "shorts">("full");
  const [category, setCategory] = useState<string>("All");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [videos, setVideos] = useState<FullVideo[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [nextOffset, setNextOffset] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [shortVideos, setShortVideos] = useState<FullVideo[]>([]);
  const [shortsLoading, setShortsLoading] = useState(false);
  const [shortsLoadingMore, setShortsLoadingMore] = useState(false);
  const [shortsHasMore, setShortsHasMore] = useState(false);
  const [shortsOffset, setShortsOffset] = useState(0);
  const [shortsError, setShortsError] = useState<string | null>(null);
  const [editing, setEditing] = useState<FullVideo | null>(null);
  const [addingFacebook, setAddingFacebook] = useState(false);
  const [addingYouTube, setAddingYouTube] = useState(false);
  // The video waiting behind an ad break: every 5 videos opened here, one ad
  // has to be watched before the next one plays.
  const [pendingWatch, setPendingWatch] = useState<string | null>(null);
  /** When true the grid shows only videos downloaded for offline viewing. */
  const [offlineOnly, setOfflineOnly] = useState(false);
  const [savedVideos, setSavedVideos] = useState<FullVideo[]>([]);
  const [savedShorts, setSavedShorts] = useState<Video[]>([]);
  const [savedLoading, setSavedLoading] = useState(false);
  /** Local blob URL currently playing from the offline shelf. */
  const [offlinePlaying, setOfflinePlaying] = useState<{ url: string; title: string } | null>(null);
  const [showOfflinePaywall, setShowOfflinePaywall] = useState(false);
  /** Bytes used by downloads, shown as a meter above the offline shelf. */
  const [usage, setUsage] = useState<OfflineUsage | null>(null);
  const [clearing, setClearing] = useState(false);

  /**
   * YouTube picks are stored with the length YouTube told us about; older rows
   * have none, so ask for it once and patch the cards in place. Without this a
   * YouTube card would be the only one in the grid with no duration badge.
   */
  const applyYouTubeDurations = useCallback((durations: Record<string, number>) => {
    setVideos((list) => withYouTubeDurations(list, durations));
    setShortVideos((list) => withYouTubeDurations(list, durations));
    setSavedVideos((list) => withYouTubeDurations(list, durations));
  }, []);
  const allShownFullVideos = useMemo(() => [...videos, ...shortVideos], [videos, shortVideos]);
  useYouTubeDurations(allShownFullVideos, applyYouTubeDurations);

  /** Guards against a stale page landing after the filters changed. */
  const requestRef = useRef(0);
  const shortsRequestRef = useRef(0);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const shortsSentinelRef = useRef<HTMLDivElement | null>(null);

  // Debounce typing so we don't hit the API on every keystroke.
  useEffect(() => {
    const t = window.setTimeout(() => setSearch(searchInput.trim()), 350);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  /** First page of enabled long-form videos for the current filters. */
  const load = useCallback(async () => {
    // The offline shelf is read from IndexedDB, not the network.
    if (offlineOnly || activeTab !== "full") return;
    const token = ++requestRef.current;
    setLoading(true);
    setError(null);
    try {
      const includeMature = showMatureVideos();
      // `viewerId` keeps in-flight uploads visible to their owner only.
      const page = await listFullVideosPage({
        category,
        search,
        limit: PAGE_SIZE,
        offset: 0,
        viewerId: auth.user?.id ?? null,
        lengthFilter: "long",
        includeMature,
      });
      if (token !== requestRef.current) return;
      // Mix the order so the tab feels fresh each visit; search keeps relevance order.
      setVideos(search ? page.videos : shuffle(page.videos));
      setNextOffset(page.nextOffset);
      setHasMore(page.hasMore);
    } catch (err) {
      if (token !== requestRef.current) return;
      setError(err instanceof Error ? err.message : "Could not load videos.");
      setVideos([]);
      setNextOffset(0);
      setHasMore(false);
    } finally {
      if (token === requestRef.current) setLoading(false);
    }
  }, [category, search, auth.user?.id, offlineOnly, activeTab]);

  useEffect(() => {
    void load();
  }, [load]);

  /** First page of enabled short-form videos inside the Full Videos library. */
  const loadShorts = useCallback(async () => {
    if (offlineOnly || activeTab !== "shorts") return;
    const token = ++shortsRequestRef.current;
    setShortsLoading(true);
    setShortsError(null);
    try {
      const includeMature = showMatureVideos();
      const page = await listFullVideosPage({
        category,
        search,
        limit: PAGE_SIZE,
        offset: 0,
        viewerId: auth.user?.id ?? null,
        lengthFilter: "short",
        includeMature,
      });
      if (token !== shortsRequestRef.current) return;
      setShortVideos(search ? page.videos : shuffle(page.videos));
      setShortsOffset(page.nextOffset);
      setShortsHasMore(page.hasMore);
    } catch (err) {
      if (token !== shortsRequestRef.current) return;
      setShortsError(err instanceof Error ? err.message : "Could not load short videos.");
      setShortVideos([]);
      setShortsOffset(0);
      setShortsHasMore(false);
    } finally {
      if (token === shortsRequestRef.current) setShortsLoading(false);
    }
  }, [category, search, auth.user?.id, offlineOnly, activeTab]);

  useEffect(() => {
    void loadShorts();
  }, [loadShorts]);

  /** Read the offline shelf, and keep it fresh as downloads are added/removed. */
  useEffect(() => {
    if (!offlineOnly) return;
    let alive = true;
    const refresh = () => {
      setSavedLoading(true);
      void Promise.all([listSavedFullVideos(), listSaved(), getOfflineUsage()])
        .then(([rows, shorts, nextUsage]) => {
          if (!alive) return;
          setSavedVideos(rows.map((r) => r.video));
          setSavedShorts(shorts.map((r) => r.video));
          setUsage(nextUsage);
        })
        .catch(() => {
          if (alive) {
            setSavedVideos([]);
            setSavedShorts([]);
          }
        })
        .finally(() => {
          if (alive) setSavedLoading(false);
        });
    };
    refresh();
    const off = onOfflineChange(refresh);
    return () => {
      alive = false;
      off();
    };
  }, [offlineOnly]);

  // When the connection drops, land on the Offline shelf so the user sees the
  // videos that still play. Coming back online leaves the tab where it is.
  useEffect(() => {
    if (!online && offlineUnlocked) setOfflineOnly(true);
  }, [online, offlineUnlocked]);

  // Revoke the local blob URL when the player closes or the page unmounts.
  useEffect(
    () => () => {
      if (offlinePlaying?.url) URL.revokeObjectURL(offlinePlaying.url);
    },
    [offlinePlaying?.url],
  );

  /** Play a downloaded full video straight from IndexedDB (no network). */
  const playSavedFull = useCallback(async (video: FullVideo) => {
    const saved = await getSavedFullVideo(video.id);
    if (!saved?.blob) return;
    setOfflinePlaying({ url: URL.createObjectURL(saved.blob), title: video.title });
  }, []);

  /** Play a downloaded feed video straight from IndexedDB (no network). */
  const playSavedShort = useCallback(async (video: Video) => {
    const saved = await getSaved(video.id);
    if (!saved?.blob) return;
    setOfflinePlaying({
      url: URL.createObjectURL(saved.blob),
      title: video.caption || `@${video.username}`,
    });
  }, []);

  /** Wipe every download after a confirm; the shelf refreshes via onOfflineChange. */
  const clearDownloads = useCallback(async () => {
    if (clearing) return;
    if (!window.confirm("Delete all downloaded videos? This frees offline storage.")) return;
    setClearing(true);
    try {
      await clearAllDownloads();
      setUsage(await getOfflineUsage());
    } finally {
      setClearing(false);
    }
  }, [clearing]);

  /** Append the next page of long-form videos. */
  const loadMore = useCallback(async () => {
    if (offlineOnly || activeTab !== "full" || loadingMore || loading || !hasMore) return;
    const token = requestRef.current;
    setLoadingMore(true);
    try {
      const includeMature = showMatureVideos();
      const page = await listFullVideosPage({
        category,
        search,
        limit: PAGE_SIZE,
        offset: nextOffset,
        viewerId: auth.user?.id ?? null,
        lengthFilter: "long",
        includeMature,
      });
      if (token !== requestRef.current) return;
      setVideos((prev) => {
        // Dedupe: a video created between pages would otherwise appear twice.
        const seen = new Set(prev.map((v) => v.id));
        const fresh = page.videos.filter((v) => !seen.has(v.id));
        return [...prev, ...(search ? fresh : shuffle(fresh))];
      });
      setNextOffset(page.nextOffset);
      setHasMore(page.hasMore);
    } catch {
      // Leave `hasMore` alone so scrolling again retries.
    } finally {
      if (token === requestRef.current) setLoadingMore(false);
    }
  }, [
    offlineOnly,
    activeTab,
    loadingMore,
    loading,
    hasMore,
    nextOffset,
    category,
    search,
    auth.user?.id,
  ]);

  /** Append the next page of short-form videos inside Full Videos. */
  const loadMoreShorts = useCallback(async () => {
    if (
      offlineOnly ||
      activeTab !== "shorts" ||
      shortsLoadingMore ||
      shortsLoading ||
      !shortsHasMore
    ) {
      return;
    }
    const token = shortsRequestRef.current;
    setShortsLoadingMore(true);
    try {
      const includeMature = showMatureVideos();
      const page = await listFullVideosPage({
        category,
        search,
        limit: PAGE_SIZE,
        offset: shortsOffset,
        viewerId: auth.user?.id ?? null,
        lengthFilter: "short",
        includeMature,
      });
      if (token !== shortsRequestRef.current) return;
      setShortVideos((prev) => {
        const seen = new Set(prev.map((v) => v.id));
        const fresh = page.videos.filter((v) => !seen.has(v.id));
        return [...prev, ...(search ? fresh : shuffle(fresh))];
      });
      setShortsOffset(page.nextOffset);
      setShortsHasMore(page.hasMore);
    } catch {
      // Leave `shortsHasMore` alone so scrolling again retries.
    } finally {
      if (token === shortsRequestRef.current) setShortsLoadingMore(false);
    }
  }, [
    offlineOnly,
    activeTab,
    shortsLoadingMore,
    shortsLoading,
    shortsHasMore,
    shortsOffset,
    category,
    search,
    auth.user?.id,
  ]);

  /**
   * Fetch the next page as the sentinel scrolls into view, so the grid grows
   * as you scroll instead of downloading everything up front.
   */
  useEffect(() => {
    const node = sentinelRef.current;
    if (
      !node ||
      !hasMore ||
      offlineOnly ||
      activeTab !== "full" ||
      typeof IntersectionObserver === "undefined"
    ) {
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void loadMore();
      },
      // Start loading a bit before the sentinel is actually visible.
      { rootMargin: "600px 0px" },
    );
    io.observe(node);
    return () => io.disconnect();
  }, [hasMore, loadMore, offlineOnly, activeTab]);

  useEffect(() => {
    const node = shortsSentinelRef.current;
    if (
      !node ||
      !shortsHasMore ||
      offlineOnly ||
      activeTab !== "shorts" ||
      typeof IntersectionObserver === "undefined"
    ) {
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void loadMoreShorts();
      },
      { rootMargin: "600px 0px" },
    );
    io.observe(node);
    return () => io.disconnect();
  }, [shortsHasMore, loadMoreShorts, offlineOnly, activeTab]);

  const startUpload = () => {
    if (!auth.user) {
      void auth.signIn();
      return;
    }
    void navigate({ to: "/upload-full" });
  };

  const handleCardWatchCapture = (e: React.MouseEvent<HTMLDivElement>, list: FullVideo[]) => {
    // Count the video being opened; on every 5th one, stop the
    // navigation before the card's link can run and make the ad play
    // first. Capture phase matters: the link decides to navigate in its
    // own handler, so this has to speak before it does.
    const anchor = (e.target as HTMLElement)?.closest?.(
      "a[href*='/watch/']",
    ) as HTMLAnchorElement | null;
    if (!anchor) return;
    const rawId = (anchor.getAttribute("href") ?? "").split("/watch/")[1];
    if (!rawId) return;
    const id = decodeURIComponent(rawId);
    const clickedVideo = list.find((v) => v.id === id || v.id === rawId);
    if (
      anchor.dataset["youtube"] === "1" ||
      anchor.dataset["facebook"] === "1" ||
      isYouTubeFullVideo(clickedVideo) ||
      isFacebookFullVideo(clickedVideo)
    ) {
      return;
    }
    // Free accounts see YouTube-style ads on Coolerup-posted videos here.
    // Plus and higher, including free trials, skip the pre-roll and every-5 break.
    if (!adFree) {
      markPreRoll(id);
      if (recordVideoWatch()) {
        e.preventDefault();
        setPendingWatch(id);
      }
    }
  };

  return (
    <div className="min-h-dvh w-full bg-background pb-[calc(6rem+env(safe-area-inset-bottom))]">
      <header className="sticky top-0 z-20 border-b border-white/10 bg-background/95 pt-[env(safe-area-inset-top)] backdrop-blur-md">
        <div className="mx-auto w-full max-w-6xl px-4">
          <div className="flex flex-wrap items-center justify-between gap-2 py-3">
            <div className="flex items-center gap-2.5">
              <Link
                to="/"
                aria-label="Back to feed"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/[0.06] text-white transition hover:bg-white/15"
              >
                <ArrowLeft className="h-5 w-5" />
              </Link>
              <h1 className="font-display text-xl tracking-tight text-white">Videos</h1>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                className="h-9 rounded-full border-white/15 bg-white/[0.04] px-3.5 text-xs font-semibold text-white hover:bg-white/10"
                onClick={() => {
                  if (!auth.user) {
                    void auth.signIn();
                    return;
                  }
                  setAddingFacebook(true);
                }}
              >
                <Plus className="h-3.5 w-3.5" /> Add Facebook
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-9 rounded-full border-white/15 bg-white/[0.04] px-3.5 text-xs font-semibold text-white hover:bg-white/10"
                onClick={() => {
                  if (!auth.user) {
                    void auth.signIn();
                    return;
                  }
                  setAddingYouTube(true);
                }}
              >
                <Plus className="h-3.5 w-3.5" /> Add YouTube
              </Button>
              <button
                type="button"
                onClick={startUpload}
                aria-label="Upload a video"
                className="flex h-9 shrink-0 items-center gap-1.5 rounded-full create-pink px-3.5 text-xs font-semibold"
              >
                <Upload className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Upload</span>
              </button>
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              setSearch(searchInput.trim());
            }}
            className="flex items-center gap-2 pb-2.5"
          >
            <div className="flex min-w-0 flex-1 items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3.5 py-2 focus-within:border-white/30">
              <Search className="h-4 w-4 shrink-0 text-white/50" />
              <input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder={
                  activeTab === "shorts" && !offlineOnly
                    ? "Search short videos"
                    : "Search full videos"
                }
                aria-label={
                  activeTab === "shorts" && !offlineOnly
                    ? "Search short videos"
                    : "Search full videos"
                }
                className="min-w-0 flex-1 bg-transparent text-base text-white outline-none placeholder:text-white/40 sm:text-sm"
              />
            </div>

            <button
              type="button"
              onClick={() => {
                // Paid subscribers only; free accounts get the subscribe popup.
                if (!offlineUnlocked) {
                  setShowOfflinePaywall(true);
                  return;
                }
                setOfflineOnly((v) => !v);
              }}
              aria-pressed={offlineOnly}
              title={
                offlineUnlocked
                  ? "Show videos downloaded for offline viewing"
                  : "Offline Mode is free with Plus (100+ followers)"
              }
              className={`flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-xs font-semibold transition ${
                offlineOnly
                  ? "bg-emerald-600 text-white"
                  : "border border-white/10 bg-white/[0.05] text-white/80 hover:bg-white/10 hover:text-white"
              }`}
            >
              <WifiOff className="h-3.5 w-3.5" />
              Offline
            </button>
          </form>

          {/* Sub-tabs inside Full Videos & category filter */}
          <div className="flex flex-col gap-2 pb-3 md:flex-row md:items-center md:justify-between">
            <div
              role="tablist"
              aria-label="Video sections"
              className="inline-flex w-fit items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={!offlineOnly && activeTab === "full"}
                onClick={() => {
                  setOfflineOnly(false);
                  setActiveTab("full");
                }}
                className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                  !offlineOnly && activeTab === "full"
                    ? "bg-white text-black"
                    : "text-white/70 hover:text-white"
                }`}
              >
                <Film className="h-3.5 w-3.5" />
                Full videos
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={!offlineOnly && activeTab === "shorts"}
                onClick={() => {
                  setOfflineOnly(false);
                  setActiveTab("shorts");
                }}
                className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                  !offlineOnly && activeTab === "shorts"
                    ? "bg-white text-black"
                    : "text-white/70 hover:text-white"
                }`}
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                Shorts
              </button>
            </div>

            {!offlineOnly && (
              <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 no-scrollbar">
                {FULL_VIDEO_CATEGORIES.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setCategory(c)}
                    aria-pressed={category === c}
                    className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-medium transition ${
                      category === c
                        ? "bg-white text-black"
                        : "bg-white/[0.06] text-white/70 hover:bg-white/10 hover:text-white"
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl px-4 pt-4">
        {!online && offlineUnlocked && (
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-200">
            <WifiOff className="h-4 w-4 shrink-0" />
            You're offline. Showing videos downloaded for offline viewing.
          </div>
        )}

        {(activeTab === "shorts" && !offlineOnly ? shortsError : error) && (
          <p className="mt-4 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
            {activeTab === "shorts" && !offlineOnly ? shortsError : error}
          </p>
        )}

        {offlineOnly ? (
          savedLoading ? (
            <div className="mt-3">
              <FullVideoGridSkeleton count={6} />
            </div>
          ) : savedVideos.length === 0 && savedShorts.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-center">
              <WifiOff className="h-8 w-8 text-muted-foreground" />
              <p className="mt-3 text-base font-semibold">Nothing saved offline yet</p>
              <p className="mt-1 max-w-xs text-sm text-muted-foreground">
                {offlineUnlocked
                  ? "Turn on Offline Mode in Settings and like or save videos — they download automatically."
                  : "Offline Mode is included free with Plus (100+ followers). Unlock Plus to download videos and watch without a connection."}
              </p>
              <button
                type="button"
                onClick={() => setOfflineOnly(false)}
                className="mt-4 rounded-full bg-secondary px-4 py-2 text-sm font-semibold text-secondary-foreground hover:bg-accent"
              >
                Browse all videos
              </button>
            </div>
          ) : (
            <>
              {usage && (
                <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border bg-secondary/50 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-semibold">
                      Offline storage: {formatStorage(usage.used)} / {formatStorage(usage.max)}
                    </p>
                    <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-background">
                      <div
                        className="h-full rounded-full bg-emerald-600 transition-all"
                        style={{
                          width: `${Math.min(100, usage.max ? (usage.used / usage.max) * 100 : 0)}%`,
                        }}
                      />
                    </div>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      {usage.count} of {MAX_OFFLINE_VIDEOS} videos saved for offline
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void clearDownloads()}
                    disabled={clearing}
                    className="shrink-0 rounded-full border border-destructive/40 px-3 py-1.5 text-[13px] font-semibold text-destructive transition hover:bg-destructive/10 disabled:opacity-50"
                  >
                    {clearing ? "Clearing\u2026" : "Clear all"}
                  </button>
                </div>
              )}
              {offlinePlaying && (
                <div className="mt-3 rounded-2xl border border-white/15 bg-black p-3 text-white">
                  <div className="mb-2 flex items-center justify-between gap-3">
                    <h2 className="truncate text-sm font-semibold">{offlinePlaying.title}</h2>
                    <button
                      type="button"
                      onClick={() => setOfflinePlaying(null)}
                      className="shrink-0 rounded-full border border-white/20 px-3 py-1 text-xs font-medium text-white hover:bg-white/10"
                    >
                      Close
                    </button>
                  </div>
                  <video
                    src={offlinePlaying.url}
                    controls
                    autoPlay
                    playsInline
                    className="max-h-[70vh] w-full rounded-xl bg-black"
                  />
                </div>
              )}

              {savedVideos.length > 0 && (
                <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 lg:grid-cols-4">
                  {savedVideos.map((v) => (
                    <FullVideoCard
                      key={v.id}
                      video={v}
                      showBadge={false}
                      onOpen={() => void playSavedFull(v)}
                    />
                  ))}
                </div>
              )}

              {savedShorts.length > 0 && (
                <div className="mt-6">
                  <h2 className="mb-2 text-sm font-semibold text-white">Short videos</h2>
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
                    {savedShorts.map((v) => (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => void playSavedShort(v)}
                        className="relative aspect-[9/16] overflow-hidden rounded-lg bg-black text-left"
                      >
                        <div className="flex h-full w-full items-center justify-center bg-zinc-900 text-white">
                          <Play className="h-6 w-6" />
                        </div>
                        <span className="absolute inset-x-0 bottom-0 line-clamp-2 bg-black/70 px-1.5 py-1 text-[11px] font-medium text-white">
                          {v.caption || `@${v.username}`}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )
        ) : activeTab === "shorts" ? (
          shortsLoading ? (
            <div className="mt-3">
              <FullVideoGridSkeleton count={6} />
            </div>
          ) : shortVideos.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-center">
              <p className="text-base font-semibold">No short videos yet</p>
              <p className="mt-1 max-w-xs text-sm text-muted-foreground">
                {search
                  ? `No short videos matched "${search}".`
                  : "Short-form videos (60s or less, YouTube Shorts, and Facebook Reels) added here will appear in this tab."}
              </p>
              <button
                type="button"
                onClick={startUpload}
                className="mt-4 rounded-full create-pink px-4 py-2 text-sm font-semibold"
              >
                Upload a video
              </button>
            </div>
          ) : (
            <div
              aria-label="Short-form videos"
              className="mt-3 grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 lg:grid-cols-4"
              onClickCapture={(e) => handleCardWatchCapture(e, shortVideos)}
            >
              {shortVideos.map((v, i) => (
                <Fragment key={v.id}>
                  <FullVideoCard
                    video={v}
                    showBadge={false}
                    onEdit={auth.user && v.user_id === auth.user.id ? setEditing : undefined}
                  />
                  {!adFree && i === 2 && <AdTile />}
                </Fragment>
              ))}
            </div>
          )
        ) : loading ? (
          <div className="mt-3">
            <FullVideoGridSkeleton count={6} />
          </div>
        ) : videos.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <p className="text-base font-semibold">No videos here yet</p>
            <p className="mt-1 max-w-xs text-sm text-muted-foreground">
              {search
                ? `Nothing matched "${search}". Try a different search.`
                : "Be the first to upload a full-length video to this category."}
            </p>
            <button
              type="button"
              onClick={startUpload}
              className="mt-4 rounded-full create-pink px-4 py-2 text-sm font-semibold"
            >
              Upload a video
            </button>
          </div>
        ) : (
          /* Two columns on phones, more as the screen grows — like YouTube's grid. */
          <div
            className="mt-3 grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 lg:grid-cols-4"
            onClickCapture={(e) => handleCardWatchCapture(e, videos)}
          >
            {videos.map((v, i) => (
              <Fragment key={v.id}>
                <FullVideoCard
                  video={v}
                  showBadge={false}
                  onEdit={auth.user && v.user_id === auth.user.id ? setEditing : undefined}
                />
                {/* A sponsored card between the results, like YouTube's grid. */}
                {!adFree && i === 2 && <AdTile />}
              </Fragment>
            ))}
          </div>
        )}

        {!offlineOnly && activeTab === "full" && videos.length > 0 && (
          <div className="mt-6 flex flex-col items-center gap-3">
            {/* Scroll target: the next page loads as this comes into view. */}
            <div ref={sentinelRef} aria-hidden className="h-px w-full" />

            {loadingMore && <FeedLoadingSpinner />}

            {!hasMore && (
              <p className="py-2 text-[13px] text-muted-foreground">That's everything for now.</p>
            )}

            <Link to="/" className="text-sm text-muted-foreground underline">
              Back to the feed
            </Link>
          </div>
        )}

        {!offlineOnly && activeTab === "shorts" && shortVideos.length > 0 && (
          <div className="mt-6 flex flex-col items-center gap-3">
            <div ref={shortsSentinelRef} aria-hidden className="h-px w-full" />

            {shortsLoadingMore && <FeedLoadingSpinner />}

            {!shortsHasMore && (
              <p className="py-2 text-[13px] text-muted-foreground">That's everything for now.</p>
            )}

            <Link to="/" className="text-sm text-muted-foreground underline">
              Back to the feed
            </Link>
          </div>
        )}

        {/* Owner-only editor, opened from the pencil on a card. */}
        {addingFacebook && (
          <Suspense fallback={null}>
            <AddFacebookModal
              open
              onClose={() => setAddingFacebook(false)}
              onAdded={() => {
                setOfflineOnly(false);
                setCategory("All");
                setSearchInput("");
                setSearch("");
                if (activeTab === "shorts") void loadShorts();
                else void load();
              }}
            />
          </Suspense>
        )}
        {addingYouTube && (
          <Suspense fallback={null}>
            <AddYouTubeModal
              open
              onClose={() => setAddingYouTube(false)}
              onAdded={() => {
                setOfflineOnly(false);
                setCategory("All");
                setSearchInput("");
                setSearch("");
                if (activeTab === "shorts") void loadShorts();
                else void load();
              }}
            />
          </Suspense>
        )}
        {editing && auth.user && (
          <Suspense fallback={null}>
            <EditFullVideoDialog
              video={editing}
              userId={auth.user.id}
              open
              onClose={() => setEditing(null)}
              onSaved={(next) => {
                setVideos((prev) => prev.map((v) => (v.id === next.id ? next : v)));
                setShortVideos((prev) => prev.map((v) => (v.id === next.id ? next : v)));
              }}
              onDeleted={(id) => {
                setVideos((prev) => prev.filter((v) => v.id !== id));
                setShortVideos((prev) => prev.filter((v) => v.id !== id));
              }}
            />
          </Suspense>
        )}
        {pendingWatch && (
          <VideoAdBreak
            onDone={() => {
              const id = pendingWatch;
              setPendingWatch(null);
              resetAdCounter();
              void navigate({ to: "/watch/$id", params: { id } });
            }}
          />
        )}
        {showOfflinePaywall && (
          <Suspense fallback={null}>
            <OfflinePaywallDialog
              open={showOfflinePaywall}
              onClose={() => setShowOfflinePaywall(false)}
            />
          </Suspense>
        )}
      </main>
    </div>
  );
}

/** Fisher–Yates shuffle into a new array. */
function shuffle<T>(list: T[]): T[] {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

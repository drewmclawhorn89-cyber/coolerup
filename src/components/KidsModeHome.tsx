import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  Lock,
  Pause,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { isImageUrl, parseCaption, resolveVideoUrl, type Video } from "@/lib/loop";
import { useBannedHandles } from "@/lib/safety";
import {
  fetchKidSafeFeedDetails,
  filterAndShuffleKidSafeVideos,
  hydrateParentControls,
  KID_AGE_GROUPS,
  recordKidWatchHistory,
  searchKidSafeVideos,
  stripLinksForKids,
  tickKidsWatchTime,
  useKidsModeState,
} from "@/lib/kidsMode";
import { KidsPinModal, type KidsPinModalMode } from "./KidsPinModal";

type KidsModeHomeProps = {
  /** Optional preloaded videos for deterministic tests or SSR hydration. Still strictly filtered by kid_safe === true. */
  initialVideos?: Video[];
};

function formatRemainingTime(seconds: number | null): string | null {
  if (seconds === null) return null;
  const mins = Math.ceil(seconds / 60);
  if (mins <= 0) return "0m left";
  return `${mins}m left`;
}

export function KidsModeHome({ initialVideos }: KidsModeHomeProps) {
  const auth = useAuth();
  const bannedHandles = useBannedHandles();
  const { controls, timeLimitExpired, timeLimitRemainingSeconds } = useKidsModeState();

  const [videos, setVideos] = useState<Video[]>(() =>
    initialVideos ? filterAndShuffleKidSafeVideos(initialVideos, controls, bannedHandles) : [],
  );
  const [loading, setLoading] = useState<boolean>(() => !initialVideos);
  const [totalApprovedCount, setTotalApprovedCount] = useState(0);
  const [schemaMissing, setSchemaMissing] = useState(false);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [muted, setMuted] = useState(false);
  const [resolvedSrc, setResolvedSrc] = useState("");
  const [resolvingSrc, setResolvingSrc] = useState(false);
  const [videoError, setVideoError] = useState(false);
  const [srcAttempt, setSrcAttempt] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [activeSearchResults, setActiveSearchResults] = useState<Video[] | null>(null);
  const [pinModal, setPinModal] = useState<{ open: boolean; mode: KidsPinModalMode }>({
    open: false,
    mode: "exit",
  });

  const videoRef = useRef<HTMLVideoElement | null>(null);

  // Sync parent controls from Supabase when parent account is signed in.
  useEffect(() => {
    if (!auth.user?.id) return;
    void hydrateParentControls(auth.user.id);
  }, [auth.user?.id]);

  const blockedVideosKey = controls.blockedVideoIds.join("\n");
  const blockedCreatorsKey = controls.blockedCreators.join("\n");
  const bannedKey = Array.from(bannedHandles).sort().join("\n");

  const filterControls = useMemo(
    () => ({
      pinHash: null,
      ageGroup: controls.ageGroup,
      timeLimitMinutes: null,
      blockedVideoIds: blockedVideosKey ? blockedVideosKey.split("\n") : [],
      blockedCreators: blockedCreatorsKey ? blockedCreatorsKey.split("\n") : [],
      updatedAt: 0,
    }),
    [controls.ageGroup, blockedVideosKey, blockedCreatorsKey],
  );
  const stableBannedHandles = useMemo(
    () => new Set(bannedKey ? bannedKey.split("\n") : []),
    [bannedKey],
  );

  const activeVideoIdRef = useRef<string | null>(null);

  const loadFeed = useCallback(async () => {
    if (initialVideos) {
      const filtered = filterAndShuffleKidSafeVideos(
        initialVideos,
        filterControls,
        stableBannedHandles,
      );
      setVideos(filtered);
      setTotalApprovedCount(initialVideos.filter((v) => v.kid_safe === true).length);
      setSchemaMissing(false);
      setFeedError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const details = await fetchKidSafeFeedDetails(filterControls, stableBannedHandles);
      setVideos(details.videos);
      setTotalApprovedCount(details.totalApprovedCount);
      setSchemaMissing(details.schemaMissing);
      setFeedError(details.error);
      const prevId = activeVideoIdRef.current;
      const preservedIdx = prevId ? details.videos.findIndex((v) => v.id === prevId) : -1;
      setCurrentIndex(preservedIdx >= 0 ? preservedIdx : 0);
    } finally {
      setLoading(false);
    }
  }, [initialVideos, filterControls, stableBannedHandles]);

  useEffect(() => {
    void loadFeed();
  }, [loadFeed]);

  const displayedVideos = activeSearchResults ?? videos;
  const safeIndex =
    displayedVideos.length > 0 ? Math.min(currentIndex, displayedVideos.length - 1) : 0;
  const activeVideo = displayedVideos[safeIndex] ?? null;
  activeVideoIdRef.current = activeVideo?.id ?? null;

  // Resolve Coolerup storage paths safely (never open external links).
  useEffect(() => {
    let alive = true;
    setVideoError(false);
    if (!activeVideo) {
      setResolvedSrc("");
      setResolvingSrc(false);
      return;
    }
    setResolvingSrc(true);
    void resolveVideoUrl(activeVideo.video_url)
      .then((url) => {
        if (!alive) return;
        setResolvedSrc(url);
        setVideoError(!url);
        setResolvingSrc(false);
      })
      .catch(() => {
        if (!alive) return;
        setResolvedSrc("");
        setVideoError(true);
        setResolvingSrc(false);
      });
    return () => {
      alive = false;
    };
  }, [activeVideo, srcAttempt]);

  // Record Kids Mode Watch History (isolated from adult watch history).
  useEffect(() => {
    if (!activeVideo || timeLimitExpired) return;
    void recordKidWatchHistory(activeVideo, auth.user?.id);
  }, [activeVideo, auth.user?.id, timeLimitExpired]);

  // Enforce Parent Time Limit timer while Kids Mode is active.
  useEffect(() => {
    if (controls.timeLimitMinutes === null || timeLimitExpired) return;
    const interval = window.setInterval(() => {
      tickKidsWatchTime(5);
    }, 5000);
    return () => window.clearInterval(interval);
  }, [controls.timeLimitMinutes, timeLimitExpired]);

  // Pause video immediately if Parent Time Limit expires.
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (timeLimitExpired || !playing) {
      try {
        el.pause();
      } catch {
        /* ignore */
      }
    } else {
      const p = el.play();
      if (p && typeof p.catch === "function") {
        void p.catch((err: unknown) => {
          if (!el.muted && err instanceof DOMException && err.name === "NotAllowedError") {
            el.muted = true;
            setMuted(true);
            void el.play()?.catch?.(() => {});
          }
        });
      }
    }
  }, [timeLimitExpired, playing, resolvedSrc]);

  const runSearch = async (e?: FormEvent) => {
    e?.preventDefault();
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setActiveSearchResults(null);
      setCurrentIndex(0);
      return;
    }
    setSearching(true);
    try {
      if (initialVideos) {
        const qLower = trimmed.toLowerCase();
        const matches = filterAndShuffleKidSafeVideos(
          initialVideos,
          controls,
          bannedHandles,
        ).filter((v) => parseCaption(v.caption).text.toLowerCase().includes(qLower));
        setActiveSearchResults(matches);
      } else {
        const matches = await searchKidSafeVideos(trimmed, controls, bannedHandles);
        setActiveSearchResults(matches);
      }
      setCurrentIndex(0);
    } finally {
      setSearching(false);
    }
  };

  const clearSearch = () => {
    setSearchQuery("");
    setActiveSearchResults(null);
    setCurrentIndex(0);
    setSearchOpen(false);
  };

  const ageLabel = useMemo(() => {
    return KID_AGE_GROUPS.find((g) => g.id === controls.ageGroup)?.ages ?? "Ages 6–9";
  }, [controls.ageGroup]);

  const remainingLabel = formatRemainingTime(timeLimitRemainingSeconds);
  const safeCaption = activeVideo
    ? stripLinksForKids(parseCaption(activeVideo.caption).text) || "Fun kid-safe clip"
    : "";
  const creatorHandle = activeVideo?.username?.replace(/^@+/, "") || "creator";
  const isPhoto = Boolean(resolvedSrc && isImageUrl(resolvedSrc));

  return (
    <div
      data-testid="coolerup-kids-shell"
      className="flex min-h-dvh w-full flex-col bg-gradient-to-b from-sky-100 via-amber-50 to-emerald-100 text-slate-900"
    >
      {/* Top Kids Navigation — no Messages, no LIVE, no Shop, no Upload, no Profile links */}
      <header className="sticky top-0 z-30 border-b-2 border-sky-200 bg-white/90 px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-sky-500 via-cyan-400 to-emerald-400 text-white shadow-md">
              <Sparkles className="h-6 w-6" />
            </div>
            <div>
              <h1 className="font-display text-2xl font-extrabold tracking-tight text-slate-900">
                Coolerup Kids
              </h1>
              <p className="text-xs font-bold text-sky-700">
                {ageLabel}
                {remainingLabel ? ` · ${remainingLabel}` : ""}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSearchOpen((prev) => !prev)}
              className="flex min-h-[48px] items-center gap-2 rounded-2xl bg-amber-300 px-4 py-2 text-sm font-extrabold text-slate-950 shadow-sm transition hover:bg-amber-200 active:scale-95"
            >
              <Search className="h-5 w-5" />
              Search
            </button>

            <button
              type="button"
              onClick={() => setPinModal({ open: true, mode: "exit" })}
              className="flex min-h-[48px] items-center gap-2 rounded-2xl bg-rose-500 px-4 py-2 text-sm font-extrabold text-white shadow-sm transition hover:bg-rose-600 active:scale-95"
            >
              <Lock className="h-4 w-4" />
              Exit Kids Mode
            </button>
          </div>
        </div>

        {searchOpen && (
          <form
            onSubmit={(e) => void runSearch(e)}
            className="mx-auto mt-3 flex max-w-6xl items-center gap-2"
          >
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search kid-safe videos..."
              aria-label="Search kid-safe videos"
              className="min-h-[48px] min-w-0 flex-1 rounded-2xl border-2 border-sky-300 bg-white px-4 text-base font-semibold text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={searching}
              className="min-h-[48px] rounded-2xl bg-sky-500 px-5 text-sm font-extrabold text-white shadow-sm hover:bg-sky-600"
            >
              {searching ? "Finding..." : "Go"}
            </button>
            {(searchQuery || activeSearchResults !== null) && (
              <button
                type="button"
                aria-label="Clear kids search"
                onClick={clearSearch}
                className="flex min-h-[48px] min-w-[48px] items-center justify-center rounded-2xl bg-slate-200 text-slate-800 hover:bg-slate-300"
              >
                <X className="h-5 w-5" />
              </button>
            )}
          </form>
        )}
      </header>

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-4 py-5 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        {timeLimitExpired ? (
          <section
            aria-label="Time limit reached"
            className="mx-auto my-auto flex w-full max-w-md flex-col items-center rounded-3xl border-4 border-amber-300 bg-white p-8 text-center shadow-xl"
          >
            <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-amber-100 text-amber-600">
              <Clock className="h-9 w-9" />
            </div>
            <h2 className="font-display text-2xl font-extrabold text-slate-900">
              Time&apos;s up for today!
            </h2>
            <p className="mt-2 text-sm font-medium text-slate-600">
              Your parent set a {controls.timeLimitMinutes}-minute limit for Coolerup Kids. Ask a
              parent to enter their PIN to unlock more time or exit.
            </p>
            <div className="mt-6 flex w-full flex-col gap-3">
              <button
                type="button"
                onClick={() => setPinModal({ open: true, mode: "extend_time" })}
                className="min-h-[50px] w-full rounded-2xl bg-emerald-500 px-5 py-3 text-base font-extrabold text-white shadow-sm hover:bg-emerald-600"
              >
                Parent Unlock More Time
              </button>
              <button
                type="button"
                onClick={() => setPinModal({ open: true, mode: "exit" })}
                className="min-h-[50px] w-full rounded-2xl bg-rose-500 px-5 py-3 text-base font-extrabold text-white shadow-sm hover:bg-rose-600"
              >
                Exit Kids Mode (Parent PIN)
              </button>
            </div>
          </section>
        ) : loading ? (
          <div className="mx-auto my-auto flex flex-col items-center gap-3 text-center">
            <div className="h-12 w-12 animate-spin rounded-full border-4 border-sky-400 border-t-transparent" />
            <p className="text-base font-bold text-slate-700">Loading kid-safe videos...</p>
          </div>
        ) : !activeVideo ? (
          <section className="mx-auto my-auto flex w-full max-w-md flex-col items-center rounded-3xl border-4 border-sky-300 bg-white p-8 text-center shadow-lg">
            <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-sky-100 text-sky-600">
              <ShieldCheck className="h-9 w-9" />
            </div>
            <h2 className="font-display text-2xl font-extrabold text-slate-900">
              {activeSearchResults !== null
                ? "No kid-safe videos found"
                : feedError && !schemaMissing
                  ? "Couldn't load kid-safe videos"
                  : "No kid-safe videos yet"}
            </h2>
            <p className="mt-2 text-sm font-medium text-slate-600">
              {activeSearchResults !== null
                ? "Try another safe search word, or clear search to watch all approved videos."
                : schemaMissing
                  ? "An admin needs to run the Coolerup Kids SQL update in Supabase before Kids videos can load."
                  : feedError
                    ? feedError
                    : totalApprovedCount > 0
                      ? `${totalApprovedCount} approved kid-safe video${totalApprovedCount === 1 ? " exists" : "s exist"}, but none match ${ageLabel} or your blocked list in Parent Controls.`
                      : "Videos show here once someone turns on Send to Coolerup Kids when posting, or an Admin marks a video as Kid Safe."}
            </p>
            {activeSearchResults !== null ? (
              <button
                type="button"
                onClick={clearSearch}
                className="mt-5 min-h-[48px] rounded-2xl bg-sky-500 px-6 py-3 text-sm font-extrabold text-white"
              >
                Show All Kid-Safe Videos
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void loadFeed()}
                className="mt-5 flex min-h-[48px] items-center gap-2 rounded-2xl bg-sky-500 px-6 py-3 text-sm font-extrabold text-white shadow-sm hover:bg-sky-600"
              >
                <RefreshCw className="h-4 w-4" />
                Refresh Videos
              </button>
            )}
          </section>
        ) : (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1.25fr_0.75fr]">
            {/* Primary Kid-Safe Player Card */}
            <section className="flex flex-col gap-4 rounded-3xl border-4 border-sky-300 bg-white p-4 shadow-xl">
              <div className="relative aspect-[9/14] max-h-[62dvh] w-full overflow-hidden rounded-2xl bg-slate-950">
                {resolvingSrc ? (
                  <div className="flex h-full items-center justify-center text-sm font-semibold text-white">
                    Loading video...
                  </div>
                ) : videoError || !resolvedSrc ? (
                  <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-white">
                    <p className="text-sm font-bold">Couldn&apos;t play this video right now.</p>
                    <div className="flex flex-wrap justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => setSrcAttempt((n) => n + 1)}
                        className="rounded-2xl bg-sky-500 px-4 py-2 text-xs font-extrabold text-white"
                      >
                        Try Again
                      </button>
                      {safeIndex < displayedVideos.length - 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            setCurrentIndex((i) => Math.min(displayedVideos.length - 1, i + 1));
                            setPlaying(true);
                          }}
                          className="rounded-2xl bg-emerald-500 px-4 py-2 text-xs font-extrabold text-white"
                        >
                          Next Video
                        </button>
                      )}
                    </div>
                  </div>
                ) : isPhoto ? (
                  <img
                    src={resolvedSrc}
                    alt={safeCaption}
                    onError={() => setVideoError(true)}
                    className="h-full w-full object-contain"
                  />
                ) : (
                  <video
                    ref={videoRef}
                    key={`${activeVideo.id}-${resolvedSrc}`}
                    src={resolvedSrc}
                    autoPlay
                    loop
                    playsInline
                    muted={muted}
                    onError={() => setVideoError(true)}
                    onClick={() => setPlaying((p) => !p)}
                    className="h-full w-full cursor-pointer object-contain"
                  />
                )}
              </div>

              {/* Plain text caption & creator — non-clickable, no likes count, no comments, no links */}
              <div className="space-y-1 px-1">
                <p className="text-lg font-extrabold leading-snug text-slate-900">{safeCaption}</p>
                <p className="text-sm font-bold text-sky-700">By @{creatorHandle}</p>
              </div>

              {/* Big Colorful Kids Controls */}
              <div className="grid grid-cols-4 gap-2 pt-1">
                <button
                  type="button"
                  disabled={safeIndex <= 0}
                  onClick={() => {
                    setCurrentIndex((i) => Math.max(0, i - 1));
                    setPlaying(true);
                  }}
                  aria-label="Previous video"
                  className="flex min-h-[52px] items-center justify-center gap-1 rounded-2xl bg-sky-500 px-3 text-sm font-extrabold text-white shadow-sm transition hover:bg-sky-600 disabled:opacity-40"
                >
                  <ChevronLeft className="h-5 w-5" />
                  Prev
                </button>

                <button
                  type="button"
                  onClick={() => setPlaying((p) => !p)}
                  aria-label={playing ? "Pause video" : "Play video"}
                  className="flex min-h-[52px] items-center justify-center gap-1 rounded-2xl bg-emerald-500 px-3 text-sm font-extrabold text-white shadow-sm transition hover:bg-emerald-600"
                >
                  {playing ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5" />}
                  {playing ? "Pause" : "Play"}
                </button>

                <button
                  type="button"
                  onClick={() => setMuted((m) => !m)}
                  aria-label={muted ? "Unmute sound" : "Mute sound"}
                  className="flex min-h-[52px] items-center justify-center gap-1 rounded-2xl bg-amber-300 px-3 text-sm font-extrabold text-slate-950 shadow-sm transition hover:bg-amber-200"
                >
                  {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
                  {muted ? "Sound Off" : "Sound On"}
                </button>

                <button
                  type="button"
                  disabled={safeIndex >= displayedVideos.length - 1}
                  onClick={() => {
                    setCurrentIndex((i) => Math.min(displayedVideos.length - 1, i + 1));
                    setPlaying(true);
                  }}
                  aria-label="Next video"
                  className="flex min-h-[52px] items-center justify-center gap-1 rounded-2xl bg-sky-500 px-3 text-sm font-extrabold text-white shadow-sm transition hover:bg-sky-600 disabled:opacity-40"
                >
                  Next
                  <ChevronRight className="h-5 w-5" />
                </button>
              </div>
            </section>

            {/* Big Kid-Safe Pick List */}
            <aside className="flex flex-col gap-3 rounded-3xl border-4 border-emerald-300 bg-white p-4 shadow-xl">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-lg font-extrabold text-slate-900">
                  {activeSearchResults !== null ? "Search Picks" : "Kid-Safe Videos"}
                </h2>
                <span className="font-mono text-xs font-bold tabular-nums text-emerald-700">
                  {displayedVideos.length} ready
                </span>
              </div>

              <div className="grid max-h-[60dvh] grid-cols-1 gap-3 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-1">
                {displayedVideos.map((vid, idx) => {
                  const selected = idx === safeIndex;
                  const title = stripLinksForKids(parseCaption(vid.caption).text) || "Fun video";
                  return (
                    <button
                      key={vid.id}
                      type="button"
                      onClick={() => {
                        setCurrentIndex(idx);
                        setPlaying(true);
                      }}
                      className={`flex min-h-[68px] items-center gap-3 rounded-2xl border-2 p-3 text-left transition ${
                        selected
                          ? "border-sky-500 bg-sky-100 shadow-sm"
                          : "border-slate-200 bg-amber-50/60 hover:border-sky-300 hover:bg-sky-50"
                      }`}
                    >
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-300 to-rose-400 text-white shadow-sm">
                        <Play className="h-5 w-5 fill-current" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-2 text-sm font-extrabold text-slate-900">
                          {title}
                        </p>
                        <p className="mt-0.5 truncate text-xs font-bold text-slate-600">
                          @{vid.username.replace(/^@+/, "")}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </aside>
          </div>
        )}
      </main>

      <KidsPinModal
        open={pinModal.open}
        onOpenChange={(open) => setPinModal((prev) => ({ ...prev, open }))}
        mode={pinModal.mode}
        userId={auth.user?.id}
        onSuccess={() => {
          // KidsPinModal handles updating localStorage & emitting KIDS_STATE_EVENT
        }}
      />
    </div>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Globe2,
  Home,
  Layers,
  Loader2,
  Plus,
  RotateCw,
  Search,
  ShieldAlert,
  Star,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { BrowserHome } from "@/components/BrowserHome";
import {
  COOLERUP_TABS,
  addBookmark,
  displayTitle,
  embedUrlFor,
  hostLabel,
  isBlockedUrl,
  isInternalUrl,
  listBookmarks,
  listHistory,
  parseInput,
  prettyUrl,
  saveHistory,
  siteById,
  stripEdges,
  stripStep,
  urlForSite,
  youtubeIdFromBrowserUrl,
  type BrowserBookmarkRow,
  type BrowserHistoryRow,
  type SearchResult,
} from "@/lib/coolerupBrowser";
import { searchCoolerupBrowser } from "@/lib/coolerupBrowser.functions";
import { isProxyable, proxyUrlFor, targetFromProxyUrl } from "@/lib/browserProxy";

/** A frame may only report addresses on the site it is already showing. */
function sameSite(next: string, current: string): boolean {
  try {
    const a = new URL(next).hostname.split(".").slice(-2).join(".");
    const b = new URL(current).hostname.split(".").slice(-2).join(".");
    return a === b;
  } catch {
    return false;
  }
}
import { addYouTubeSong } from "@/lib/youtubeSongs";
import {
  createWatchDurationTracker,
  detectExternalVideoSource,
  recordWatchHistory,
} from "@/lib/watchHistory";

/* -------------------------------------------------------------------------- */
/* Model                                                                      */
/* -------------------------------------------------------------------------- */

type Entry =
  | { kind: "home" }
  | {
      kind: "results";
      query: string;
      results: SearchResult[];
      source: string;
      status: "loading" | "done" | "error";
    }
  | { kind: "site"; url: string };

type Tab = { id: string; entries: Entry[]; index: number };

let seq = 0;
const newId = () => `tab-${++seq}`;

const makeTab = (): Tab => ({ id: newId(), entries: [{ kind: "home" }], index: 0 });

const entryTitle = (entry: Entry | undefined): string => {
  if (!entry) return "New tab";
  if (entry.kind === "home") return "Coolerup";
  if (entry.kind === "results") return entry.query;
  return displayTitle(entry.url);
};

const entryUrl = (entry: Entry | undefined): string | null => {
  if (!entry) return null;
  if (entry.kind === "home") return "coolerup://home";
  if (entry.kind === "results") return `coolerup://search?q=${encodeURIComponent(entry.query)}`;
  return entry.url;
};

/* -------------------------------------------------------------------------- */
/* Component                                                                  */
/* -------------------------------------------------------------------------- */

export function CoolerupBrowser() {
  const navigate = useNavigate();
  const auth = useAuth();
  const addSong = useServerFn(addYouTubeSong);
  const runSearch = useServerFn(searchCoolerupBrowser);

  const [tabs, setTabs] = useState<Tab[]>(() => [makeTab()]);
  const [activeId, setActiveId] = useState(() => tabs[0]!.id);
  const [address, setAddress] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [showGrid, setShowGrid] = useState(false);
  const [history, setHistory] = useState<BrowserHistoryRow[]>([]);
  const [bookmarks, setBookmarks] = useState<BrowserBookmarkRow[]>([]);
  const [musicUrl, setMusicUrl] = useState("");
  const [addingSong, setAddingSong] = useState(false);

  const activeTab = tabs.find((tab) => tab.id === activeId) ?? tabs[0]!;
  const entry = activeTab.entries[activeTab.index];
  const currentUrl = entryUrl(entry);
  const canBack = activeTab.index > 0;
  const canForward = activeTab.index < activeTab.entries.length - 1;
  const saved = useMemo(
    () => !!currentUrl && !isInternalUrl(currentUrl) && bookmarks.some((b) => b.url === currentUrl),
    [bookmarks, currentUrl],
  );

  const refreshPanels = useCallback(async () => {
    const [h, b] = await Promise.all([listHistory(), listBookmarks()]);
    setHistory(h);
    setBookmarks(b);
  }, []);

  useEffect(() => {
    void refreshPanels();
  }, [refreshPanels]);

  /* Keep the address bar in step with navigation (but not with typing). */
  useEffect(() => {
    if (!entry) return;
    if (entry.kind === "home") setAddress("");
    else if (entry.kind === "results") setAddress(entry.query);
    else setAddress(entry.url);
  }, [entry]);

  const push = useCallback(
    (next: Entry) => {
      setTabs((prev) =>
        prev.map((tab) => {
          if (tab.id !== activeId) return tab;
          const entries = [...tab.entries.slice(0, tab.index + 1), next];
          return { ...tab, entries, index: entries.length - 1 };
        }),
      );
    },
    [activeId],
  );

  const replaceTop = useCallback(
    (next: Entry) => {
      setTabs((prev) =>
        prev.map((tab) => {
          if (tab.id !== activeId) return tab;
          const entries = [...tab.entries];
          entries[tab.index] = next;
          return { ...tab, entries };
        }),
      );
    },
    [activeId],
  );

  /** Run a Coolerup search and show the branded results page. */
  const doSearch = useCallback(
    async (query: string) => {
      const trimmed = query.trim();
      if (!trimmed) return;
      push({ kind: "results", query: trimmed, results: [], source: "", status: "loading" });
      void saveHistory({
        query: trimmed,
        url: `coolerup://search?q=${encodeURIComponent(trimmed)}`,
      }).then(refreshPanels);
      try {
        const response = await runSearch({ data: { q: trimmed } });
        if (response.ok) {
          replaceTop({
            kind: "results",
            query: trimmed,
            results: response.results,
            source: response.source,
            status: "done",
          });
        } else {
          replaceTop({ kind: "results", query: trimmed, results: [], source: "", status: "error" });
        }
      } catch {
        replaceTop({ kind: "results", query: trimmed, results: [], source: "", status: "error" });
      }
    },
    [push, replaceTop, refreshPanels, runSearch],
  );

  /** Open a real site in the viewport. */
  const openUrl = useCallback(
    (url: string) => {
      if (!isProxyable(url) || isBlockedUrl(url)) {
        toast.error("That site is blocked in Coolerup Browser.");
        return;
      }
      push({ kind: "site", url });
      void saveHistory({ url }).then(refreshPanels);
    },
    [push, refreshPanels],
  );

  /* Link taps inside a proxied page come back as postMessages so navigation
     stays in the Coolerup chrome instead of escaping to another origin. */
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      // Only accept navigation requests from Coolerup's own proxied frames.
      if (event.origin !== window.location.origin) return;
      const frames = Array.from(document.querySelectorAll("iframe"));
      if (!frames.some((frame) => frame.contentWindow === event.source)) return;
      const data = event.data as { coolerupNavigate?: unknown } | null;
      if (data && typeof data.coolerupNavigate === "string") openUrl(data.coolerupNavigate);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [openUrl]);

  /* When the proxied page navigates itself (a link, a redirect, an SPA route
     change) the address bar follows it. We don't push a new tab entry — the
     iframe keeps its own history — but we do record it. */
  const lastFrameUrl = useRef<string | null>(null);
  const [trackedSiteUrl, setTrackedSiteUrl] = useState<string | null>(null);
  const handleFrameNavigate = useCallback(
    (url: string) => {
      if (!isProxyable(url) || isBlockedUrl(url)) return;
      setAddress(url);
      setTrackedSiteUrl(url);

      // Keep link taps and SPA route changes in Coolerup's tab history so the
      // Back and Forward buttons work like they do in a normal browser.
      setTabs((prev) =>
        prev.map((tab) => {
          if (tab.id !== activeId) return tab;
          const current = tab.entries[tab.index];
          if (current?.kind !== "site" || current.url === url) return tab;
          const entries: Entry[] = [...tab.entries.slice(0, tab.index + 1), { kind: "site", url }];
          return { ...tab, entries, index: entries.length - 1 };
        }),
      );

      if (lastFrameUrl.current === url) return;
      lastFrameUrl.current = url;
      void saveHistory({ url }).then(refreshPanels);
    },
    [activeId, refreshPanels],
  );

  useEffect(() => {
    setTrackedSiteUrl(entry?.kind === "site" ? entry.url : null);
  }, [entry]);

  useEffect(() => {
    if (!auth.user?.id || !trackedSiteUrl || isBlockedUrl(trackedSiteUrl)) return;
    const detected = detectExternalVideoSource(trackedSiteUrl);
    if (!detected) return;

    const uid = auth.user.id;
    const tracker = createWatchDurationTracker({
      onTrigger: () => {
        void recordWatchHistory(uid, detected);
      },
    });
    const syncVisibility = () => {
      if (typeof document === "undefined" || document.visibilityState === "visible") {
        tracker.start();
      } else {
        tracker.pause();
      }
    };
    syncVisibility();
    document.addEventListener("visibilitychange", syncVisibility);
    return () => {
      document.removeEventListener("visibilitychange", syncVisibility);
      tracker.dispose();
    };
  }, [auth.user?.id, trackedSiteUrl]);

  /* Deep links from History / Bookmarks: /browser?q=... or /browser?url=... */
  const { q: deepQuery, url: deepUrl } = useSearch({ from: "/browser/" });
  const deepRan = useRef<string | null>(null);
  useEffect(() => {
    if (deepQuery && deepRan.current !== `q:${deepQuery}`) {
      deepRan.current = `q:${deepQuery}`;
      void doSearch(deepQuery);
      return;
    }
    if (deepUrl && deepRan.current !== `u:${deepUrl}`) {
      deepRan.current = `u:${deepUrl}`;
      openUrl(deepUrl);
    }
  }, [deepQuery, deepUrl, doSearch, openUrl]);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const parsed = parseInput(address);
    if (parsed.kind === "empty") return;
    if (parsed.kind === "url") openUrl(parsed.url);
    else void doSearch(parsed.query);
  };

  const pickTab = (siteId: string) => {
    const site = siteById(siteId);
    if (!site) return;
    if (site.id === "coolerup") {
      push({ kind: "home" });
      return;
    }
    const parsed = parseInput(address);
    const query = parsed.kind === "search" ? parsed.query : "";
    openUrl(urlForSite(site, query));
  };

  const goBack = () =>
    setTabs((prev) =>
      prev.map((tab) =>
        tab.id === activeId && tab.index > 0 ? { ...tab, index: tab.index - 1 } : tab,
      ),
    );
  const goForward = () =>
    setTabs((prev) =>
      prev.map((tab) =>
        tab.id === activeId && tab.index < tab.entries.length - 1
          ? { ...tab, index: tab.index + 1 }
          : tab,
      ),
    );

  const addTab = () => {
    const tab = makeTab();
    setTabs((prev) => [...prev, tab]);
    setActiveId(tab.id);
    setAddress("");
    setShowGrid(false);
  };

  const closeTab = (id: string) => {
    setTabs((prev) => {
      if (prev.length === 1) return [makeTab()];
      const next = prev.filter((tab) => tab.id !== id);
      if (id === activeId) setActiveId(next[next.length - 1]!.id);
      return next;
    });
  };

  const saveCurrent = async () => {
    if (!currentUrl || isInternalUrl(currentUrl)) return;
    if (!auth.user) {
      void auth.signIn();
      return;
    }
    const ok = await addBookmark(currentUrl, displayTitle(currentUrl));
    if (ok) {
      toast.success("Saved to Coolerup bookmarks");
      await refreshPanels();
    } else {
      toast.error("Could not save that site.");
    }
  };

  const openExternal = (url: string) => {
    if (isBlockedUrl(url)) {
      toast.error("That link is blocked.");
      return;
    }
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const addToMusic = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!auth.user) {
      void auth.signIn();
      return;
    }
    const url = musicUrl.trim() || (entry?.kind === "site" ? entry.url : "");
    if (!youtubeIdFromBrowserUrl(url)) {
      toast.error("Paste a YouTube song link first.");
      return;
    }
    setAddingSong(true);
    try {
      const song = await addSong({ data: { url } });
      toast.success(`Added “${song.title}” to Music`);
      setMusicUrl("");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not add that song.");
    } finally {
      setAddingSong(false);
    }
  };

  const showMusicBar =
    entry?.kind === "site" &&
    (entry.url.includes("youtube.com") || !!youtubeIdFromBrowserUrl(entry.url));

  const activeSiteId = useMemo(() => {
    if (!entry || entry.kind === "home" || entry.kind === "results") return "coolerup";
    try {
      const url = new URL(entry.url);
      const host = url.hostname.replace(/^www\./, "");
      // Several taps share a host (google.com serves Images and Maps), so a path
      // match has to beat a bare host match.
      let best: { id: string; score: number } | null = null;
      let candidates = 0;
      for (const site of COOLERUP_TABS) {
        if (site.id === "coolerup") continue;
        let home: URL;
        try {
          home = new URL(site.home);
        } catch {
          continue;
        }
        const homeHost = home.hostname.replace(/^www\./, "");
        if (host !== homeHost && !host.endsWith(`.${homeHost}`)) continue;
        candidates += 1;
        const prefix = home.pathname.replace(/\/$/, "");
        const score = prefix && url.pathname.startsWith(prefix) ? prefix.length + 100 : 0;
        if (!best || score > best.score) best = { id: site.id, score };
      }
      if (!best) return "coolerup";
      if (best.score > 0 || candidates === 1) return best.id;
      return "coolerup";
    } catch {
      return "coolerup";
    }
  }, [entry]);

  /* ---- Top tab strip: one row, scrolls left/right with visible arrows ---- */

  const stripRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [stripEnds, setStripEnds] = useState({ atStart: true, atEnd: false });

  const measureStrip = useCallback(() => {
    const strip = stripRef.current;
    if (!strip) return;
    setStripEnds(stripEdges(strip.scrollLeft, strip.scrollWidth, strip.clientWidth));
  }, []);

  useEffect(() => {
    measureStrip();
    const strip = stripRef.current;
    if (!strip || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measureStrip);
    observer.observe(strip);
    return () => observer.disconnect();
  }, [measureStrip]);

  // Keep the active tap in view whenever the site changes.
  useEffect(() => {
    const strip = stripRef.current;
    const index = COOLERUP_TABS.findIndex((site) => site.id === activeSiteId);
    const tab = tabRefs.current[index];
    if (!strip || !tab) return;
    const stripRect = strip.getBoundingClientRect();
    const tabRect = tab.getBoundingClientRect();
    const tabStart = tabRect.left - stripRect.left + strip.scrollLeft;
    const target = tabStart - (strip.clientWidth - tabRect.width) / 2;
    strip.scrollTo({ left: Math.max(0, target), behavior: "smooth" });
  }, [activeSiteId]);

  const stepStrip = (direction: "left" | "right") => {
    const strip = stripRef.current;
    if (!strip) return;
    // Measure against the strip itself: offsetLeft is relative to the page, not the scroller.
    const stripRect = strip.getBoundingClientRect();
    const tabs = tabRefs.current.map((tab) => {
      if (!tab) return { left: 0, width: 0 };
      const rect = tab.getBoundingClientRect();
      return { left: rect.left - stripRect.left + strip.scrollLeft, width: rect.width };
    });
    const next = stripStep(tabs, strip.clientWidth, strip.scrollLeft, direction);
    strip.scrollTo({ left: next.scrollLeft, behavior: "smooth" });
  };

  const stripMask = `linear-gradient(to right, ${
    stripEnds.atStart ? "black" : "transparent"
  } 0, black 22px, black calc(100% - 22px), ${stripEnds.atEnd ? "black" : "transparent"} 100%)`;

  const arrowClass =
    "flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-secondary text-secondary-foreground transition hover:bg-accent disabled:bg-muted disabled:text-muted-foreground";

  const controlClass =
    "flex h-8 w-8 items-center justify-center rounded-full bg-secondary text-secondary-foreground shadow-sm ring-1 ring-border transition hover:bg-accent disabled:bg-muted disabled:text-muted-foreground disabled:ring-0";

  return (
    <div className="min-h-dvh bg-background pb-32 text-foreground">
      {/* ---------------------------------------------------------------- */}
      {/* Chrome                                                            */}
      {/* ---------------------------------------------------------------- */}
      <div className="sticky top-0 z-30 border-b border-border bg-background shadow-lg">
        {/* Brand row */}
        <div className="mx-auto flex max-w-2xl items-center gap-2 px-3 pb-1.5 pt-[max(0.6rem,env(safe-area-inset-top))]">
          <button
            type="button"
            onClick={() => void navigate({ to: "/" })}
            aria-label="Back to Coolerup"
            className="flex h-8 w-8 items-center justify-center rounded-full text-white/90 hover:bg-white/15"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <span className="flex items-center gap-1.5 text-[15px] font-black tracking-tight">
            <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-foreground text-background">
              <Globe2 className="h-4 w-4" />
            </span>
            Coolerup Browser
          </span>
          <div className="ml-auto flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => void navigate({ to: "/browser/history" })}
              aria-label="History"
              className="flex h-8 w-8 items-center justify-center rounded-full text-white/90 hover:bg-white/15"
            >
              <Clock className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => void navigate({ to: "/browser/bookmarks" })}
              aria-label="Bookmarks"
              className="flex h-8 w-8 items-center justify-center rounded-full text-white/90 hover:bg-white/15"
            >
              <Bookmark className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setShowGrid((v) => !v)}
              aria-label="Tabs"
              className="relative flex h-8 w-8 items-center justify-center rounded-full text-white/90 hover:bg-white/15"
            >
              <Layers className="h-4 w-4" />
              <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-foreground px-1 text-[10px] font-black text-background">
                {tabs.length}
              </span>
            </button>
          </div>
        </div>

        {/* Search pill */}
        <div className="mx-auto max-w-2xl px-3 pb-2">
          <form
            onSubmit={submit}
            className="flex items-center gap-2 rounded-full bg-foreground px-3 shadow-sm ring-1 ring-border"
          >
            <Search className="h-4 w-4 shrink-0 text-background" />
            <input
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              placeholder="Search Coolerup Browser or type URL..."
              aria-label="Search Coolerup Browser or type a URL"
              inputMode="search"
              autoComplete="off"
              spellCheck={false}
              className="h-10 w-full min-w-0 bg-transparent text-base text-background outline-none placeholder:text-background/60 sm:text-sm"
            />
            {address && (
              <button
                type="button"
                onClick={() => setAddress("")}
                aria-label="Clear"
                className="shrink-0"
              >
                <X className="h-4 w-4 text-background/60" />
              </button>
            )}
          </form>
        </div>

        {/* Site strip — one row, stepped left/right with the arrows on each end */}
        <div className="mx-auto flex max-w-2xl items-center gap-1 px-2 pb-2">
          <button
            type="button"
            onClick={() => stepStrip("left")}
            disabled={stripEnds.atStart}
            aria-label="Show earlier tabs"
            data-tab-arrow="left"
            className={arrowClass}
          >
            <ChevronLeft className="h-4 w-4" />
          </button>

          <div
            ref={stripRef}
            data-testid="tab-strip"
            onScroll={measureStrip}
            style={{ maskImage: stripMask, WebkitMaskImage: stripMask }}
            className="no-scrollbar flex flex-1 snap-x snap-mandatory items-center gap-1 overflow-x-auto scroll-smooth"
          >
            {COOLERUP_TABS.map((site, index) => (
              <button
                key={site.id}
                ref={(node) => {
                  tabRefs.current[index] = node;
                }}
                type="button"
                onClick={() => pickTab(site.id)}
                aria-pressed={activeSiteId === site.id}
                className={`shrink-0 snap-start whitespace-nowrap border-b-2 px-2 pb-1.5 text-[13px] font-semibold ${
                  activeSiteId === site.id
                    ? "border-white text-white"
                    : "border-transparent text-white/60"
                }`}
              >
                <span className="inline-flex items-center gap-1">
                  <span aria-hidden className="text-[12px] leading-none">
                    {site.emoji}
                  </span>
                  {site.label}
                </span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => stepStrip("right")}
            disabled={stripEnds.atEnd}
            aria-label="Show later tabs"
            data-tab-arrow="right"
            className={arrowClass}
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Add to Music */}
      {showMusicBar && (
        <form onSubmit={addToMusic} className="mx-auto mt-3 flex max-w-2xl items-center gap-2 px-3">
          <input
            value={musicUrl}
            onChange={(event) => setMusicUrl(event.target.value)}
            placeholder="Paste a YouTube song link…"
            aria-label="Paste a YouTube song link"
            className="h-9 min-w-0 flex-1 rounded-full bg-white/10 px-3 text-base outline-none placeholder:text-white/40 sm:text-xs"
          />
          <button
            type="submit"
            disabled={addingSong}
            className="flex shrink-0 items-center gap-1 rounded-full bg-secondary px-3 py-1.5 text-xs font-bold text-secondary-foreground ring-1 ring-border hover:bg-accent disabled:opacity-60"
          >
            {addingSong ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Plus className="h-3.5 w-3.5" />
            )}
            Add to Music
          </button>
        </form>
      )}

      {/* Tab grid */}
      {showGrid && (
        <div className="mx-auto max-w-2xl px-3 pt-3">
          <div className="grid grid-cols-2 gap-2">
            {tabs.map((tab) => {
              const current = tab.entries[tab.index];
              return (
                <div
                  key={tab.id}
                  className={`flex items-center gap-2 rounded-xl border p-2.5 ${
                    tab.id === activeId ? "border-foreground bg-secondary" : "border-border bg-card"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setActiveId(tab.id);
                      setShowGrid(false);
                    }}
                    className="min-w-0 flex-1 text-left"
                  >
                    <span className="block truncate text-xs font-bold">{entryTitle(current)}</span>
                    <span className="block truncate text-[10px] text-white/40">
                      {entryUrl(current) ?? "New tab"}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => closeTab(tab.id)}
                    aria-label={`Close ${entryTitle(current)}`}
                    className="rounded-full p-1 text-white/50 hover:bg-white/15 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
            <button
              type="button"
              onClick={addTab}
              className="flex min-h-[3.5rem] flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-border text-xs font-bold text-muted-foreground hover:border-foreground hover:text-foreground"
            >
              <Plus className="h-4 w-4" /> New Tab
            </button>
          </div>
        </div>
      )}

      {/* Controls */}
      <div className="mx-auto flex max-w-2xl items-center gap-1.5 px-3 py-2">
        <button
          type="button"
          onClick={goBack}
          disabled={!canBack}
          aria-label="Back"
          className={controlClass}
        >
          <ArrowLeft className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={goForward}
          disabled={!canForward}
          aria-label="Forward"
          className={controlClass}
        >
          <ArrowRight className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => setReloadKey((k) => k + 1)}
          aria-label="Refresh"
          className={controlClass}
        >
          <RotateCw className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => push({ kind: "home" })}
          aria-label="Home"
          className={controlClass}
        >
          <Home className="h-4 w-4" />
        </button>

        <div className="mx-1 min-w-0 flex-1 truncate rounded-full bg-white/[0.07] px-3 py-1.5 text-[11px] text-white/55">
          {currentUrl ?? "New tab"}
        </div>

        <button
          type="button"
          onClick={() => void saveCurrent()}
          disabled={!currentUrl || isInternalUrl(currentUrl)}
          aria-label={saved ? "Saved" : "Save to Coolerup"}
          className={`${controlClass} ${saved ? "text-amber-300" : ""}`}
        >
          <Star className={`h-4 w-4 ${saved ? "fill-current" : ""}`} />
        </button>
        <button
          type="button"
          onClick={() => currentUrl && openExternal(currentUrl)}
          disabled={!currentUrl || isInternalUrl(currentUrl) || isBlockedUrl(currentUrl)}
          aria-label="Open in Chrome"
          className={controlClass}
        >
          <ExternalLink className="h-4 w-4" />
        </button>
      </div>

      {/* ---------------------------------------------------------------- */}
      {/* Viewport                                                          */}
      {/* ---------------------------------------------------------------- */}
      <div className="mx-auto max-w-2xl px-3">
        {!entry || entry.kind === "home" ? (
          <div className="overflow-hidden rounded-2xl border border-white/10">
            <BrowserHome
              recent={history}
              onOpenShortcut={(shortcut) => {
                if (shortcut.internal) void navigate({ to: shortcut.href });
                else openUrl(shortcut.href);
              }}
              onOpenUrl={openUrl}
              onSearch={(query) => void doSearch(query)}
            />
          </div>
        ) : entry.kind === "results" ? (
          <ResultsView
            entry={entry}
            onOpen={openUrl}
            onSearch={(query) => void doSearch(query)}
            onRetry={() => void doSearch(entry.query)}
          />
        ) : isBlockedUrl(entry.url) ? (
          <BlockedView url={entry.url} />
        ) : embedUrlFor(entry.url) ? (
          /* YouTube / TikTok video links play inside Coolerup. */
          <iframe
            key={`${entry.url}-${reloadKey}`}
            src={embedUrlFor(entry.url) ?? ""}
            title="Coolerup Browser player"
            className="h-[68vh] w-full rounded-2xl border border-white/10 bg-black"
            referrerPolicy="strict-origin-when-cross-origin"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-presentation"
            allow="clipboard-write; encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
          />
        ) : (
          /* Every other site goes through Coolerup's own reverse proxy, so
             sites that refuse framing (TikTok, Instagram, X, most news sites)
             still open in-app — with their real JavaScript running. */
          <SiteView
            url={entry.url}
            reloadKey={reloadKey}
            onOpenExternal={openExternal}
            onAddressChange={handleFrameNavigate}
          />
        )}
      </div>

      <p className="mx-auto max-w-2xl px-4 py-2 text-[11px] text-white/35">
        SafeSearch is on. Executable downloads are blocked — use Open outside if a site needs it.
      </p>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Views                                                                      */
/* -------------------------------------------------------------------------- */

function ResultsView({
  entry,
  onOpen,
  onSearch,
  onRetry,
}: {
  entry: Extract<Entry, { kind: "results" }>;
  onOpen: (url: string) => void;
  onSearch: (query: string) => void;
  onRetry: () => void;
}) {
  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-background">
      <div className="border-b border-border bg-secondary px-4 py-3">
        <p className="text-[11px] font-bold uppercase tracking-wider text-white/45">
          Coolerup Search
        </p>
        <h2 className="truncate text-base font-black">{entry.query}</h2>
        {entry.status === "done" && (
          <p className="text-[11px] text-white/40">
            {entry.results.length} results · {entry.source}
          </p>
        )}
      </div>

      {entry.status === "loading" ? (
        <div className="flex flex-col items-center gap-2 py-14 text-white/50">
          <Loader2 className="h-6 w-6 animate-spin text-foreground" />
          <p className="text-xs font-semibold">Searching Coolerup…</p>
        </div>
      ) : entry.status === "error" || entry.results.length === 0 ? (
        <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
          <ShieldAlert className="h-7 w-7 text-white/40" />
          <p className="text-sm font-bold">No results for “{entry.query}”</p>
          <p className="text-xs text-white/45">
            Try different words, or open a site directly from the tabs above.
          </p>
          <button
            type="button"
            onClick={onRetry}
            className="rounded-full bg-foreground px-3 py-1.5 text-xs font-bold text-background"
          >
            Search again
          </button>
        </div>
      ) : (
        <ul className="divide-y divide-white/[0.06]">
          {entry.results.map((result, i) => (
            <li key={`${result.url}-${i}`}>
              <button
                type="button"
                onClick={() => onOpen(result.url)}
                className="block w-full px-4 py-3 text-left transition hover:bg-white/[0.04]"
              >
                <span className="flex items-center gap-1.5 text-[11px] text-white/40">
                  <span className="flex h-4 w-4 items-center justify-center rounded bg-secondary text-[9px] font-black text-secondary-foreground">
                    {result.host.charAt(0).toUpperCase()}
                  </span>
                  {prettyUrl(result.url)}
                </span>
                <span className="mt-0.5 block text-[15px] font-bold leading-snug text-foreground">
                  {result.title}
                </span>
                {result.snippet && (
                  <span className="mt-1 block text-xs leading-relaxed text-white/55">
                    {result.snippet}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}

      {entry.status === "done" && entry.results.length > 0 && (
        <div className="border-t border-white/10 px-4 py-3">
          <p className="pb-2 text-[11px] font-bold uppercase tracking-wider text-white/35">
            Search again
          </p>
          <div className="flex flex-wrap gap-2">
            {[`${entry.query} youtube`, `${entry.query} wiki`, `${entry.query} news`].map(
              (next) => (
                <button
                  key={next}
                  type="button"
                  onClick={() => onSearch(next)}
                  className="rounded-full border border-border bg-secondary px-2.5 py-1 text-[11px] font-semibold text-secondary-foreground hover:bg-accent"
                >
                  {next}
                </button>
              ),
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function BlockedView({ url }: { url: string }) {
  return (
    <div className="flex h-[50vh] flex-col items-center justify-center gap-3 rounded-2xl border border-border bg-background px-6 text-center">
      <ShieldAlert className="h-9 w-9 text-red-400" />
      <p className="text-sm font-bold">This site is blocked</p>
      <p className="max-w-sm text-xs text-white/50">
        Coolerup Browser blocks adult content and dangerous downloads. That includes{" "}
        <span className="break-all font-mono">{url}</span>.
      </p>
    </div>
  );
}

/**
 * Renders any website inside Coolerup through the reverse proxy.
 *
 * The proxy serves the page from our own origin (so frame-blocking headers no
 * longer matter) and leaves the site's JavaScript intact, which is what makes
 * real web apps — React, Vue, Angular, Next — actually run instead of showing
 * a static summary.
 */
let proxyPassAt = 0;
async function ensureProxyPass(): Promise<void> {
  if (Date.now() - proxyPassAt < 6 * 60 * 60 * 1000) return;
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return;
  const res = await fetch("/api/browser/session", {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    credentials: "same-origin",
  }).catch(() => null);
  if (res?.ok) proxyPassAt = Date.now();
}

function SiteView({
  url,
  reloadKey,
  onOpenExternal,
  onAddressChange,
}: {
  url: string;
  reloadKey: number;
  onOpenExternal: (url: string) => void;
  onAddressChange: (url: string) => void;
}) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const lastTarget = useRef<string>(url);
  const [status, setStatus] = useState<"loading" | "ready">("loading");
  const [passReady, setPassReady] = useState(false);

  // The proxy only serves signed-in accounts: get a browser pass first.
  useEffect(() => {
    let cancelled = false;
    void ensureProxyPass().finally(() => {
      if (!cancelled) setPassReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  useEffect(() => {
    if (lastTarget.current === url) return;
    setStatus("loading");
    lastTarget.current = url;
  }, [url]);

  useEffect(() => {
    setStatus("loading");
  }, [reloadKey]);

  /* The proxied page reports SPA route changes (pushState / back / forward) so
     the address bar and history stay accurate. */
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.source !== frameRef.current?.contentWindow) return;
      const data = event.data as { coolerupAddress?: unknown } | null;
      if (
        data &&
        typeof data.coolerupAddress === "string" &&
        isProxyable(data.coolerupAddress) &&
        sameSite(data.coolerupAddress, lastTarget.current)
      ) {
        lastTarget.current = data.coolerupAddress;
        onAddressChange(data.coolerupAddress);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [onAddressChange]);

  const onLoad = () => {
    setStatus("ready");
    // Same-origin frame → read where it actually landed so the address bar
    // stays honest through redirects and full-page link clicks.
    try {
      const href = frameRef.current?.contentWindow?.location.href;
      const target = href ? targetFromProxyUrl(href) : null;
      if (target) {
        lastTarget.current = target;
        onAddressChange(target);
      }
    } catch {
      /* cross-origin or blocked — leave the address bar as it is */
    }
  };

  const reload = () => {
    setStatus("loading");
    // Re-open through the proxy at the *current* target, including SPA routes.
    const frame = frameRef.current;
    if (frame) frame.src = proxyUrlFor(lastTarget.current);
  };

  return (
    <div className="overflow-hidden rounded-2xl border border-white/10 bg-white">
      <div className="flex items-center justify-between gap-2 bg-secondary px-3 py-1.5">
        <span className="truncate text-[11px] font-bold text-white/85">
          Coolerup Browser · {hostLabel(url)}
        </span>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={reload}
            className="rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-bold text-white hover:bg-white/25"
          >
            Reload
          </button>
          <button
            type="button"
            onClick={() => onOpenExternal(url)}
            className="rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-bold text-white hover:bg-white/25"
          >
            Open outside
          </button>
        </div>
      </div>

      <div className="relative">
        {status === "loading" && (
          <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-background/90">
            <Loader2 className="h-6 w-6 animate-spin text-foreground" />
            <p className="text-xs text-white/60">Opening {hostLabel(url)} in Coolerup…</p>
          </div>
        )}
        {passReady && <iframe
          ref={frameRef}
          key={reloadKey}
          src={proxyUrlFor(url)}
          title={`Coolerup Browser — ${hostLabel(url)}`}
          className="h-[68vh] w-full bg-white"
          referrerPolicy="no-referrer"
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-presentation"
          allow="clipboard-write; encrypted-media; picture-in-picture; fullscreen; autoplay"
          allowFullScreen
          onLoad={onLoad}
        />}
      </div>
    </div>
  );
}

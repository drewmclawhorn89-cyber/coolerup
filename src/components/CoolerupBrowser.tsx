import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  Clock,
  Globe2,
  Home,
  Loader2,
  RotateCw,
  Search,
  ShieldAlert,
  Star,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import {
  GOOGLE_HOME,
  GOOGLE_SEARCH,
  addBookmark,
  displayTitle,
  embedUrlFor,
  hostLabel,
  isBlockedUrl,
  isEmbeddable,
  isInternalUrl,
  listBookmarks,
  parseInput,
  saveHistory,
  type BrowserBookmarkRow,
} from "@/lib/coolerupBrowser";
import { isProxyable, proxyUrlFor, targetFromProxyUrl } from "@/lib/browserProxy";
import {
  createWatchDurationTracker,
  detectExternalVideoSource,
  recordWatchHistory,
} from "@/lib/watchHistory";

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

/** True when the URL is Google's embeddable search/home endpoint. */
function isDirectGoogleUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    return (host === "google.com" || host === "google.co.uk") && isEmbeddable(url);
  } catch {
    return false;
  }
}

/**
 * Coolerup Browser — runs Google directly inside an in-app frame, with a
 * compact Coolerup top bar for navigation, search/URL input, refresh,
 * bookmarks, and history. Deep links (?url=... such as eBay from More) still
 * open cleanly in-app.
 */
export function CoolerupBrowser() {
  const navigate = useNavigate();
  const auth = useAuth();
  const { q: deepQuery, url: deepUrl } = useSearch({ from: "/browser/" });

  const initialUrl = (() => {
    if (deepUrl && isProxyable(deepUrl) && !isBlockedUrl(deepUrl)) return deepUrl;
    if (deepQuery && deepQuery.trim()) return GOOGLE_SEARCH(deepQuery.trim());
    return GOOGLE_HOME;
  })();

  const [entries, setEntries] = useState<string[]>(() => [initialUrl]);
  const [index, setIndex] = useState(0);
  const [address, setAddress] = useState(() => (initialUrl === GOOGLE_HOME ? "" : initialUrl));
  const [reloadKey, setReloadKey] = useState(0);
  const [bookmarks, setBookmarks] = useState<BrowserBookmarkRow[]>([]);
  const [trackedSiteUrl, setTrackedSiteUrl] = useState<string | null>(initialUrl);

  const currentUrl = entries[index] ?? GOOGLE_HOME;
  const canBack = index > 0;
  const canForward = index < entries.length - 1;
  const saved = !isInternalUrl(currentUrl) && bookmarks.some((b) => b.url === currentUrl);

  const refreshBookmarks = useCallback(async () => {
    const b = await listBookmarks();
    setBookmarks(b);
  }, []);

  useEffect(() => {
    void refreshBookmarks();
  }, [refreshBookmarks]);

  useEffect(() => {
    setAddress(currentUrl === GOOGLE_HOME ? "" : currentUrl);
    setTrackedSiteUrl(currentUrl);
  }, [currentUrl]);

  const navigateToUrl = useCallback(
    (url: string, query?: string) => {
      if (!isProxyable(url) || isBlockedUrl(url)) {
        toast.error("That site is blocked in Coolerup Browser.");
        return;
      }
      setEntries((prev) => {
        const next = [...prev.slice(0, index + 1), url];
        setIndex(next.length - 1);
        return next;
      });
      void saveHistory(query ? { url, query } : { url });
    },
    [index],
  );

  // Sync deep links (?q=... or ?url=...) if search params change while mounted.
  const deepRan = useRef<string | null>(
    deepUrl ? `u:${deepUrl}` : deepQuery ? `q:${deepQuery}` : null,
  );
  useEffect(() => {
    if (deepQuery && deepRan.current !== `q:${deepQuery}`) {
      deepRan.current = `q:${deepQuery}`;
      navigateToUrl(GOOGLE_SEARCH(deepQuery), deepQuery);
      return;
    }
    if (deepUrl && deepRan.current !== `u:${deepUrl}`) {
      deepRan.current = `u:${deepUrl}`;
      navigateToUrl(deepUrl);
    }
  }, [deepQuery, deepUrl, navigateToUrl]);

  // Record watch history when viewing YouTube/TikTok inside the browser.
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

  // Keep proxied frame link clicks inside Coolerup Browser.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const frames = Array.from(document.querySelectorAll("iframe"));
      if (!frames.some((frame) => frame.contentWindow === event.source)) return;
      const data = event.data as { coolerupNavigate?: unknown } | null;
      if (data && typeof data.coolerupNavigate === "string") navigateToUrl(data.coolerupNavigate);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [navigateToUrl]);

  const lastFrameUrl = useRef<string | null>(null);
  const handleFrameNavigate = useCallback((url: string) => {
    if (!isProxyable(url) || isBlockedUrl(url)) return;
    setAddress(url);
    setTrackedSiteUrl(url);
    setEntries((prev) => {
      if (prev[prev.length - 1] === url) return prev;
      const next = [...prev, url];
      setIndex(next.length - 1);
      return next;
    });
    if (lastFrameUrl.current === url) return;
    lastFrameUrl.current = url;
    void saveHistory({ url });
  }, []);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const parsed = parseInput(address);
    if (parsed.kind === "empty") {
      navigateToUrl(GOOGLE_HOME);
      return;
    }
    if (parsed.kind === "url") {
      navigateToUrl(parsed.url);
    } else {
      navigateToUrl(GOOGLE_SEARCH(parsed.query), parsed.query);
    }
  };

  const goHome = () => {
    if (currentUrl === GOOGLE_HOME) {
      setReloadKey((k) => k + 1);
      return;
    }
    navigateToUrl(GOOGLE_HOME);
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
      await refreshBookmarks();
    } else {
      toast.error("Could not save that site.");
    }
  };

  const embedSrc = embedUrlFor(currentUrl);
  const directGoogle = isDirectGoogleUrl(currentUrl);

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-background text-foreground">
      {/* Compact top bar */}
      <header className="shrink-0 border-b border-border bg-background">
        <div className="flex items-center gap-1.5 px-2.5 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
          <button
            type="button"
            onClick={() => void navigate({ to: "/" })}
            aria-label="Back to Coolerup"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>

          <span className="flex items-center gap-1.5 text-sm font-black tracking-tight text-white">
            <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-white text-black">
              <Globe2 className="h-4 w-4" />
            </span>
            <span className="hidden sm:inline">Coolerup Browser</span>
          </span>

          <form
            onSubmit={submit}
            className="mx-1 flex min-w-0 flex-1 items-center gap-2 rounded-full bg-white px-3 ring-1 ring-border"
          >
            <Search className="h-4 w-4 shrink-0 text-black/70" />
            <input
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              placeholder="Search Google or type URL..."
              aria-label="Search Google or type a URL"
              inputMode="search"
              autoComplete="off"
              spellCheck={false}
              className="h-9 w-full min-w-0 bg-transparent text-base text-black outline-none placeholder:text-black/55 sm:text-sm"
            />
            {address && (
              <button
                type="button"
                onClick={() => setAddress("")}
                aria-label="Clear"
                className="shrink-0"
              >
                <X className="h-4 w-4 text-black/60" />
              </button>
            )}
          </form>

          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={() => canBack && setIndex((i) => Math.max(0, i - 1))}
              disabled={!canBack}
              aria-label="Back"
              className="flex h-8 w-8 items-center justify-center rounded-full text-white disabled:opacity-35"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => canForward && setIndex((i) => Math.min(entries.length - 1, i + 1))}
              disabled={!canForward}
              aria-label="Forward"
              className="flex h-8 w-8 items-center justify-center rounded-full text-white disabled:opacity-35"
            >
              <ArrowRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setReloadKey((k) => k + 1)}
              aria-label="Refresh"
              className="flex h-8 w-8 items-center justify-center rounded-full text-white"
            >
              <RotateCw className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={goHome}
              aria-label="Google Home"
              className="flex h-8 w-8 items-center justify-center rounded-full text-white"
            >
              <Home className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => void saveCurrent()}
              aria-label={saved ? "Saved" : "Save bookmark"}
              className={`hidden h-8 w-8 items-center justify-center rounded-full sm:flex ${
                saved ? "text-amber-300" : "text-white"
              }`}
            >
              <Star className={`h-4 w-4 ${saved ? "fill-current" : ""}`} />
            </button>
            <button
              type="button"
              onClick={() => void navigate({ to: "/browser/history" })}
              aria-label="History"
              className="hidden h-8 w-8 items-center justify-center rounded-full text-white sm:flex"
            >
              <Clock className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => void navigate({ to: "/browser/bookmarks" })}
              aria-label="Bookmarks"
              className="hidden h-8 w-8 items-center justify-center rounded-full text-white sm:flex"
            >
              <Bookmark className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Full-screen Google / Web viewport */}
      <div className="relative min-h-0 flex-1 bg-white">
        {isBlockedUrl(currentUrl) ? (
          <BlockedView url={currentUrl} />
        ) : directGoogle ? (
          <iframe
            key={`${currentUrl}-${reloadKey}`}
            src={currentUrl}
            title="Google — Coolerup Browser"
            className="h-full w-full border-0 bg-white"
            referrerPolicy="strict-origin-when-cross-origin"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-presentation"
            allow="clipboard-write; encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
          />
        ) : embedSrc ? (
          <iframe
            key={`${currentUrl}-${reloadKey}`}
            src={embedSrc}
            title="Coolerup Browser player"
            className="h-full w-full border-0 bg-black"
            referrerPolicy="strict-origin-when-cross-origin"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-presentation"
            allow="clipboard-write; encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
          />
        ) : (
          <SiteView
            url={currentUrl}
            reloadKey={reloadKey}
            onAddressChange={handleFrameNavigate}
          />
        )}
      </div>
    </div>
  );
}

function BlockedView({ url }: { url: string }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 bg-background px-6 text-center text-white">
      <ShieldAlert className="h-9 w-9 text-red-400" />
      <p className="text-sm font-bold">This site is blocked</p>
      <p className="max-w-sm text-xs text-white/60">
        Coolerup Browser blocks adult content and dangerous downloads. That includes{" "}
        <span className="break-all font-mono">{url}</span>.
      </p>
    </div>
  );
}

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
  onAddressChange,
}: {
  url: string;
  reloadKey: number;
  onAddressChange: (url: string) => void;
}) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const lastTarget = useRef<string>(url);
  const [status, setStatus] = useState<"loading" | "ready">("loading");
  const [passReady, setPassReady] = useState(false);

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

  return (
    <div className="relative h-full w-full bg-white">
      {status === "loading" && (
        <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-background/90">
          <Loader2 className="h-6 w-6 animate-spin text-white" />
          <p className="text-xs text-white/70">Opening {hostLabel(url)} in Coolerup…</p>
        </div>
      )}
      {passReady && (
        <iframe
          ref={frameRef}
          key={`${url}-${reloadKey}`}
          src={proxyUrlFor(url)}
          title={`Coolerup Browser — ${hostLabel(url)}`}
          className="h-full w-full border-0 bg-white"
          referrerPolicy="no-referrer"
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-presentation"
          allow="clipboard-write; encrypted-media; picture-in-picture; fullscreen; autoplay"
          allowFullScreen
          onLoad={onLoad}
        />
      )}
    </div>
  );
}

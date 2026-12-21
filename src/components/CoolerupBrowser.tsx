import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  Clock,
  ExternalLink,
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
import { ensureBrowserProxySession } from "@/lib/browserProxySession";
import { appendBrowserAddress } from "@/lib/browserNavigation";
import { chromeLaunchUrl } from "@/lib/openInChrome";
import { Button } from "@/components/ui/button";
import { isTrustedNetflixAddress } from "@/lib/netflix";
import { NetflixBrowserLink } from "@/components/NetflixBrowserLink";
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

/**
 * Normalize bare Google URLs (like `https://google.com`) to Google's
 * frame-friendly `igu=1` endpoint so they load directly in the browser without
 * hitting server-side CAPTCHAs.
 */
function normalizeBrowserUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    if (host === "google.com" || host === "google.co.uk") {
      const path = parsed.pathname.toLowerCase();
      if (path === "/" || path === "" || path === "/webhp") {
        parsed.hostname = `www.${host}`;
        parsed.pathname = "/webhp";
        if (!parsed.searchParams.has("igu")) parsed.searchParams.set("igu", "1");
        return parsed.toString();
      }
      if (path === "/search" || path === "/imghp") {
        parsed.hostname = `www.${host}`;
        if (!parsed.searchParams.has("igu")) parsed.searchParams.set("igu", "1");
        if (path === "/search" && !parsed.searchParams.has("safe")) {
          parsed.searchParams.set("safe", "active");
        }
        return parsed.toString();
      }
    }
    return url;
  } catch {
    return url;
  }
}

/**
 * Coolerup Browser — runs Google directly inside an in-app frame, with a
 * compact Coolerup top bar for navigation, search/URL input, refresh,
 * bookmarks, and history. Deep links (?url=... such as eBay or Netflix from
 * More) open cleanly inside the browser.
 */
export function CoolerupBrowser() {
  const navigate = useNavigate();
  const auth = useAuth();
  const { q: deepQuery, url: deepUrl } = useSearch({ from: "/browser/" });

  const initialUrl = (() => {
    if (deepUrl && isProxyable(deepUrl) && !isBlockedUrl(deepUrl)) {
      return normalizeBrowserUrl(deepUrl);
    }
    if (deepQuery && deepQuery.trim()) return GOOGLE_SEARCH(deepQuery.trim());
    return GOOGLE_HOME;
  })();

  const [nav, setNav] = useState<{ entries: string[]; index: number }>(() => ({
    entries: [initialUrl],
    index: 0,
  }));
  const [liveUrl, setLiveUrl] = useState<string>(initialUrl);
  const [loadedUrl, setLoadedUrl] = useState(initialUrl);
  const [address, setAddress] = useState(() => (initialUrl === GOOGLE_HOME ? "" : initialUrl));
  const [reloadKey, setReloadKey] = useState(0);
  const [bookmarks, setBookmarks] = useState<BrowserBookmarkRow[]>([]);
  const [agent, setAgent] = useState("");

  useEffect(() => {
    setAgent(typeof navigator !== "undefined" ? navigator.userAgent : "");
  }, []);

  const frameUrl = loadedUrl;
  const canBack = nav.index > 0;
  const canForward = nav.index < nav.entries.length - 1;
  const saved = !isInternalUrl(liveUrl) && bookmarks.some((b) => b.url === liveUrl);

  const refreshBookmarks = useCallback(async () => {
    const b = await listBookmarks();
    setBookmarks(b);
  }, []);

  useEffect(() => {
    void refreshBookmarks();
  }, [refreshBookmarks]);

  useEffect(() => {
    setLiveUrl(frameUrl);
    setAddress(frameUrl === GOOGLE_HOME ? "" : frameUrl);
  }, [frameUrl]);

  const navigateToUrl = useCallback((rawUrl: string, query?: string) => {
    const url = normalizeBrowserUrl(rawUrl);
    if (!isProxyable(url) || isBlockedUrl(url)) {
      toast.error("That site is blocked in Coolerup Browser.");
      return;
    }
    setNav((prev) => appendBrowserAddress(prev, url));
    setLoadedUrl(url);
    setLiveUrl(url);
    setAddress(url === GOOGLE_HOME ? "" : url);
    void saveHistory(query ? { url, query } : { url });
  }, []);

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
    if (!auth.user?.id || !liveUrl || isBlockedUrl(liveUrl)) return;
    const detected = detectExternalVideoSource(liveUrl);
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
  }, [auth.user?.id, liveUrl]);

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

  // Update the address bar when a proxied page navigates internally without
  // remounting the active iframe.
  const lastFrameUrl = useRef<string | null>(null);
  const handleFrameAddressChange = useCallback((url: string) => {
    if (!isProxyable(url) || isBlockedUrl(url)) return;
    setLiveUrl(url);
    setAddress(url === GOOGLE_HOME ? "" : url);
    if (lastFrameUrl.current === url) return;
    lastFrameUrl.current = url;
    setNav((prev) => {
      const current = prev.entries[prev.index];
      if (current?.replace(/\/$/, "") === url.replace(/\/$/, "")) return prev;
      return appendBrowserAddress(prev, url);
    });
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

  const goBack = () => {
    if (!canBack) return;
    setLoadedUrl(nav.entries[nav.index - 1] ?? GOOGLE_HOME);
    setNav((prev) => ({ ...prev, index: Math.max(0, prev.index - 1) }));
  };

  const goForward = () => {
    if (!canForward) return;
    setLoadedUrl(nav.entries[nav.index + 1] ?? GOOGLE_HOME);
    setNav((prev) => ({ ...prev, index: Math.min(prev.entries.length - 1, prev.index + 1) }));
  };

  const goHome = () => {
    if (frameUrl === GOOGLE_HOME) {
      setReloadKey((k) => k + 1);
      return;
    }
    navigateToUrl(GOOGLE_HOME);
  };

  const saveCurrent = async () => {
    if (!liveUrl || isInternalUrl(liveUrl)) return;
    if (!auth.user) {
      void auth.signIn();
      return;
    }
    const ok = await addBookmark(liveUrl, displayTitle(liveUrl));
    if (ok) {
      toast.success("Saved to Coolerup bookmarks");
      await refreshBookmarks();
    } else {
      toast.error("Could not save that site.");
    }
  };

  const embedSrc = embedUrlFor(frameUrl);
  const directFrame = isEmbeddable(frameUrl) && !embedSrc;
  const chromeHref = chromeLaunchUrl(liveUrl, agent);

  const openExternalChrome = () => {
    const href = chromeLaunchUrl(
      liveUrl,
      typeof navigator !== "undefined" ? navigator.userAgent : agent,
    );
    if (!href) {
      toast.error("That website is blocked or its address is invalid.");
      return;
    }
    if (href.startsWith("https:") || href.startsWith("http:")) {
      window.open(href, "_blank", "noopener,noreferrer");
    } else {
      window.location.assign(href);
    }
  };

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-background text-foreground">
      {/* Compact Google browser bar */}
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

          <button
            type="button"
            onClick={goHome}
            aria-label="Google"
            className="flex shrink-0 items-center gap-1.5 text-sm font-black tracking-tight text-white"
          >
            <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-white text-black">
              <Globe2 className="h-4 w-4" />
            </span>
            <span className="hidden sm:inline">Google</span>
          </button>

          <form
            onSubmit={submit}
            className="mx-1 flex min-w-0 flex-1 items-center gap-2 rounded-full bg-white px-3 ring-1 ring-border"
          >
            <Button
              type="submit"
              variant="ghost"
              size="icon"
              aria-label="Search Google or go to website"
              className="h-7 w-7 shrink-0 text-background"
            >
              <Search className="h-4 w-4" />
            </Button>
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

          <div className="hidden shrink-0 items-center gap-0.5 md:flex">
            <button
              type="button"
              onClick={goBack}
              disabled={!canBack}
              aria-label="Back"
              className="flex h-8 w-8 items-center justify-center rounded-full text-white disabled:opacity-35"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={goForward}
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
              className={`flex h-8 w-8 items-center justify-center rounded-full ${
                saved ? "text-amber-300" : "text-white"
              }`}
            >
              <Star className={`h-4 w-4 ${saved ? "fill-current" : ""}`} />
            </button>
            <button
              type="button"
              onClick={() => void navigate({ to: "/browser/history" })}
              aria-label="History"
              className="flex h-8 w-8 items-center justify-center rounded-full text-white"
            >
              <Clock className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => void navigate({ to: "/browser/bookmarks" })}
              aria-label="Bookmarks"
              className="flex h-8 w-8 items-center justify-center rounded-full text-white"
            >
              <Bookmark className="h-4 w-4" />
            </button>
            {chromeHref && (
              <button
                type="button"
                onClick={openExternalChrome}
                aria-label="Open in Chrome"
                title="Open in Chrome"
                className="flex h-8 items-center gap-1 rounded-full px-2 text-xs font-semibold text-white hover:bg-white/10"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>Chrome</span>
              </button>
            )}
            {isProxyable(liveUrl) && (
              <a
                href={liveUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Open in regular browser"
                title="Open in regular browser"
                className="flex h-8 items-center rounded-full px-2 text-xs font-medium text-white/80 hover:bg-white/10 hover:text-white"
              >
                Browser
              </a>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-0.5 md:hidden">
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
          </div>
        </div>

        {/* Mobile navigation & quick Chrome / browser controls */}
        <div className="flex items-center justify-between border-t border-border/50 px-2.5 py-1 md:hidden">
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={goBack}
              disabled={!canBack}
              aria-label="Back"
              className="flex h-7 w-7 items-center justify-center rounded-full text-white disabled:opacity-35"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={goForward}
              disabled={!canForward}
              aria-label="Forward"
              className="flex h-7 w-7 items-center justify-center rounded-full text-white disabled:opacity-35"
            >
              <ArrowRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => void saveCurrent()}
              aria-label={saved ? "Saved" : "Save bookmark"}
              className={`flex h-7 w-7 items-center justify-center rounded-full ${
                saved ? "text-amber-300" : "text-white"
              }`}
            >
              <Star className={`h-4 w-4 ${saved ? "fill-current" : ""}`} />
            </button>
            <button
              type="button"
              onClick={() => void navigate({ to: "/browser/history" })}
              aria-label="History"
              className="flex h-7 w-7 items-center justify-center rounded-full text-white"
            >
              <Clock className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => void navigate({ to: "/browser/bookmarks" })}
              aria-label="Bookmarks"
              className="flex h-7 w-7 items-center justify-center rounded-full text-white"
            >
              <Bookmark className="h-4 w-4" />
            </button>
          </div>
          <div className="flex items-center gap-2 text-xs">
            {chromeHref && (
              <button
                type="button"
                onClick={openExternalChrome}
                aria-label="Open in Chrome"
                className="flex items-center gap-1 rounded-full px-2 py-1 font-semibold text-white hover:bg-white/10"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>Open in Chrome</span>
              </button>
            )}
            {isProxyable(liveUrl) && (
              <a
                href={liveUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Open in regular browser"
                className="rounded-full px-2 py-1 text-white/80 hover:bg-white/10 hover:text-white"
              >
                Browser
              </a>
            )}
          </div>
        </div>
      </header>

      {/* Full-screen Google / Web viewport */}
      <div className="relative min-h-0 flex-1 bg-white">
        {isBlockedUrl(frameUrl) ? (
          <BlockedView url={frameUrl} />
        ) : isTrustedNetflixAddress(frameUrl) ? (
          <NetflixBrowserLink url={frameUrl} />
        ) : directFrame ? (
          <iframe
            key={`${frameUrl}-${reloadKey}`}
            src={frameUrl}
            title={
              frameUrl === GOOGLE_HOME || frameUrl.startsWith("https://www.google.com/")
                ? "Google — Coolerup Browser"
                : `${displayTitle(frameUrl)} — Coolerup Browser`
            }
            className="h-full w-full border-0 bg-white"
            referrerPolicy="no-referrer"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-presentation"
            allow="clipboard-write; encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
          />
        ) : embedSrc ? (
          <iframe
            key={`${frameUrl}-${reloadKey}`}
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
            url={frameUrl}
            reloadKey={reloadKey}
            userId={auth.user?.id ?? null}
            onAddressChange={handleFrameAddressChange}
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

function SiteView({
  url,
  reloadKey,
  userId,
  onAddressChange,
}: {
  url: string;
  reloadKey: number;
  userId: string | null;
  onAddressChange: (url: string) => void;
}) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const lastTarget = useRef<string>(url);
  const [status, setStatus] = useState<"loading" | "ready">("loading");
  const [sessionState, setSessionState] = useState<"pending" | "ready" | "error">("pending");
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setSessionState("pending");
    void ensureBrowserProxySession(userId, { force: reloadKey > 0 || retryTick > 0 }).then((ok) => {
      if (cancelled) return;
      setSessionState(ok ? "ready" : "error");
    });
    return () => {
      cancelled = true;
    };
  }, [userId, reloadKey, retryTick]);

  useEffect(() => {
    lastTarget.current = url;
    setStatus("loading");
  }, [url, reloadKey, retryTick]);

  // Never let a stalled third-party script keep the loading veil over a painted page.
  useEffect(() => {
    if (status !== "loading" || sessionState !== "ready") return;
    const timer = window.setTimeout(() => setStatus("ready"), 5000);
    return () => window.clearTimeout(timer);
  }, [status, sessionState, url, reloadKey]);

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
        setStatus("ready");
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

  if (sessionState === "error") {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 bg-background px-6 text-center text-white">
        <Globe2 className="h-9 w-9 text-white/80" />
        <p className="text-sm font-bold">Could not start browser session</p>
        <p className="max-w-sm text-xs text-white/60">
          Tap Retry to load {hostLabel(url)} inside Coolerup, or open it directly in your browser.
        </p>
        <div className="mt-1 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setRetryTick((t) => t + 1)}
            className="rounded-full bg-white px-4 py-2 text-xs font-bold text-black"
          >
            Retry
          </button>
          {isProxyable(url) && (
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-full border border-white/25 px-4 py-2 text-xs font-bold text-white"
            >
              Open directly
            </a>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="relative h-full w-full bg-white">
      {(sessionState === "pending" || status === "loading") && (
        <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-background/90">
          <Loader2 className="h-6 w-6 animate-spin text-white" />
          <p className="text-xs text-white/70">Opening {hostLabel(url)} in Coolerup…</p>
        </div>
      )}
      {sessionState === "ready" && (
        <iframe
          ref={frameRef}
          key={`${url}-${reloadKey}-${retryTick}`}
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

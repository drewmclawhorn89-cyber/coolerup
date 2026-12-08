import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  ExternalLink,
  Home,
  Loader2,
  LogIn,
  RotateCw,
  Search,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { proxyUrlFor, targetFromProxyUrl } from "@/lib/browserProxy";
import { ensureBrowserProxySession } from "@/lib/browserProxySession";
import {
  NETFLIX_HOME_URL,
  NETFLIX_LOGIN_URL,
  NETFLIX_MY_LIST_URL,
  formatNetflixDisplayUrl,
  isTrustedNetflixAddress,
  resolveNetflixBarInput,
} from "@/lib/netflix";

export const Route = createFileRoute("/netflix")({
  staticData: { sitemap: true },
  head: () => ({
    meta: [
      { title: "Netflix — Coolerup" },
      { name: "description", content: "Use Netflix directly inside Coolerup." },
      { property: "og:title", content: "Netflix — Coolerup" },
      { property: "og:description", content: "Use Netflix directly inside Coolerup." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
    links: [{ rel: "canonical", href: "https://coolerloop.app/netflix" }],
  }),
  component: NetflixPage,
});

/**
 * Dedicated in-app Netflix view (its own screen outside Coolerup Browser),
 * running real Netflix inside Coolerup with a shared login session so once
 * signed in it stays signed in across visitors.
 */
function NetflixPage() {
  const auth = useAuth();
  const frameRef = useRef<HTMLIFrameElement>(null);

  const [nav, setNav] = useState<{ entries: string[]; index: number }>({
    entries: [NETFLIX_HOME_URL],
    index: 0,
  });
  const [liveAddress, setLiveAddress] = useState(NETFLIX_HOME_URL);
  const [barInput, setBarInput] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [passReady, setPassReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void ensureBrowserProxySession(auth.user?.id ?? null, { force: reloadKey > 0 }).finally(() => {
      if (!cancelled) setPassReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [auth.user?.id, reloadKey]);

  const currentFrameTarget = nav.entries[nav.index] ?? NETFLIX_HOME_URL;
  const canBack = nav.index > 0;
  const canForward = nav.index < nav.entries.length - 1;

  const navigateInApp = useCallback(
    (nextUrl: string) => {
      setLoading(true);
      setLiveAddress(nextUrl);
      setNav((prev) => {
        const sliced = prev.entries.slice(0, prev.index + 1);
        if (sliced[sliced.length - 1] === nextUrl) return prev;
        const entries = [...sliced, nextUrl];
        return { entries, index: entries.length - 1 };
      });
      if (currentFrameTarget === nextUrl) {
        setReloadKey((k) => k + 1);
      }
    },
    [currentFrameTarget],
  );

  const goBack = () => {
    if (!canBack) return;
    const nextIdx = nav.index - 1;
    const nextUrl = nav.entries[nextIdx] ?? NETFLIX_HOME_URL;
    setLoading(true);
    setNav((prev) => ({ ...prev, index: nextIdx }));
    setLiveAddress(nextUrl);
  };

  const goForward = () => {
    if (!canForward) return;
    const nextIdx = nav.index + 1;
    const nextUrl = nav.entries[nextIdx] ?? NETFLIX_HOME_URL;
    setLoading(true);
    setNav((prev) => ({ ...prev, index: nextIdx }));
    setLiveAddress(nextUrl);
  };

  const reloadFrame = () => {
    setLoading(true);
    const frame = frameRef.current;
    if (frame) {
      frame.src = proxyUrlFor(liveAddress || currentFrameTarget);
    } else {
      setReloadKey((k) => k + 1);
    }
  };

  // Follow SPA pushState/replaceState navigations reported by PROXY_SHIM inside Netflix.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.source !== frameRef.current?.contentWindow) return;
      const data = event.data as { coolerupAddress?: unknown } | null;
      if (
        data &&
        typeof data.coolerupAddress === "string" &&
        isTrustedNetflixAddress(data.coolerupAddress)
      ) {
        setLiveAddress(data.coolerupAddress);
        setLoading(false);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  // Never leave the loading overlay stuck over a rendered page.
  useEffect(() => {
    if (!loading) return;
    const timer = window.setTimeout(() => setLoading(false), 5000);
    return () => window.clearTimeout(timer);
  }, [loading]);

  const onFrameLoad = () => {
    setLoading(false);
    try {
      const href = frameRef.current?.contentWindow?.location.href;
      const target = href ? targetFromProxyUrl(href) : null;
      if (target && isTrustedNetflixAddress(target)) setLiveAddress(target);
    } catch {
      /* ignore cross-origin access */
    }
  };

  const onBarSubmit = (e: FormEvent) => {
    e.preventDefault();
    const resolved = resolveNetflixBarInput(barInput);
    if (!resolved) return;
    setBarInput("");
    navigateInApp(resolved);
  };

  const iconBtn =
    "flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/10 text-white disabled:opacity-35";

  const onMyList = liveAddress.includes("/my-list");
  const onLogin = liveAddress.includes("/login");
  const onHome = !onMyList && !onLogin;

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-black text-white">
      {/* Dedicated Netflix in-app top bar */}
      <header className="shrink-0 border-b border-white/10 bg-black px-3 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            <Link to="/" aria-label="Back to feed" className={iconBtn}>
              <ArrowLeft className="size-4" />
            </Link>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E50914] px-2.5 py-1 text-xs font-black tracking-tight text-white">
              N Netflix
            </span>
            <button
              type="button"
              onClick={() => navigateInApp(NETFLIX_HOME_URL)}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${
                onHome ? "bg-white text-black" : "bg-white/10 text-white"
              }`}
            >
              <Home className="size-3" /> Home
            </button>
            <button
              type="button"
              onClick={() => navigateInApp(NETFLIX_MY_LIST_URL)}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${
                onMyList ? "bg-white text-black" : "bg-white/10 text-white"
              }`}
            >
              <Bookmark className="size-3" /> My List
            </button>
            <button
              type="button"
              onClick={() => navigateInApp(NETFLIX_LOGIN_URL)}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${
                onLogin ? "bg-white text-black" : "bg-white/10 text-white"
              }`}
            >
              <LogIn className="size-3" /> Sign In
            </button>
          </div>

          <a
            href={liveAddress}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Open Netflix outside Coolerup"
            title="Open outside Coolerup"
            className={iconBtn}
          >
            <ExternalLink className="size-3.5" />
          </a>
        </div>

        {/* Navigation + Netflix search bar */}
        <div className="mx-auto mt-2 flex max-w-5xl items-center gap-1.5">
          <button
            type="button"
            onClick={goBack}
            disabled={!canBack}
            aria-label="Back"
            className={iconBtn}
          >
            <ArrowLeft className="size-4" />
          </button>
          <button
            type="button"
            onClick={goForward}
            disabled={!canForward}
            aria-label="Forward"
            className={iconBtn}
          >
            <ArrowRight className="size-4" />
          </button>
          <button
            type="button"
            onClick={reloadFrame}
            aria-label="Reload Netflix"
            className={iconBtn}
          >
            <RotateCw className="size-3.5" />
          </button>
          <form
            onSubmit={onBarSubmit}
            className="flex min-w-0 flex-1 items-center gap-1.5 rounded-full bg-white/10 px-3 py-1"
          >
            <Search className="size-3.5 shrink-0 text-white/60" />
            <input
              value={barInput}
              onChange={(e) => setBarInput(e.target.value)}
              placeholder={formatNetflixDisplayUrl(liveAddress)}
              aria-label="Search Netflix or paste Netflix link"
              className="min-w-0 flex-1 bg-transparent text-xs text-white outline-none placeholder:text-white/55"
            />
            {barInput.trim() && (
              <button
                type="submit"
                className="shrink-0 rounded-full bg-[#E50914] px-2.5 py-0.5 text-[11px] font-bold text-white"
              >
                Go
              </button>
            )}
          </form>
        </div>
      </header>

      {/* Full-screen live Netflix app viewport */}
      <div className="relative min-h-0 flex-1 bg-black pb-[env(safe-area-inset-bottom)]">
        {loading && (
          <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-2.5 bg-black/95 text-white">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#E50914] text-2xl font-black text-white">
              N
            </div>
            <Loader2 className="size-5 animate-spin text-[#E50914]" />
            <p className="text-xs font-semibold text-white/80">Opening Netflix in Coolerup…</p>
          </div>
        )}
        {passReady && (
          <iframe
            ref={frameRef}
            key={`${currentFrameTarget}-${reloadKey}`}
            src={proxyUrlFor(currentFrameTarget)}
            title="Netflix inside Coolerup"
            className="h-full w-full border-0 bg-black"
            referrerPolicy="no-referrer"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-presentation allow-downloads"
            allow="clipboard-write; encrypted-media; picture-in-picture; fullscreen; autoplay"
            allowFullScreen
            onLoad={onFrameLoad}
          />
        )}
      </div>
    </div>
  );
}

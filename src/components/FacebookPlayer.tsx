import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { buildFacebookEmbedUrl, normalizeFacebookVideoUrl } from "@/lib/facebook";
import { loadFacebookSdk } from "@/lib/facebookSdk";
import { createWatchDurationTracker } from "@/lib/watchHistory";

type FbVideoInstance = {
  subscribe?: (event: string, cb: () => void) => void;
};

/**
 * The real Facebook player (official SDK `fb-video`). If the SDK is blocked
 * (ad blocker, offline) it falls back to Facebook's plugin iframe.
 */
export function FacebookPlayer({
  url,
  title = "Facebook video",
  onFirstPlay,
  onWatchThreshold,
}: {
  url: string;
  title?: string;
  onFirstPlay?: () => void;
  onWatchThreshold?: () => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "fallback">("loading");
  const callbacks = useRef({ onFirstPlay, onWatchThreshold });
  callbacks.current = { onFirstPlay, onWatchThreshold };

  const safeUrl = normalizeFacebookVideoUrl(url) ?? url;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;
    let counted = false;
    let playing = false;
    let unsubSdk: (() => void) | null = null;
    const tracker = createWatchDurationTracker({
      onTrigger: () => callbacks.current.onWatchThreshold?.(),
    });
    const syncTracker = () => {
      if (playing && document.visibilityState === "visible") tracker.start();
      else tracker.pause();
    };
    document.addEventListener("visibilitychange", syncTracker);

    setState("loading");
    const width = Math.min(Math.max(Math.round(host.clientWidth) || 500, 220), 500);
    host.innerHTML = "";
    const el = document.createElement("div");
    el.className = "fb-video";
    el.setAttribute("data-href", safeUrl);
    el.setAttribute("data-width", String(width));
    el.setAttribute("data-show-text", "false");
    el.setAttribute("data-allowfullscreen", "true");
    el.setAttribute("data-autoplay", "false");
    host.appendChild(el);

    loadFacebookSdk()
      .then((FB) => {
        if (cancelled) return;
        const onReady = (payload: unknown) => {
          if (cancelled || !payload || typeof payload !== "object") return;
          const msg = payload as { type?: string; id?: string; instance?: FbVideoInstance };
          if (msg.type !== "video" || !msg.instance?.subscribe) return;
          msg.instance.subscribe("startedPlaying", () => {
            if (cancelled) return;
            playing = true;
            if (!counted) {
              counted = true;
              callbacks.current.onFirstPlay?.();
            }
            syncTracker();
          });
          msg.instance.subscribe("paused", () => {
            playing = false;
            syncTracker();
          });
          msg.instance.subscribe("finishedPlaying", () => {
            playing = false;
            syncTracker();
          });
        };
        if (FB.Event?.subscribe) {
          FB.Event.subscribe("xfbml.ready", onReady);
          unsubSdk = () => FB.Event?.unsubscribe?.("xfbml.ready", onReady);
        }
        FB.XFBML.parse(host);
        setState("ready");
        // If Facebook rendered nothing after a while (blocked), show the iframe.
        window.setTimeout(() => {
          if (!cancelled && !host.querySelector("iframe")) setState("fallback");
        }, 6000);
      })
      .catch(() => {
        if (!cancelled) setState("fallback");
      });

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", syncTracker);
      tracker.dispose();
      unsubSdk?.();
    };
  }, [safeUrl]);

  if (state === "fallback") {
    return (
      <iframe
        title={title}
        src={buildFacebookEmbedUrl(safeUrl)}
        className="aspect-video w-full rounded-lg border-0 bg-black"
        loading="lazy"
        allow="autoplay; clipboard-write; encrypted-media; picture-in-picture; web-share"
        referrerPolicy="strict-origin-when-cross-origin"
        allowFullScreen
      />
    );
  }
  return (
    <div className="relative flex min-h-[200px] w-full justify-center overflow-hidden rounded-lg bg-black">
      {state === "loading" && (
        <Loader2 className="absolute top-1/2 size-6 -translate-y-1/2 animate-spin text-white/60" />
      )}
      <div ref={hostRef} className="w-full [&_.fb-video]:mx-auto" />
    </div>
  );
}

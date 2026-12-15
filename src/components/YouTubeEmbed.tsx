import { useEffect, useRef } from "react";
import { loadPlayerApi } from "@/lib/youtubeDurationProbe";
import { createWatchDurationTracker } from "@/lib/watchHistory";

/** Official YouTube player: count actual playback, never iframe loads or ads. */
export function YouTubeEmbed({ videoId, title, onFirstPlay, onWatchThreshold }: {
  videoId: string;
  title: string;
  onFirstPlay: () => void;
  onWatchThreshold: () => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const callbacks = useRef({ onFirstPlay, onWatchThreshold });
  callbacks.current = { onFirstPlay, onWatchThreshold };
  useEffect(() => {
    let disposed = false;
    let counted = false;
    let playing = false;
    const tracker = createWatchDurationTracker({
      onTrigger: () => callbacks.current.onWatchThreshold(),
    });
    const sync = () => {
      if (playing && document.visibilityState === "visible") tracker.start();
      else tracker.pause();
    };
    document.addEventListener("visibilitychange", sync);
    void loadPlayerApi().then((api) => {
      if (disposed || !frame.current) return;
      new api.Player(frame.current, {
        videoId,
        playerVars: { autoplay: 1, mute: 0, playsinline: 1, rel: 0 },
        events: {
          onReady: ({ target }) => {
            target.unMute?.();
            target.playVideo?.();
          },
          onStateChange: ({ data }) => {
            if (disposed) return;
            playing = data === 1;
            if (playing && !counted) {
              counted = true;
              callbacks.current.onFirstPlay();
            }
            sync();
          },
          onError: () => { playing = false; sync(); },
        },
      });
    }).catch(() => { /* The iframe still works if the API is blocked. */ });
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", sync);
      tracker.dispose();
      // React owns and removes the iframe; late API events are ignored above.
    };
  }, [videoId]);

  return <iframe
    ref={frame}
    className="h-full w-full"
    title={title}
    src={`https://www.youtube.com/embed/${encodeURIComponent(videoId)}?enablejsapi=1&autoplay=1&mute=0&rel=0&playsinline=1`}
    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
    referrerPolicy="strict-origin-when-cross-origin"
    allowFullScreen
  />;
}
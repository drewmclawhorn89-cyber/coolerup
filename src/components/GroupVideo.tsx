import { useEffect, useRef, useState } from "react";
import { Volume2, VolumeX } from "lucide-react";
import { playMediaWithChosenSound } from "@/lib/videoAudioSync";

/**
 * Inline player for videos posted inside groups.
 *
 * Group posts are a feed, so the visible video starts automatically with sound.
 * The sound control changes volume; it is never required to begin playback.
 */
export function GroupVideo({
  src,
  className = "",
  poster,
}: {
  src: string;
  className?: string;
  poster?: string;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [muted, setMuted] = useState(false);
  const [failed, setFailed] = useState(false);

  // Autoplay only while the clip is actually on screen, so a long group feed
  // doesn't end up with a dozen videos decoding at once.
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;

    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.5) {
            void playMediaWithChosenSound(el, muted).catch(() => {
              /* The browser may block audible autoplay; never force a muted fallback. */
            });
          } else if (!el.paused) {
            el.pause();
          }
        }
      },
      { threshold: [0, 0.5, 1] },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [src, muted]);

  useEffect(() => {
    const el = ref.current;
    if (el) el.muted = muted;
  }, [muted]);

  const toggleSound = () => {
    const el = ref.current;
    if (!el) return;
    if (el.paused) {
      el.muted = false;
      setMuted(false);
      void playMediaWithChosenSound(el, false).catch(() => undefined);
      return;
    }
    setMuted((m) => !m);
  };

  if (failed) {
    return (
      <div
        className={`flex h-48 items-center justify-center bg-black text-[12px] text-gray-400 ${className}`}
      >
        This video couldn't be loaded.
      </div>
    );
  }

  return (
    <div className={`relative bg-black ${className}`}>
      <video
        ref={ref}
        src={src}
        poster={poster}
        autoPlay
        playsInline
        loop
        muted={muted}
        preload="auto"
        controls={false}
        onClick={toggleSound}
        onError={() => setFailed(true)}
        className="max-h-[70vh] w-full bg-black object-contain"
      />
      <button
        type="button"
        onClick={toggleSound}
        aria-label={muted ? "Unmute video" : "Mute video"}
        className="absolute bottom-3 right-3 rounded-full bg-black/70 p-2 text-white backdrop-blur"
      >
        {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
      </button>
    </div>
  );
}

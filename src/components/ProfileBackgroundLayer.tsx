import { useEffect, useRef, useState } from "react";
import { Volume2, VolumeX } from "lucide-react";
import {
  needsContrastOverlay,
  normalizeHexColor,
  resolveBackgroundMediaUrl,
  sanitizeMediaUrl,
  type ProfileCustomization,
} from "@/lib/profileCustomization";

type Props = {
  customization: Pick<
    ProfileCustomization,
    "background_type" | "background_value" | "background_color" | "text_color"
  >;
  className?: string;
  /** Mute background video temporarily when another audio player (post video, story, profile song) is open. */
  externalMuted?: boolean;
  /** Render the floating Tap-for-sound / Sound-on toggle button for video backgrounds. */
  showSoundToggle?: boolean;
  /** Shift sound button down under ProfileCover's top-right cover mute button so they stack vertically. */
  stackBelowCoverSound?: boolean;
};

function directPlayableUrl(raw: string | null | undefined): string | null {
  const clean = sanitizeMediaUrl(raw);
  if (!clean) return null;
  if (clean.includes("/object/public/videos/")) return null;
  if (/^(https?:|blob:|data:)/i.test(clean)) return clean;
  return null;
}

function tryPlayVideoWithFallback(el: HTMLVideoElement, onAutoMuted: () => void) {
  el.playsInline = true;
  try {
    const attempt = el.play?.();
    if (attempt && typeof attempt.catch === "function") {
      attempt.catch(() => {
        if (!el.muted) {
          el.defaultMuted = true;
          el.muted = true;
          el.volume = 0;
          onAutoMuted();
          const fallback = el.play?.();
          if (fallback && typeof fallback.catch === "function") fallback.catch(() => {});
        }
      });
    }
  } catch {
    /* autoplay unsupported */
  }
}

/**
 * Renders the profile page's own background layer (`default`, `color`, `image`,
 * or `video`) strictly scoped inside the profile container. Supports audible
 * background video playback with automatic muted fallback + tap-to-unmute toggle.
 */
export function ProfileBackgroundLayer({
  customization,
  className = "",
  externalMuted = false,
  showSoundToggle = true,
  stackBelowCoverSound = false,
}: Props) {
  const bgType = customization.background_type;
  const rawVal = customization.background_value;
  const direct = directPlayableUrl(rawVal);
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(direct);
  const [mediaFailed, setMediaFailed] = useState(false);
  const [muted, setMuted] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    setMuted(false);
  }, [bgType, rawVal]);

  useEffect(() => {
    let alive = true;
    setMediaFailed(false);
    if ((bgType !== "image" && bgType !== "video") || !rawVal) {
      setResolvedUrl(null);
      return;
    }
    if (direct) {
      setResolvedUrl(direct);
      return;
    }
    void resolveBackgroundMediaUrl(rawVal)
      .then((u) => {
        if (alive) setResolvedUrl(u);
      })
      .catch(() => {
        if (alive) setResolvedUrl(null);
      });
    return () => {
      alive = false;
    };
  }, [bgType, rawVal, direct]);

  const activeMediaUrl = mediaFailed ? null : (resolvedUrl ?? direct);
  const effectiveMuted = muted || Boolean(externalMuted);

  useEffect(() => {
    if (bgType !== "video" || !activeMediaUrl || mediaFailed) return;
    const el = videoRef.current;
    if (!el) return;
    el.defaultMuted = effectiveMuted;
    el.muted = effectiveMuted;
    el.volume = effectiveMuted ? 0 : 1;
    tryPlayVideoWithFallback(el, () => setMuted(true));
  }, [bgType, activeMediaUrl, mediaFailed, effectiveMuted]);

  const handleToggleSound = () => {
    const nextMuted = !muted;
    setMuted(nextMuted);
    const el = videoRef.current;
    if (!el) return;
    const domMuted = nextMuted || Boolean(externalMuted);
    el.defaultMuted = domMuted;
    el.muted = domMuted;
    el.volume = domMuted ? 0 : 1;
    el.playsInline = true;
    if (!domMuted) {
      try {
        const p = el.play?.();
        if (p && typeof p.catch === "function") {
          p.catch(() => {
            el.defaultMuted = true;
            el.muted = true;
            el.volume = 0;
            setMuted(true);
            const fallback = el.play?.();
            if (fallback && typeof fallback.catch === "function") fallback.catch(() => {});
          });
        }
      } catch {
        /* autoplay unsupported */
      }
    }
  };

  const bgColor =
    bgType === "color" ? normalizeHexColor(customization.background_color, "#000000") : "#000000";
  const isMediaBg = bgType === "image" || bgType === "video";
  const showScrim = needsContrastOverlay(customization);
  const hasVideo = bgType === "video" && Boolean(activeMediaUrl);

  return (
    <>
      <div
        data-testid="profile-background-layer"
        aria-hidden="true"
        className={`pointer-events-none fixed inset-0 z-0 w-full overflow-hidden ${className}`}
        style={{ backgroundColor: bgColor }}
      >
        {bgType === "image" && activeMediaUrl && (
          <img
            src={activeMediaUrl}
            alt=""
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setMediaFailed(true)}
            className="h-full w-full object-cover"
          />
        )}

        {hasVideo && activeMediaUrl && (
          <video
            ref={videoRef}
            data-testid="profile-background-video"
            src={activeMediaUrl}
            autoPlay
            loop
            muted={effectiveMuted}
            playsInline
            disablePictureInPicture
            preload="auto"
            onLoadedData={() => {
              const el = videoRef.current;
              if (!el) return;
              el.defaultMuted = effectiveMuted;
              el.muted = effectiveMuted;
              el.volume = effectiveMuted ? 0 : 1;
              tryPlayVideoWithFallback(el, () => setMuted(true));
            }}
            onError={() => setMediaFailed(true)}
            className="h-full w-full object-cover"
          />
        )}

        {showScrim && (
          <div
            data-testid="profile-contrast-overlay"
            className={isMediaBg ? "absolute inset-0 bg-black/15" : "absolute inset-0 bg-black/45"}
          />
        )}
      </div>

      {showSoundToggle && hasVideo && (
        <button
          type="button"
          data-testid="profile-background-sound-toggle"
          onClick={handleToggleSound}
          aria-label={
            muted
              ? "Turn on background video sound"
              : externalMuted
                ? "Background video sound paused"
                : "Mute background video sound"
          }
          title={
            muted
              ? "Turn on background video sound"
              : externalMuted
                ? "Background video sound paused"
                : "Mute background video sound"
          }
          className={`fixed right-3 ${
            stackBelowCoverSound
              ? "top-[calc(max(0.75rem,env(safe-area-inset-top))+3.25rem)]"
              : "top-[max(0.75rem,env(safe-area-inset-top))]"
          } z-30 inline-flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm`}
        >
          {muted || externalMuted ? (
            <VolumeX className="h-4 w-4 shrink-0" aria-hidden />
          ) : (
            <Volume2 className="h-4 w-4 shrink-0" aria-hidden />
          )}
        </button>
      )}
    </>
  );
}

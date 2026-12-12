import { useEffect, useRef, useState } from "react";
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
};

function directPlayableUrl(raw: string | null | undefined): string | null {
  const clean = sanitizeMediaUrl(raw);
  if (!clean) return null;
  if (clean.includes("/object/public/videos/")) return null;
  if (/^(https?:|blob:|data:)/i.test(clean)) return clean;
  return null;
}

/**
 * Renders the profile page's own background layer (`default`, `color`, `image`,
 * or `video`) strictly scoped inside the profile container. Automatically adds
 * a subtle dark contrast scrim when background contrast would make text hard to read.
 */
export function ProfileBackgroundLayer({ customization, className = "" }: Props) {
  const bgType = customization.background_type;
  const rawVal = customization.background_value;
  const direct = directPlayableUrl(rawVal);
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(direct);
  const [mediaFailed, setMediaFailed] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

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

  useEffect(() => {
    if (bgType !== "video" || !resolvedUrl || mediaFailed) return;
    const el = videoRef.current;
    if (!el) return;
    el.defaultMuted = true;
    el.muted = true;
    el.playsInline = true;
    try {
      const p = el.play?.();
      if (p && typeof p.catch === "function") p.catch(() => {});
    } catch {
      /* autoplay unsupported */
    }
  }, [bgType, resolvedUrl, mediaFailed]);

  const activeMediaUrl = mediaFailed ? null : (resolvedUrl ?? direct);
  const bgColor =
    bgType === "color" ? normalizeHexColor(customization.background_color, "#000000") : "#000000";
  const isMediaBg = bgType === "image" || bgType === "video";
  const showScrim = needsContrastOverlay(customization);

  return (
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

      {bgType === "video" && activeMediaUrl && (
        <video
          ref={videoRef}
          src={activeMediaUrl}
          autoPlay
          loop
          muted
          playsInline
          disablePictureInPicture
          preload="auto"
          onLoadedData={() => {
            const el = videoRef.current;
            if (!el) return;
            el.defaultMuted = true;
            el.muted = true;
            el.playsInline = true;
            try {
              const p = el.play?.();
              if (p && typeof p.catch === "function") p.catch(() => {});
            } catch {
              /* autoplay unsupported */
            }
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
  );
}

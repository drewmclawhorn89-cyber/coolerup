import { useEffect, useState } from "react";
import {
  needsContrastOverlay,
  normalizeHexColor,
  resolveBackgroundMediaUrl,
  type ProfileCustomization,
} from "@/lib/profileCustomization";

type Props = {
  customization: Pick<
    ProfileCustomization,
    "background_type" | "background_value" | "background_color" | "text_color"
  >;
  className?: string;
};

/**
 * Renders the profile page's own background layer (`default`, `color`, `image`,
 * or `video`) strictly scoped inside the profile container. Automatically adds
 * a subtle dark contrast scrim when background contrast would make text hard to read.
 */
export function ProfileBackgroundLayer({ customization, className = "" }: Props) {
  const bgType = customization.background_type;
  const rawVal = customization.background_value;
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);
  const [mediaFailed, setMediaFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    setMediaFailed(false);
    if ((bgType !== "image" && bgType !== "video") || !rawVal) {
      setResolvedUrl(null);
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
  }, [bgType, rawVal]);

  const bgColor =
    bgType === "color" ? normalizeHexColor(customization.background_color, "#000000") : "#000000";
  const showScrim = needsContrastOverlay(customization);

  return (
    <div
      data-testid="profile-background-layer"
      aria-hidden="true"
      className={`pointer-events-none fixed inset-0 z-0 overflow-hidden ${className}`}
      style={{ backgroundColor: bgColor }}
    >
      {bgType === "image" && resolvedUrl && !mediaFailed && (
        <img
          src={resolvedUrl}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setMediaFailed(true)}
          className="h-full w-full object-cover"
        />
      )}

      {bgType === "video" && resolvedUrl && !mediaFailed && (
        <video
          src={resolvedUrl}
          autoPlay
          loop
          muted
          playsInline
          preload="metadata"
          onError={() => setMediaFailed(true)}
          className="h-full w-full object-cover"
        />
      )}

      {showScrim && (
        <div
          data-testid="profile-contrast-overlay"
          className="absolute inset-0 bg-black/60 backdrop-blur-[2px]"
        />
      )}
    </div>
  );
}

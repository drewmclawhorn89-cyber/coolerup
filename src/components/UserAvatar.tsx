import { useEffect, useState } from "react";
import { useCompressedThumbnail } from "@/lib/thumbnailCache";
import { loadUserAvatar, normalizeAvatarHandle, safeResolveAvatarUrl } from "@/lib/userAvatars";
import { cn } from "@/lib/utils";

export function UserAvatar({
  username,
  userId,
  avatarUrl,
  alt,
  fallback,
  className,
  imgClassName,
  maxDim = 120,
}: {
  username?: string | null | undefined;
  userId?: string | null | undefined;
  /** Optional already-fetched `avatar_url` (plain URL or `avatars:` storage ref). */
  avatarUrl?: string | null | undefined;
  alt?: string;
  fallback?: string;
  className?: string;
  imgClassName?: string;
  maxDim?: number;
}) {
  const cleanHandle = normalizeAvatarHandle(username);
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    setImgFailed(false);

    if (avatarUrl) {
      void safeResolveAvatarUrl(avatarUrl).then((url) => {
        if (alive) setResolvedUrl(url);
      });
      return () => {
        alive = false;
      };
    }

    if (!userId && !cleanHandle) {
      setResolvedUrl(null);
      return;
    }

    setResolvedUrl(null);
    void loadUserAvatar({ userId, username: cleanHandle }).then((url) => {
      if (alive) setResolvedUrl(url);
    });

    const onProfileChanged = () => {
      if (!userId && !cleanHandle) return;
      void loadUserAvatar({ userId, username: cleanHandle }).then((url) => {
        if (alive) {
          setImgFailed(false);
          setResolvedUrl(url);
        }
      });
    };

    if (typeof window !== "undefined") {
      window.addEventListener("loop-profile-changed", onProfileChanged);
    }

    return () => {
      alive = false;
      if (typeof window !== "undefined") {
        window.removeEventListener("loop-profile-changed", onProfileChanged);
      }
    };
  }, [avatarUrl, userId, cleanHandle]);

  const compressed = useCompressedThumbnail(resolvedUrl, { maxDim });
  const displaySrc = !imgFailed ? compressed || resolvedUrl : null;
  const initial = (fallback?.trim() || cleanHandle || "?").charAt(0).toUpperCase() || "?";
  const resolvedAlt = alt ?? (cleanHandle ? `@${cleanHandle}` : "");

  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden rounded-full uppercase",
        className,
      )}
    >
      {displaySrc ? (
        <img
          src={displaySrc}
          alt={resolvedAlt}
          loading="lazy"
          decoding="async"
          onError={() => setImgFailed(true)}
          className={cn("h-full w-full object-cover", imgClassName)}
        />
      ) : (
        initial
      )}
    </span>
  );
}

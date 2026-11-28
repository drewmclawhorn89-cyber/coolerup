import { useEffect, useState } from "react";
import { resolveProfileCoverUrl } from "@/lib/profileCover";

/**
 * The always-public default banner art: theme background gradient with a faint
 * Coolerup logo in the middle. Used whenever a user has no cover, their cover
 * was soft-deleted by Auto Ban, or the custom image fails to load. It is shown
 * to EVERYONE (owner, followers, strangers, logged-out visitors) — never a
 * black empty box or "No banner" text.
 */
export function DefaultBannerArt({
  className = "",
  logoClassName = "h-9 w-9",
  wordmarkClassName = "text-lg",
}: {
  className?: string;
  logoClassName?: string;
  wordmarkClassName?: string;
}) {
  return (
    <div
      data-testid="profile-default-cover"
      className={`relative h-full w-full overflow-hidden bg-background ${className}`}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "linear-gradient(135deg, rgba(63, 63, 70, 0.45) 0%, rgba(0, 0, 0, 0.72) 100%)",
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 flex select-none items-center justify-center gap-2 opacity-15"
      >
        <img
          src="/icon-192-coolerup.png"
          alt=""
          className={`${logoClassName} rounded-lg object-contain grayscale`}
        />
        <span className={`font-display tracking-wider text-white ${wordmarkClassName}`}>
          Coolerup
        </span>
      </div>
    </div>
  );
}

type Props = {
  /** Raw stored cover reference (`profile-covers:…`, `avatars:…`, or a URL). */
  coverUrl?: string | null | undefined;
  /** Auto Ban soft-delete flag — when true the default banner is shown. */
  coverHidden?: boolean | null | undefined;
  alt: string;
  className?: string;
  testId?: string;
};

/**
 * A small, always-public profile banner for compact surfaces (search results,
 * Follow Request cards). Loads the OWNER's cover from the database/storage,
 * never from the viewer's device, and falls back to the default banner on any
 * error so visitors never see a broken image or gray box.
 */
export function ProfileBanner({
  coverUrl,
  coverHidden,
  alt,
  className = "",
  testId,
}: Props) {
  const raw = coverHidden ? null : (coverUrl ?? null);
  const direct = raw && /^https?:\/\//i.test(raw.trim()) ? raw.trim() : null;
  const [resolved, setResolved] = useState<string | null>(direct);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    if (!raw) {
      setResolved(null);
      return;
    }
    if (direct) {
      setResolved(direct);
      return;
    }
    setResolved(null);
    void resolveProfileCoverUrl(raw)
      .then((url) => {
        if (alive) setResolved(url);
      })
      .catch(() => {
        if (alive) setResolved(null);
      });
    return () => {
      alive = false;
    };
  }, [raw, direct]);

  const showImage = Boolean(resolved) && !failed;

  return (
    <div
      data-testid={testId}
      className={`relative h-full w-full overflow-hidden bg-background ${className}`}
    >
      {showImage ? (
        <>
          <img
            src={resolved ?? undefined}
            alt={alt}
            loading="lazy"
            decoding="async"
            onError={() => setFailed(true)}
            className="h-full w-full object-cover"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/20 via-transparent to-black/55"
          />
        </>
      ) : (
        <DefaultBannerArt logoClassName="h-5 w-5" wordmarkClassName="text-[11px]" />
      )}
    </div>
  );
}

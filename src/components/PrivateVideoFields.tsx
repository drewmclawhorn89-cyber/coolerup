import { Lock } from "lucide-react";

/** Coolerup blue, used for the Private accent so it reads as "not 18+". */
export const PRIVATE_BLUE = "#3897F0";

/**
 * The "Private — only me" switch shown while posting.
 *
 * Shared by the short-form UploadDialog and the long-form upload page, so both
 * flows look and behave the same. It is OFF by default: a post is public
 * unless the creator deliberately turns this on.
 *
 * Private is per video, not per account. Turning it on hides this one post
 * from everyone else's feed, profile and search results; the creator still
 * sees it on their own profile with a Private badge. The account-wide switch
 * lives in Settings and is a separate decision.
 */
export function PrivateVideoFields({
  enabled,
  onEnabledChange,
  mediaKind = "video",
}: {
  enabled: boolean;
  onEnabledChange: (next: boolean) => void;
  mediaKind?: "video" | "photo";
}) {
  const noun = mediaKind === "photo" ? "photo" : "video";

  return (
    <div
      className="rounded-xl border p-3"
      style={{ backgroundColor: "#000", borderColor: "rgba(255,255,255,0.16)", color: "#fff" }}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <Lock className="h-4 w-4 shrink-0" style={{ color: PRIVATE_BLUE }} />
          <div className="min-w-0">
            <p className="text-sm font-semibold" style={{ color: "#fff" }}>
              Private — only me
            </p>
            <p className="text-xs" style={{ color: "rgba(255,255,255,0.6)" }}>
              {enabled
                ? `Only you can see this ${noun}. It stays off your profile, the feed and search.`
                : `Off — anyone can see this ${noun}.`}
            </p>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label="Private — only me"
          onClick={() => onEnabledChange(!enabled)}
          className="relative h-6 w-11 shrink-0 rounded-full transition-colors"
          style={{ backgroundColor: enabled ? PRIVATE_BLUE : "rgba(255,255,255,0.22)" }}
        >
          <span
            className="absolute top-0.5 h-5 w-5 rounded-full transition-all"
            style={{
              left: enabled ? "1.375rem" : "0.125rem",
              backgroundColor: "#fff",
            }}
          />
        </button>
      </div>
    </div>
  );
}

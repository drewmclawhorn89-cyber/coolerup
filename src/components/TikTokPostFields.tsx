import { useState } from "react";
import { Link2, Loader2, Music2 } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { linkTikTokAccount, type LinkedTikTok, type TikTokPrivacy } from "@/lib/tiktokLink";

/** TikTok's own brand red, used for the toggle when it is on. */
export const TIKTOK_RED = "#FE2C55";

const PRIVACY_OPTIONS: Array<{ value: TikTokPrivacy; label: string }> = [
  { value: "PUBLIC_TO_EVERYONE", label: "Public" },
  { value: "MUTUAL_FOLLOW_FRIENDS", label: "Friends" },
  { value: "SELF_ONLY", label: "Only me" },
];

/**
 * The "Also post to TikTok" switch shown while posting or recording a video.
 *
 * OFF by default. If the creator has not linked a TikTok account yet, offers an
 * inline "Link TikTok" button so they can connect without losing their selected
 * video or caption, alongside a link to Settings.
 */
export function TikTokPostFields({
  enabled,
  onEnabledChange,
  linkedUsername,
  checking,
  onLinked,
  privacyLevel = "PUBLIC_TO_EVERYONE",
  onPrivacyLevelChange,
  signedIn = true,
}: {
  enabled: boolean;
  onEnabledChange: (next: boolean) => void;
  linkedUsername: string | null;
  checking: boolean;
  /** Called after an inline OAuth link succeeds so the parent can refresh state. */
  onLinked?: (account: LinkedTikTok) => void;
  privacyLevel?: TikTokPrivacy;
  onPrivacyLevelChange?: (next: TikTokPrivacy) => void;
  signedIn?: boolean;
}) {
  const [linking, setLinking] = useState(false);

  const shell = {
    backgroundColor: "#000",
    borderColor: "rgba(255,255,255,0.16)",
    color: "#fff",
  } as const;

  const handleInlineLink = async () => {
    if (!signedIn) {
      toast.error("Sign in to your Coolerup account first to link TikTok.");
      return;
    }
    setLinking(true);
    try {
      const linked = await linkTikTokAccount();
      onLinked?.(linked);
      onEnabledChange(true);
      toast.success(`Connected TikTok @${linked.username}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not link TikTok.");
    } finally {
      setLinking(false);
    }
  };

  if (checking) {
    return (
      <div className="rounded-xl border p-3" style={shell}>
        <p className="text-xs" style={{ color: "rgba(255,255,255,0.6)" }}>
          Checking your TikTok connection…
        </p>
      </div>
    );
  }

  if (!linkedUsername) {
    return (
      <div className="rounded-xl border p-3" style={shell}>
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <Music2 className="h-4 w-4 shrink-0" style={{ color: TIKTOK_RED }} />
            <div className="min-w-0">
              <p className="text-sm font-semibold" style={{ color: "#fff" }}>
                Also post to TikTok
              </p>
              <p className="text-xs" style={{ color: "rgba(255,255,255,0.6)" }}>
                Connect your TikTok here or in{" "}
                <Link to="/settings" className="underline">
                  Settings
                </Link>{" "}
                to cross-post when you upload.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleInlineLink()}
            disabled={linking || !signedIn}
            className="flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
            style={{ backgroundColor: TIKTOK_RED, color: "#fff" }}
          >
            {linking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Link2 className="h-3.5 w-3.5" />}
            {linking ? "Linking…" : "Link TikTok"}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-xl border p-3" style={shell}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <Music2 className="h-4 w-4 shrink-0" style={{ color: TIKTOK_RED }} />
          <div className="min-w-0">
            <p className="text-sm font-semibold" style={{ color: "#fff" }}>
              Also post to TikTok
            </p>
            <p className="text-xs" style={{ color: "rgba(255,255,255,0.6)" }}>
              {enabled
                ? `Posts to @${linkedUsername} with "Posted from Coolerup" in the caption.`
                : `Off \u2014 stays on Coolerup only.`}
            </p>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label="Also post to TikTok"
          onClick={() => onEnabledChange(!enabled)}
          className="relative h-6 w-11 shrink-0 rounded-full transition-colors"
          style={{ backgroundColor: enabled ? TIKTOK_RED : "rgba(255,255,255,0.22)" }}
        >
          <span
            className="absolute top-0.5 h-5 w-5 rounded-full transition-all"
            style={{ left: enabled ? "1.375rem" : "0.125rem", backgroundColor: "#fff" }}
          />
        </button>
      </div>

      {enabled && onPrivacyLevelChange && (
        <div
          className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t pt-2.5"
          style={{ borderColor: "rgba(255,255,255,0.12)" }}
        >
          <span className="text-[11px]" style={{ color: "rgba(255,255,255,0.65)" }}>
            TikTok visibility
          </span>
          <div className="flex items-center gap-1.5" role="radiogroup" aria-label="TikTok visibility">
            {PRIVACY_OPTIONS.map((opt) => {
              const active = privacyLevel === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => onPrivacyLevelChange(opt.value)}
                  className="rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors"
                  style={{
                    backgroundColor: active ? TIKTOK_RED : "rgba(255,255,255,0.12)",
                    color: "#fff",
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

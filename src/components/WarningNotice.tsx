import { useEffect, useState } from "react";
import { AlertTriangle, X } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";

const DISMISS_KEY = "coolerup.strike.dismissed";

type StrikeStatus = {
  strike_count: number;
  muted: boolean;
  muted_until?: string | null;
  is_permanent: boolean;
  last_reason?: string | null;
};

/**
 * Shows the Safety Bot's strike ladder: Warning 1/3, 2/3 (+24h mute), 3/3 (ban).
 * Strikes are counted in the database when the bot removes something; this only
 * displays them. Dismissal is remembered per strike count, so a new strike shows again.
 */
export function WarningNotice() {
  const auth = useAuth();
  const userId = auth.user?.id ?? null;
  const [status, setStatus] = useState<StrikeStatus | null>(null);
  const [dismissedAt, setDismissedAt] = useState<number>(0);

  useEffect(() => {
    if (!userId) {
      setStatus(null);
      return;
    }
    let alive = true;
    const load = () =>
      void supabase.rpc("my_strike_status").then(({ data }) => {
        if (alive && data) setStatus(data as unknown as StrikeStatus);
      });
    load();
    const t = window.setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      load();
    }, 5 * 60_000);
    try {
      setDismissedAt(Number(window.localStorage.getItem(`${DISMISS_KEY}.${userId}`) ?? 0));
    } catch {
      setDismissedAt(0);
    }
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, [userId]);

  const count = Math.min(3, status?.strike_count ?? 0);
  if (!userId || count <= 0 || dismissedAt >= count) return null;

  const dismiss = () => {
    setDismissedAt(count);
    try {
      window.localStorage.setItem(`${DISMISS_KEY}.${userId}`, String(count));
    } catch {
      // Private mode: shows again next visit.
    }
  };

  const reason =
    (status?.last_reason ?? "").replace(/^Auto Ban:\s*/, "") || "Breaking Coolerup rules";
  const until = status?.muted_until ? new Date(status.muted_until).toLocaleString() : null;
  const detail =
    count >= 3 || status?.is_permanent
      ? "Your account is permanently banned."
      : count === 2
        ? `Your post was removed and you can't post for 24 hours${until && status?.muted ? ` (until ${until})` : ""}. One more and your account is banned.`
        : "Your post was removed. 2 more and your account is banned.";

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 px-4">
      <div
        role="alertdialog"
        aria-label={`Warning ${count}/3`}
        className="relative w-full max-w-sm rounded-2xl border border-[#FE2C55]/50 bg-black p-5 text-white shadow-xl"
      >
        <button
          type="button"
          onClick={dismiss}
          aria-label="Close warning"
          className="absolute right-3 top-3 rounded-full p-1 text-white/60 hover:text-white"
        >
          <X className="h-5 w-5" />
        </button>
        <AlertTriangle className="h-8 w-8 text-[#FE2C55]" />
        <p className="mt-3 text-xl font-bold text-[#FE2C55]">Warning {count}/3</p>
        <p className="mt-1 font-semibold">{reason}</p>
        <p className="mt-2 text-sm text-white/80">{detail}</p>
        <button
          type="button"
          onClick={dismiss}
          className="mt-5 w-full rounded-full bg-[#FE2C55] py-3 font-bold text-white"
        >
          I understand
        </button>
      </div>
    </div>
  );
}

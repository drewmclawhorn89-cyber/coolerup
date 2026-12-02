import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, X } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { myWarningCount } from "@/lib/moderation";

const DISMISS_KEY = "coolerup.warning.dismissed";

/**
 * Level 2 of Auto Moderation: a warning, not a takedown.
 *
 * The content stays up. The poster gets told, in their own words, that it
 * might break the rules and that they can edit it. Three live warnings and
 * the next one hides automatically, so the count is shown honestly rather
 * than hidden.
 *
 * Dismissal is per session on purpose: the warning is still live, so it comes
 * back on the next visit until it is used up (three warnings hide the post and
 * mark the warnings consumed).
 */
export function WarningNotice() {
  const auth = useAuth();
  const userId = auth.user?.id ?? null;
  const handle = auth.onboarding.username ?? auth.handle ?? "";
  const [count, setCount] = useState(0);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (!userId) {
      setCount(0);
      return;
    }
    let alive = true;
    void myWarningCount()
      .then((n) => {
        if (alive) setCount(n);
      })
      .catch(() => {
        if (alive) setCount(0);
      });
    return () => {
      alive = false;
    };
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    try {
      setDismissed(window.sessionStorage.getItem(`${DISMISS_KEY}.${userId}`) === "1");
    } catch {
      setDismissed(false);
    }
  }, [userId]);

  if (!userId || count <= 0 || dismissed) return null;

  const dismiss = () => {
    setDismissed(true);
    try {
      window.sessionStorage.setItem(`${DISMISS_KEY}.${userId}`, "1");
    } catch {
      // Private mode: the notice simply reappears next visit.
    }
  };

  const remaining = Math.max(0, 3 - count);

  return (
    <div className="fixed inset-x-0 top-0 z-50 px-3 pt-3">
      <div className="mx-auto flex max-w-lg items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-2.5 text-sm shadow-lg backdrop-blur">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-foreground">This might break rules. Edit it?</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {count === 1 ? "You have 1 warning." : `You have ${count} warnings.`}{" "}
            {remaining > 0
              ? `${remaining} more and the next post hides automatically.`
              : "Your next post will be hidden automatically."}{" "}
            {handle ? (
              <Link
                to="/u/$username"
                params={{ username: handle }}
                className="font-medium text-foreground underline underline-offset-2"
              >
                Review your posts
              </Link>
            ) : null}
          </p>
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss warning"
          className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-black/10 hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

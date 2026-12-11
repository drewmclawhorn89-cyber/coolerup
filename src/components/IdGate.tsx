import { useCallback, useEffect, useState } from "react";
import { useRouterState } from "@tanstack/react-router";
import { IdCard, Loader2, LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AgeVerificationPanel } from "@/components/AgeVerificationDialog";
import { useAuth } from "@/hooks/useAuth";
import { MIN_AGE } from "@/lib/auth";
import {
  clearAgeVerificationCache,
  fetchAgeVerification,
  type AgeVerification,
} from "@/lib/ageVerification";
import { accountAccess, isIdGateOpenPath } from "@/lib/idGate";

const FALLBACK_DENIED: AgeVerification = {
  status: "none",
  documentType: null,
  country: null,
  submittedAt: null,
  reviewedAt: null,
  rejectionReason: null,
  adultStatus: "none",
  adultSubmittedAt: null,
  adultReviewedAt: null,
  adultRejectionReason: null,
  isAdult: false,
  exempt: false,
  idRequired: true,
};

/**
 * UK-only 16+ ID lock.
 *
 * In the United Kingdom, every account — new or existing — must send a
 * government ID and a selfie, and stays locked out of the whole app until an
 * admin approves that ACCOUNT check. The database refuses posts, comments,
 * messages, likes and follows from unapproved UK accounts as well; this screen
 * is what the person sees instead of a broken app.
 *
 * Outside the UK the check does not apply: `idRequired` comes back false and
 * this component renders the app straight through. Signed-out visitors keep
 * browsing and admins are exempt.
 *
 * This lock reads the 16+ account check only. The 18+ adult verification is a
 * separate submission and a separate approval: passing this screen never
 * unlocks 18+ videos or Dating, and an adult approval never opens this gate.
 * The adult check stays worldwide.
 *
 * Fails closed: nothing renders behind it until the answer has arrived for
 * the account that is signed in right now.
 */
export function IdGate({ children }: { children: React.ReactNode }) {
  const auth = useAuth();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const userId = auth.ready ? (auth.user?.id ?? null) : null;
  const [answer, setAnswer] = useState<{ userId: string; value: AgeVerification } | null>(null);

  const load = useCallback(
    async (forceRefresh = false) => {
      if (!userId) return;
      if (forceRefresh) clearAgeVerificationCache();
      try {
        const value = await fetchAgeVerification();
        setAnswer({ userId, value });
      } catch {
        setAnswer({ userId, value: FALLBACK_DENIED });
      }
    },
    [userId],
  );

  useEffect(() => {
    if (!userId) {
      setAnswer(null);
      return;
    }
    void load(false);
  }, [userId, load]);

  const mine = answer && answer.userId === userId ? answer.value : null;
  const access = accountAccess({
    signedIn: Boolean(userId),
    checked: mine !== null,
    exempt: auth.isAdmin || mine?.exempt === true,
    status: mine?.status ?? "none",
    idRequired: mine?.idRequired !== false,
  });
  const locked = access !== "open" && !isIdGateOpenPath(pathname);

  // An approval given while the lock is showing opens the app without a reload.
  useEffect(() => {
    if (!userId || access === "checking") return;
    const recheck = () => void load(true);
    const id = window.setInterval(recheck, 30_000);
    window.addEventListener("focus", recheck);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("focus", recheck);
    };
  }, [userId, access, load]);

  if (!auth.ready) return <>{children}</>;
  if (!locked) return <>{children}</>;

  if (access === "checking") {
    return (
      <div
        aria-busy="true"
        className="fixed inset-0 z-[9998] flex items-center justify-center bg-black"
      >
        <Loader2 className="h-8 w-8 animate-spin text-white/70" aria-label="Loading" />
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Verify your ID to use Coolerup"
      className="fixed inset-0 z-[9998] overflow-y-auto bg-black text-white"
    >
      <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col gap-4 px-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-[calc(1.5rem+env(safe-area-inset-top))]">
        <div className="flex items-center gap-3">
          <div
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full"
            style={{ backgroundColor: "rgba(254,44,85,0.16)" }}
          >
            <IdCard className="h-6 w-6" style={{ color: "#FE2C55" }} />
          </div>
          <div className="min-w-0">
            <h1 className="text-xl font-bold tracking-tight">Verify your ID to use Coolerup</h1>
            <p className="text-sm text-white/60">
              {access === "pending"
                ? "Thanks. Your ID is waiting for approval."
                : access === "rejected"
                  ? "Your ID was not approved. Send a new one to try again."
                  : `UK accounts must confirm they are ${MIN_AGE} or older.`}
            </p>
          </div>
        </div>

        <p className="text-sm leading-relaxed text-white/80">
          {access === "pending"
            ? "You can use Coolerup as soon as it is approved. This screen opens by itself when that happens."
            : `Send a photo of your ID and a selfie holding it. You can't watch, post, comment or message until it has been approved. This check only opens the app — 18+ videos and Dating need a separate adult check, and that one applies everywhere.`}
        </p>

        <AgeVerificationPanel context="account" onSubmitted={() => void load(true)} />

        <Button
          variant="secondary"
          className="mt-auto gap-2 self-center"
          onClick={() => void auth.signOut()}
        >
          <LogOut className="h-4 w-4" />
          Sign out
        </Button>
      </div>
    </div>
  );
}

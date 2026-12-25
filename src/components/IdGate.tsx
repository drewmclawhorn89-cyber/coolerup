import { useCallback, useEffect, useState } from "react";
import { useRouterState } from "@tanstack/react-router";
import { IdCard, Loader2, LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AgeVerificationPanel } from "@/components/AgeVerificationDialog";
import { useAuth } from "@/hooks/useAuth";
import { UK_MIN_AGE } from "@/lib/auth";
import {
  clearAgeVerificationCache,
  fetchAgeVerification,
  type AgeVerification,
} from "@/lib/ageVerification";
import { accountAccess, isIdGateOpenPath } from "@/lib/idGate";
import { setOwnerCountryTestMode, useCountryTestMode } from "@/lib/countryTestMode";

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
  idRequired: false,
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
const ID_GATE_CACHE_PREFIX = "coolerup:id-gate-open:";
const ID_GATE_APPROVED_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const ID_GATE_REGION_TTL_MS = 12 * 60 * 60 * 1000;

function readCachedOpenVerification(userId: string): AgeVerification | null {
  if (import.meta.env.MODE === "test" || typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(`${ID_GATE_CACHE_PREFIX}${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { at?: number; value?: AgeVerification } | null;
    if (!parsed || typeof parsed.at !== "number" || !parsed.value) return null;
    const v = parsed.value;
    const age = Date.now() - parsed.at;
    if (v.status === "approved" || v.exempt === true) {
      return age <= ID_GATE_APPROVED_TTL_MS ? v : null;
    }
    if (v.idRequired === false) {
      return age <= ID_GATE_REGION_TTL_MS ? v : null;
    }
    return null;
  } catch {
    return null;
  }
}

function writeCachedOpenVerification(userId: string, value: AgeVerification): void {
  if (import.meta.env.MODE === "test" || typeof window === "undefined") return;
  try {
    const isOpen =
      value.status === "approved" || value.exempt === true || value.idRequired === false;
    if (!isOpen) {
      window.localStorage.removeItem(`${ID_GATE_CACHE_PREFIX}${userId}`);
      return;
    }
    window.localStorage.setItem(
      `${ID_GATE_CACHE_PREFIX}${userId}`,
      JSON.stringify({ at: Date.now(), value }),
    );
  } catch {
    /* ignore */
  }
}

export function IdGate({ children }: { children: React.ReactNode }) {
  const auth = useAuth();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const userId = auth.ready ? (auth.user?.id ?? null) : null;
  const [answer, setAnswer] = useState<{ userId: string; value: AgeVerification } | null>(() => {
    if (!userId) return null;
    const cached = readCachedOpenVerification(userId);
    return cached ? { userId, value: cached } : null;
  });

  const load = useCallback(
    async (forceRefresh = false) => {
      if (!userId) return;
      if (forceRefresh) clearAgeVerificationCache();
      try {
        const value = await fetchAgeVerification();
        writeCachedOpenVerification(userId, value);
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
    const cached = readCachedOpenVerification(userId);
    if (cached) {
      setAnswer((prev) => (prev && prev.userId === userId ? prev : { userId, value: cached }));
    }
    void load(false);
  }, [userId, load]);

  const countryTest = useCountryTestMode();
  const testingUk = countryTest.allowed && countryTest.mode === "uk";
  const testingNonUk =
    countryTest.allowed && (countryTest.mode === "us" || countryTest.mode === "everywhere");
  const mine = answer && answer.userId === userId ? answer.value : null;
  const effectiveExempt = testingUk ? false : auth.isAdmin || mine?.exempt === true;
  const effectiveIdRequired = testingUk ? true : testingNonUk ? false : mine?.idRequired === true;
  const access = accountAccess({
    signedIn: Boolean(userId),
    checked: testingUk ? mine !== null : mine !== null || auth.isAdmin,
    exempt: effectiveExempt,
    status: mine?.status ?? "none",
    idRequired: effectiveIdRequired,
  });
  const openRoute =
    isIdGateOpenPath(pathname) ||
    (testingUk && (pathname === "/admin" || pathname.startsWith("/admin/")));
  const locked = access !== "open" && !openRoute;

  // An approval given while the lock is showing opens the app without a reload.
  useEffect(() => {
    if (!userId || access === "checking") return;
    const recheck = () => void load(true);
    window.addEventListener("coolerup:country-test-mode", recheck);

    if (access === "open") {
      return () => {
        window.removeEventListener("coolerup:country-test-mode", recheck);
      };
    }

    const visibleRecheck = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      recheck();
    };
    const id = window.setInterval(visibleRecheck, 60_000);
    window.addEventListener("focus", recheck);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("focus", recheck);
      window.removeEventListener("coolerup:country-test-mode", recheck);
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
                  : `UK accounts must confirm they are ${UK_MIN_AGE} or older.`}
            </p>
          </div>
        </div>

        <p className="text-sm leading-relaxed text-white/80">
          {access === "pending"
            ? "You can use Coolerup as soon as it is approved. This screen opens by itself when that happens."
            : `Send a photo of your ID and a selfie holding it. You can't watch, post, comment or message until it has been approved. This check only opens the app — 18+ videos and Dating need a separate adult check, and that one applies everywhere.`}
        </p>

        <AgeVerificationPanel context="account" onSubmitted={() => void load(true)} />

        <div className="mt-auto flex flex-wrap items-center justify-center gap-2">
          {testingUk && (
            <Button
              variant="destructive"
              onClick={() => void setOwnerCountryTestMode("off", userId)}
            >
              Turn off UK Test Mode
            </Button>
          )}
          <Button variant="secondary" className="gap-2" onClick={() => void auth.signOut()}>
            <LogOut className="h-4 w-4" />
            Sign out
          </Button>
        </div>
      </div>
    </div>
  );
}

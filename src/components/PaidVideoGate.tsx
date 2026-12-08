import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Coins, ExternalLink, Loader2, Lock, Wallet, X } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { useCoins } from "@/lib/coins";
import { googlePayDiagnose, type GooglePayDiagnosis } from "@/lib/googlepay";
import {
  FREE_PREVIEW_SECONDS,
  coinsForPriceCents,
  formatPriceCents,
  notifyPaidVideoChanged,
  purchasePaidVideoWithCoins,
  rememberOwned,
  useVideoOwnership,
  type PaidVideoKind,
} from "@/lib/paidVideos";
import {
  PAYMENT_FAILED_MESSAGE,
  PAYMENT_TIMEOUT_MS,
  PAYMENTS_UNAVAILABLE_MESSAGE,
  withPaymentTimeout,
} from "@/lib/paymentTimeout";
import {
  chargeVideoWithGooglePay,
  createPaidVideoVenmoLink,
  paymentStatus,
  type PaidVideoVenmoResult,
} from "@/lib/payments.functions";
import { DEFAULT_VENMO_RECIPIENT } from "@/lib/venmo";
import { payWithGooglePayFlow } from "@/lib/walletPay";

const GOLD = "#FFC107";
const RED = "#FE2C55";

type ReadyVenmo = Extract<PaidVideoVenmoResult, { ok: true }>;

/**
 * The lock that sits on a paid video.
 *
 * Supports Coin wallet unlock (`purchasePaidVideoWithCoins`), Venmo link
 * (`createPaidVideoVenmoLink`), and Google Pay (`chargeVideoWithGooglePay`).
 * Zero Stripe, strict 10-second timeout, working X / Close button.
 */
export function PaidVideoGate({
  videoId,
  kind,
  priceCents,
  thumbnailUrl,
  title,
  onUnlocked,
  variant = "fill",
  className = "",
}: {
  videoId: string;
  kind: PaidVideoKind;
  priceCents: number;
  thumbnailUrl?: string | null | undefined;
  title?: string | undefined;
  onUnlocked?: (() => void) | undefined;
  variant?: "fill" | "compact" | undefined;
  className?: string | undefined;
}) {
  const owned = useVideoOwnership(videoId, kind, true);
  const [sheetOpen, setSheetOpen] = useState(false);

  if (owned) return null;

  return (
    <>
      <div
        className={`absolute inset-0 z-20 flex flex-col items-center justify-center overflow-hidden bg-black/75 text-center ${className}`}
      >
        {thumbnailUrl && (
          <img
            src={thumbnailUrl}
            alt=""
            aria-hidden
            className="absolute inset-0 h-full w-full scale-110 object-cover opacity-40 blur-xl"
          />
        )}
        <div
          className="absolute inset-0"
          style={{
            background:
              "radial-gradient(circle at 50% 40%, rgba(0,0,0,0.35), rgba(0,0,0,0.85) 75%)",
          }}
        />

        <div
          className={`relative flex flex-col items-center gap-2 px-4 ${variant === "compact" ? "scale-90" : ""}`}
        >
          <span
            className="flex items-center justify-center rounded-full"
            style={{
              width: variant === "compact" ? 36 : 52,
              height: variant === "compact" ? 36 : 52,
              backgroundColor: "rgba(255,193,7,0.14)",
              border: `1px solid ${GOLD}`,
            }}
          >
            <Lock
              style={{ color: GOLD }}
              className={variant === "compact" ? "h-4 w-4" : "h-6 w-6"}
            />
          </span>

          <p className={`font-bold text-white ${variant === "compact" ? "text-xs" : "text-sm"}`}>
            {formatPriceCents(priceCents)}
          </p>

          {variant !== "compact" && (
            <p className="max-w-[16rem] text-xs text-white/70">
              {title ? title : `Watch the first ${FREE_PREVIEW_SECONDS} seconds free`}
            </p>
          )}

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              e.preventDefault();
              setSheetOpen(true);
            }}
            className={`mt-1 rounded-full font-bold text-white ${
              variant === "compact" ? "px-3 py-1 text-xs" : "px-5 py-2 text-sm"
            }`}
            style={{ backgroundColor: RED }}
          >
            Pay to Watch
          </button>
        </div>
      </div>

      {sheetOpen && (
        <PurchaseSheet
          videoId={videoId}
          kind={kind}
          priceCents={priceCents}
          title={title}
          onClose={() => setSheetOpen(false)}
          onUnlocked={() => {
            setSheetOpen(false);
            onUnlocked?.();
          }}
        />
      )}
    </>
  );
}

function PurchaseSheet({
  videoId,
  kind,
  priceCents,
  title,
  onClose,
  onUnlocked,
}: {
  videoId: string;
  kind: PaidVideoKind;
  priceCents: number;
  title?: string | undefined;
  onClose: () => void;
  onUnlocked: () => void;
}) {
  const auth = useAuth();
  const wallet = useCoins(auth.user?.id);
  const [checking, setChecking] = useState(true);
  const [venmoAvailable, setVenmoAvailable] = useState(Boolean(DEFAULT_VENMO_RECIPIENT));
  const [gpDiag, setGpDiag] = useState<GooglePayDiagnosis | null>(null);
  const [venmoLink, setVenmoLink] = useState<ReadyVenmo | null>(null);
  const [busy, setBusy] = useState<"coins" | "venmo" | "gpay" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const inFlightRef = useRef(false);
  const attemptIdRef = useRef(0);

  useEffect(() => {
    let alive = true;
    attemptIdRef.current += 1;
    inFlightRef.current = false;
    setChecking(true);

    withPaymentTimeout(
      Promise.all([
        paymentStatus().catch(() => ({
          configured: false,
          venmoConfigured: Boolean(DEFAULT_VENMO_RECIPIENT),
          venmoRecipient: DEFAULT_VENMO_RECIPIENT,
        })),
        googlePayDiagnose().catch((): GooglePayDiagnosis => ({
          ready: false,
          reason: "unsupported",
        })),
      ]),
      4_000,
    )
      .then(([status, diag]) => {
        if (!alive) return;
        setVenmoAvailable(status?.venmoConfigured !== false);
        setGpDiag(diag);
      })
      .catch(() => {
        if (!alive) return;
        setVenmoAvailable(Boolean(DEFAULT_VENMO_RECIPIENT));
        setGpDiag({ ready: false, reason: "unsupported" });
      })
      .finally(() => {
        if (alive) setChecking(false);
      });

    return () => {
      alive = false;
    };
  }, []);

  const coinCost = coinsForPriceCents(priceCents);
  const hasEnoughCoins = (wallet.balance ?? 0) >= coinCost;
  const googlePayReady = Boolean(gpDiag?.ready);

  const handleClose = () => {
    attemptIdRef.current += 1;
    inFlightRef.current = false;
    setBusy(null);
    setError(null);
    onClose();
  };

  const finish = () => {
    rememberOwned(kind, videoId);
    notifyPaidVideoChanged();
    toast.success("Unlocked — this video is yours forever.");
    onUnlocked();
  };

  async function payWithCoins() {
    if (inFlightRef.current) return;
    if (!auth.user) {
      handleClose();
      void auth.signIn();
      return;
    }
    inFlightRef.current = true;
    const myAttempt = ++attemptIdRef.current;
    setBusy("coins");
    setError(null);
    try {
      const res = await withPaymentTimeout(
        purchasePaidVideoWithCoins(videoId, kind),
        PAYMENT_TIMEOUT_MS,
      );
      if (attemptIdRef.current !== myAttempt) return;
      if (!res.ok) {
        setError(res.message || PAYMENT_FAILED_MESSAGE);
        return;
      }
      void wallet.refresh();
      finish();
    } catch {
      if (attemptIdRef.current === myAttempt) {
        setError(PAYMENT_FAILED_MESSAGE);
      }
    } finally {
      if (attemptIdRef.current === myAttempt) {
        inFlightRef.current = false;
        setBusy(null);
      }
    }
  }

  async function payWithVenmo() {
    if (inFlightRef.current) return;
    if (!auth.user) {
      handleClose();
      void auth.signIn();
      return;
    }
    inFlightRef.current = true;
    const myAttempt = ++attemptIdRef.current;
    setBusy("venmo");
    setError(null);
    try {
      const res = await withPaymentTimeout(
        createPaidVideoVenmoLink({ data: { videoId, kind } }),
        PAYMENT_TIMEOUT_MS,
      );
      if (attemptIdRef.current !== myAttempt) return;
      if (!res.ok) {
        setError(res.message || PAYMENT_FAILED_MESSAGE);
        return;
      }
      setVenmoLink(res);
    } catch {
      if (attemptIdRef.current === myAttempt) {
        setError(PAYMENT_FAILED_MESSAGE);
      }
    } finally {
      if (attemptIdRef.current === myAttempt) {
        inFlightRef.current = false;
        setBusy(null);
      }
    }
  }

  async function payWithGooglePay() {
    if (inFlightRef.current) return;
    if (!auth.user) {
      handleClose();
      void auth.signIn();
      return;
    }
    inFlightRef.current = true;
    const myAttempt = ++attemptIdRef.current;
    setBusy("gpay");
    setError(null);
    try {
      const out = await payWithGooglePayFlow({
        amountUsd: priceCents / 100,
        label: title || "Coolerup paid video",
        timeoutMs: PAYMENT_TIMEOUT_MS,
        execute: ({ paymentToken }) =>
          chargeVideoWithGooglePay({ data: { videoId, kind, paymentToken } }),
      });
      if (attemptIdRef.current !== myAttempt) return;
      if (out.kind === "cancelled") return;
      if (out.kind !== "done") {
        setError(out.message || PAYMENT_FAILED_MESSAGE);
        return;
      }
      finish();
    } catch {
      if (attemptIdRef.current === myAttempt) {
        setError(PAYMENT_FAILED_MESSAGE);
      }
    } finally {
      if (attemptIdRef.current === myAttempt) {
        inFlightRef.current = false;
        setBusy(null);
      }
    }
  }

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-black/80 p-3 sm:items-center"
      onClick={handleClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Pay to watch"
        className="max-h-[90dvh] w-full max-w-sm overflow-y-auto rounded-2xl border border-white/20 bg-black p-5 text-white"
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: GOLD }}>
              Paid video · {formatPriceCents(priceCents)}
            </p>
            <h2 className="mt-1 truncate text-lg font-bold text-white">
              {title || "Unlock this video"}
            </h2>
            <p className="mt-1 text-sm text-white/70">
              Pay once, watch forever across devices. The creator keeps 80%.
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/25 bg-black text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {!auth.user ? (
          <div className="space-y-3">
            <p className="text-sm text-white/80">
              Sign in first so this unlocked video saves to your account.
            </p>
            <button
              type="button"
              onClick={() => {
                handleClose();
                void auth.signIn();
              }}
              className="h-11 w-full rounded-xl border border-white bg-black text-sm font-bold text-white"
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={handleClose}
              className="h-11 w-full rounded-xl border border-white/25 bg-black text-sm font-bold text-white"
            >
              Close
            </button>
          </div>
        ) : checking ? (
          <div className="flex items-center justify-center gap-2 py-6 text-sm text-white/70">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading payment options…
          </div>
        ) : venmoLink ? (
          <div className="space-y-3">
            <div className="rounded-xl border border-white/20 bg-black p-4 text-sm text-white">
              <p className="font-semibold">
                Send ${venmoLink.amountUsd} to @{venmoLink.recipient} on Venmo
              </p>
              <p className="mt-1 text-xs text-white/70">
                Or unlock instantly anytime using {coinCost.toLocaleString()} coins.
              </p>
            </div>
            <a
              href={venmoLink.venmoUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-white bg-black text-sm font-bold text-white"
            >
              Open Venmo <ExternalLink className="h-4 w-4" />
            </a>
            <button
              type="button"
              onClick={handleClose}
              className="h-11 w-full rounded-xl border border-white/25 bg-black text-sm font-bold text-white"
            >
              Close
            </button>
          </div>
        ) : (
          <div className="space-y-2.5">
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void payWithCoins()}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#fe2c55] text-sm font-extrabold text-white disabled:opacity-60"
            >
              {busy === "coins" ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" /> Processing...
                </>
              ) : (
                <>
                  <Coins className="h-4 w-4" /> Unlock with {coinCost.toLocaleString()} coins
                </>
              )}
            </button>

            {!hasEnoughCoins && (
              <p className="text-center text-xs text-white/70">
                Balance: {(wallet.balance ?? 0).toLocaleString()} coins ·{" "}
                <Link
                  to="/coins/recharge"
                  onClick={handleClose}
                  className="font-semibold text-white underline"
                >
                  Get coins
                </Link>
              </p>
            )}

            {venmoAvailable && (
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void payWithVenmo()}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#008CFF] text-sm font-extrabold text-white disabled:opacity-60"
              >
                {busy === "venmo" ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Processing...
                  </>
                ) : (
                  <>
                    <Wallet className="h-4 w-4" /> Pay with Venmo
                  </>
                )}
              </button>
            )}

            {googlePayReady && (
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void payWithGooglePay()}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-white bg-black text-sm font-extrabold text-white disabled:opacity-60"
              >
                {busy === "gpay" ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Processing...
                  </>
                ) : (
                  "Pay with Google Pay"
                )}
              </button>
            )}

            {!venmoAvailable && !googlePayReady && !hasEnoughCoins && (
              <p className="text-center text-xs text-white/75">{PAYMENTS_UNAVAILABLE_MESSAGE}</p>
            )}

            {error && (
              <p className="rounded-lg border border-red-500/40 bg-black px-3 py-2 text-center text-xs text-red-400">
                {error}
              </p>
            )}

            <button
              type="button"
              onClick={handleClose}
              className="h-11 w-full rounded-xl border border-white/25 bg-black text-sm font-bold text-white"
            >
              Close
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

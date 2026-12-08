import { useEffect, useRef, useState } from "react";
import { ExternalLink, Loader2, Lock, Wallet, X } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { googlePayDiagnose } from "@/lib/googlepay";
import {
  PAYMENT_FAILED_MESSAGE,
  PAYMENT_TIMEOUT_MS,
  PAYMENTS_UNAVAILABLE_MESSAGE,
  navigateBackToFeed,
  withPaymentTimeout,
} from "@/lib/paymentTimeout";
import {
  chargeVideoWithGooglePay,
  createPaidVideoVenmoLink,
  paymentStatus,
} from "@/lib/payments.functions";
import { DEFAULT_VENMO_RECIPIENT } from "@/lib/venmo";
import { payWithGooglePayFlow } from "@/lib/walletPay";
import {
  FREE_PREVIEW_SECONDS,
  formatPriceCents,
  notifyPaidVideoChanged,
  rememberOwned,
  useVideoOwnership,
  type PaidVideoKind,
} from "@/lib/paidVideos";

const GOLD = "#FFC107";
const RED = "#FE2C55";

/**
 * The lock that sits on a paid video.
 *
 * Payment options: Venmo and Google Pay ONLY. Zero Stripe code.
 * Enforces a 10-second timeout, always-working X/Close button, double-tap
 * prevention, and unavailable fallback.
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
  const [busyMode, setBusyMode] = useState<"venmo" | "gpay" | null>(null);
  const [checking, setChecking] = useState(true);
  const [googlePayReady, setGooglePayReady] = useState(false);
  const [venmoAvailable, setVenmoAvailable] = useState(Boolean(DEFAULT_VENMO_RECIPIENT));
  const [failedMessage, setFailedMessage] = useState<string | null>(null);
  const [venmoDone, setVenmoDone] = useState<{ url: string; recipient: string; amountUsd: string } | null>(
    null,
  );

  const inFlightRef = useRef(false);
  const attemptIdRef = useRef(0);

  useEffect(() => {
    let alive = true;
    setChecking(true);
    withPaymentTimeout(
      Promise.all([
        googlePayDiagnose().catch(() => ({ ready: false as const, reason: "unsupported" as const })),
        paymentStatus().catch(() => ({
          configured: false,
          venmoConfigured: Boolean(DEFAULT_VENMO_RECIPIENT),
          venmoRecipient: DEFAULT_VENMO_RECIPIENT,
        })),
      ]),
      4_000,
    )
      .then(([diag, status]) => {
        if (!alive) return;
        setGooglePayReady(diag.ready);
        setVenmoAvailable(status?.venmoConfigured !== false);
      })
      .catch(() => {
        if (!alive) return;
        setGooglePayReady(false);
        setVenmoAvailable(Boolean(DEFAULT_VENMO_RECIPIENT));
      })
      .finally(() => {
        if (alive) setChecking(false);
      });

    return () => {
      alive = false;
      attemptIdRef.current += 1;
      inFlightRef.current = false;
    };
  }, []);

  const busy = busyMode !== null;
  const noMethodsAvailable = !checking && !venmoAvailable && !googlePayReady;

  const handleClose = () => {
    attemptIdRef.current += 1;
    inFlightRef.current = false;
    setBusyMode(null);
    setFailedMessage(null);
    onClose();
  };

  const handleCloseToFeed = () => {
    handleClose();
    navigateBackToFeed();
  };

  const finish = () => {
    rememberOwned(kind, videoId);
    notifyPaidVideoChanged();
    toast.success("Unlocked — this video is yours forever.");
    onUnlocked();
  };

  const payWithVenmo = async () => {
    if (inFlightRef.current) return;
    if (!auth.user) {
      setFailedMessage("Sign in to buy this video.");
      return;
    }

    inFlightRef.current = true;
    const myAttempt = ++attemptIdRef.current;
    setFailedMessage(null);
    setBusyMode("venmo");

    try {
      const res = await withPaymentTimeout(
        createPaidVideoVenmoLink({ data: { videoId, kind } }),
        PAYMENT_TIMEOUT_MS,
      );
      if (attemptIdRef.current !== myAttempt) return;
      if (!res.ok) {
        setFailedMessage(res.message || PAYMENT_FAILED_MESSAGE);
        return;
      }
      setVenmoDone({ url: res.venmoUrl, recipient: res.recipient, amountUsd: res.amountUsd });
    } catch {
      if (attemptIdRef.current === myAttempt) {
        setFailedMessage(PAYMENT_FAILED_MESSAGE);
      }
    } finally {
      if (attemptIdRef.current === myAttempt) {
        inFlightRef.current = false;
        setBusyMode(null);
      }
    }
  };

  const payWithGooglePay = async () => {
    if (inFlightRef.current) return;
    if (!auth.user) {
      setFailedMessage("Sign in to buy this video.");
      return;
    }

    inFlightRef.current = true;
    const myAttempt = ++attemptIdRef.current;
    setFailedMessage(null);
    setBusyMode("gpay");

    try {
      const out = await payWithGooglePayFlow({
        amountUsd: priceCents / 100,
        label: title || "Paid video",
        timeoutMs: PAYMENT_TIMEOUT_MS,
        execute: ({ paymentToken }) =>
          chargeVideoWithGooglePay({ data: { videoId, kind, paymentToken } }),
      });
      if (attemptIdRef.current !== myAttempt) return;
      if (out.kind === "cancelled") return;
      if (out.kind === "timeout" || out.kind === "error" || !out.result.ok) {
        setFailedMessage(PAYMENT_FAILED_MESSAGE);
        return;
      }
      finish();
    } catch {
      if (attemptIdRef.current === myAttempt) {
        setFailedMessage(PAYMENT_FAILED_MESSAGE);
      }
    } finally {
      if (attemptIdRef.current === myAttempt) {
        inFlightRef.current = false;
        setBusyMode(null);
      }
    }
  };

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
        className="max-h-[90dvh] w-full max-w-sm overflow-y-auto rounded-2xl border border-white/15 bg-black p-5 text-white"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: GOLD }}>
              Paid video
            </p>
            <h2 className="mt-1 truncate text-lg font-bold text-white">
              {title || "Unlock this video"}
            </h2>
            <p className="mt-1 text-sm text-white/65">
              Pay once, watch forever. The creator keeps 80%.
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/20 bg-black text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div
          className="mt-4 flex items-center justify-between rounded-xl border px-4 py-3"
          style={{ borderColor: "rgba(255,193,7,0.4)", backgroundColor: "rgba(255,193,7,0.08)" }}
        >
          <span className="text-sm text-white/80">Price</span>
          <span className="text-xl font-bold" style={{ color: GOLD }}>
            {formatPriceCents(priceCents)}
          </span>
        </div>

        {noMethodsAvailable ? (
          <div className="mt-4 space-y-3">
            <div className="rounded-xl border border-white/15 bg-zinc-950 p-4 text-center text-sm text-white">
              {PAYMENTS_UNAVAILABLE_MESSAGE}
            </div>
            <button
              type="button"
              onClick={handleCloseToFeed}
              className="h-11 w-full rounded-xl bg-white text-sm font-bold text-black"
            >
              Close
            </button>
          </div>
        ) : failedMessage ? (
          <div className="mt-4 space-y-3">
            <div className="rounded-xl border border-red-500/40 bg-zinc-950 p-4 text-center text-sm font-semibold text-white">
              {failedMessage}
            </div>
            <button
              type="button"
              onClick={handleCloseToFeed}
              className="h-11 w-full rounded-xl bg-white text-sm font-bold text-black"
            >
              Close
            </button>
          </div>
        ) : venmoDone ? (
          <div className="mt-4 space-y-3">
            <div className="rounded-xl border border-emerald-500/40 bg-zinc-950 p-3 text-sm text-white">
              Send ${venmoDone.amountUsd} to @{venmoDone.recipient} on Venmo to unlock this video.
            </div>
            <a
              href={venmoDone.url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#3D95CE] text-sm font-bold text-white"
            >
              <Wallet className="h-4 w-4" />
              Open Venmo
              <ExternalLink className="h-4 w-4" />
            </a>
            <button
              type="button"
              onClick={handleClose}
              className="h-11 w-full rounded-xl bg-white text-sm font-bold text-black"
            >
              Close
            </button>
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            {busy && (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-white/20 bg-zinc-950 px-3 py-2.5 text-sm text-white">
                <span className="flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Processing...
                </span>
                <button
                  type="button"
                  onClick={handleClose}
                  className="rounded-lg border border-white/25 bg-black px-3 py-1 text-xs font-bold text-white"
                >
                  Close
                </button>
              </div>
            )}

            <div className="space-y-2">
              {venmoAvailable && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void payWithVenmo()}
                  className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#3D95CE] text-sm font-bold text-white disabled:opacity-50"
                >
                  {busyMode === "venmo" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Wallet className="h-4 w-4" />
                  )}
                  {busyMode === "venmo" ? "Processing..." : "Pay with Venmo"}
                </button>
              )}

              <button
                type="button"
                disabled={busy}
                onClick={() => void payWithGooglePay()}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-white text-sm font-bold text-black disabled:opacity-50"
              >
                {busyMode === "gpay" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Wallet className="h-4 w-4" />
                )}
                {busyMode === "gpay" ? "Processing..." : "Pay with Google Pay"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

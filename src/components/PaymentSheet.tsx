import { useEffect, useRef, useState } from "react";
import { Check, ExternalLink, Loader2, ShieldCheck, Wallet, X } from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { googlePayDiagnose, type GooglePayDiagnosis } from "@/lib/googlepay";
import {
  PAYMENT_FAILED_MESSAGE,
  PAYMENT_TIMEOUT_MS,
  PAYMENTS_UNAVAILABLE_MESSAGE,
  withPaymentTimeout,
} from "@/lib/paymentTimeout";
import { chargePlanWithGooglePay, paymentStatus, saveCardForTrial } from "@/lib/payments.functions";
import {
  VENMO_HANDLE,
  activatePaidSubscription,
  cancelSubscription,
  confirmPayment,
  maskCard,
  requestPayment,
  venmoUrl,
  type PaymentMethod,
  type Plan,
  type Subscription,
} from "@/lib/subscriptions";
import { payWithGooglePayFlow } from "@/lib/walletPay";

type Props = {
  /** The plan being bought. `null` closes the sheet. */
  plan: Plan | null;
  handle?: string | null | undefined;
  userId?: string | null | undefined;
  sub: Subscription | null;
  /** True when the user is picking a payment method for a free trial. */
  hasTrial?: boolean;
  onClose: () => void;
  onSignIn?: (() => void) | undefined;
  onTrialMethodSaved?: ((pm: PaymentMethod) => void) | undefined;
};

/**
 * Payment sheet for Coolerup subscriptions (Plus / Pro / VIP).
 *
 * Uses Venmo + Google Pay only (zero Stripe). Enforces a strict 10-second
 * timeout, double-submit protection, and an always-working X / Close button.
 */
export function PaymentSheet({
  plan,
  handle,
  sub,
  hasTrial,
  onClose,
  onSignIn,
  onTrialMethodSaved,
}: Props) {
  const open = Boolean(plan);
  const manage = Boolean(
    plan && sub && sub.planId === plan.id && sub.status === "active" && !hasTrial,
  );

  const [checking, setChecking] = useState(false);
  const [venmoAvailable, setVenmoAvailable] = useState<boolean>(Boolean(VENMO_HANDLE));
  const [venmoRecipient, setVenmoRecipient] = useState<string | null>(VENMO_HANDLE);
  const [gpDiag, setGpDiag] = useState<GooglePayDiagnosis | null>(null);
  const [busy, setBusy] = useState<"venmo" | "gpay" | null>(null);
  const [venmoPending, setVenmoPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const inFlightRef = useRef(false);
  const attemptIdRef = useRef(0);

  useEffect(() => {
    if (!open || !plan) {
      attemptIdRef.current += 1;
      inFlightRef.current = false;
      setBusy(null);
      setError(null);
      setVenmoPending(false);
      return;
    }

    attemptIdRef.current += 1;
    inFlightRef.current = false;
    setBusy(null);
    setError(null);
    setVenmoPending(Boolean(sub && sub.planId === plan.id && sub.status === "pending"));
    setChecking(true);

    let alive = true;
    withPaymentTimeout(
      Promise.all([
        paymentStatus().catch(() => ({
          configured: false,
          venmoConfigured: Boolean(VENMO_HANDLE),
          venmoRecipient: VENMO_HANDLE,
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
        setVenmoRecipient(status?.venmoRecipient ?? VENMO_HANDLE);
        setGpDiag(diag);
      })
      .catch(() => {
        if (!alive) return;
        setVenmoAvailable(Boolean(VENMO_HANDLE));
        setVenmoRecipient(VENMO_HANDLE);
        setGpDiag({ ready: false, reason: "unsupported" });
      })
      .finally(() => {
        if (alive) setChecking(false);
      });

    return () => {
      alive = false;
    };
  }, [open, plan, sub]);

  if (!plan) return null;

  const googlePayReady = Boolean(gpDiag?.ready);
  const noMethodsAvailable = !checking && !venmoAvailable && !googlePayReady;
  const venmoHref = venmoUrl(plan, handle);
  const recipient = venmoRecipient ?? VENMO_HANDLE;

  const handleClose = () => {
    attemptIdRef.current += 1;
    inFlightRef.current = false;
    setBusy(null);
    setError(null);
    onClose();
  };

  async function payWithVenmo() {
    if (!plan || inFlightRef.current) return;
    if (!handle) {
      onSignIn?.();
      return;
    }
    inFlightRef.current = true;
    const myAttempt = ++attemptIdRef.current;
    setBusy("venmo");
    setError(null);
    try {
      requestPayment(handle, plan.id);
      if (attemptIdRef.current !== myAttempt) return;
      setVenmoPending(true);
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

  function confirmVenmoSent() {
    if (!plan || !handle) return;
    confirmPayment(handle);
    toast.success(`${plan.label} unlocked!`);
    handleClose();
  }

  async function payWithGooglePay() {
    if (!plan || inFlightRef.current) return;
    if (!handle) {
      onSignIn?.();
      return;
    }
    inFlightRef.current = true;
    const myAttempt = ++attemptIdRef.current;
    setBusy("gpay");
    setError(null);

    try {
      if (hasTrial) {
        const out = await payWithGooglePayFlow({
          amountUsd: 0,
          label: `${plan.label} free trial`,
          timeoutMs: PAYMENT_TIMEOUT_MS,
          execute: ({ paymentToken }) =>
            saveCardForTrial({ data: { planId: plan.id, paymentToken } }),
        });
        if (attemptIdRef.current !== myAttempt) return;
        if (out.kind === "cancelled") return;
        if (out.kind !== "done") {
          setError(out.message || PAYMENT_FAILED_MESSAGE);
          return;
        }
        onTrialMethodSaved?.(out.paymentMethod);
        handleClose();
        return;
      }

      const out = await payWithGooglePayFlow({
        amountUsd: plan.price,
        label: `Coolerup ${plan.label}`,
        timeoutMs: PAYMENT_TIMEOUT_MS,
        execute: ({ paymentToken }) =>
          chargePlanWithGooglePay({ data: { planId: plan.id, paymentToken } }),
      });
      if (attemptIdRef.current !== myAttempt) return;
      if (out.kind === "cancelled") return;
      if (out.kind !== "done") {
        setError(out.message || PAYMENT_FAILED_MESSAGE);
        return;
      }
      if (!out.result.ok) {
        setError(out.result.message || PAYMENT_FAILED_MESSAGE);
        return;
      }

      activatePaidSubscription(handle, {
        planId: plan.id,
        paymentMethod: out.paymentMethod,
        expiresAt: out.result.expiresAt,
      });
      toast.success(`${plan.label} unlocked!`);
      handleClose();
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
    <Dialog open={open} onOpenChange={(next) => !next && handleClose()}>
      <DialogContent
        hideClose
        className="max-h-[88dvh] overflow-y-auto border-white/20 bg-black text-white sm:max-w-md"
      >
        <div className="flex items-start justify-between gap-3">
          <DialogHeader className="text-left">
            <DialogTitle className="text-white">
              {manage ? `${plan.label} subscription` : `Get ${plan.label}`}
            </DialogTitle>
            <DialogDescription className="text-white/70">
              {plan.emoji} {plan.label} · ${plan.price.toFixed(2)}/mo
            </DialogDescription>
          </DialogHeader>
          <button
            type="button"
            aria-label="Close"
            onClick={handleClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/25 bg-black text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {manage ? (
          <div className="space-y-3">
            {sub?.paymentMethod && (
              <div className="rounded-xl border border-white/20 bg-black p-3 text-sm text-white">
                Payment method: <StoredMethod pm={sub.paymentMethod} />
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                if (handle) cancelSubscription(handle);
                toast.success(`Cancelled ${plan.label}`);
                handleClose();
              }}
              className="h-11 w-full rounded-xl border border-red-500/40 bg-black text-sm font-bold text-red-400"
            >
              Cancel subscription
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
        ) : noMethodsAvailable ? (
          <div className="space-y-3 rounded-xl border border-white/20 bg-black p-4 text-center">
            <p className="text-sm font-semibold text-white">{PAYMENTS_UNAVAILABLE_MESSAGE}</p>
            <button
              type="button"
              onClick={handleClose}
              className="h-11 w-full rounded-xl border border-white/25 bg-black text-sm font-bold text-white"
            >
              Close
            </button>
          </div>
        ) : venmoPending ? (
          <div className="space-y-3">
            <div className="rounded-xl border border-white/20 bg-black p-4 text-sm text-white">
              <p className="font-semibold">
                Send ${plan.price.toFixed(2)} to @{recipient} on Venmo
              </p>
              <p className="mt-1 text-xs text-white/70">
                Include your Coolerup handle{handle ? ` (@${handle})` : ""} in the payment note.
              </p>
            </div>

            <a
              href={venmoHref}
              target="_blank"
              rel="noopener noreferrer"
              className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-white bg-black text-sm font-bold text-white"
            >
              Open Venmo <ExternalLink className="h-4 w-4" />
            </a>

            <button
              type="button"
              onClick={confirmVenmoSent}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#fe2c55] text-sm font-extrabold text-white"
            >
              <Check className="h-4 w-4" /> I sent the Venmo payment
            </button>

            <button
              type="button"
              onClick={() => {
                if (handle) cancelSubscription(handle);
                setVenmoPending(false);
              }}
              className="h-10 w-full rounded-xl border border-white/25 bg-black text-xs font-semibold text-white/75"
            >
              Cancel pending payment
            </button>
          </div>
        ) : (
          <div className="space-y-3">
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

            {error && (
              <p className="rounded-lg border border-red-500/40 bg-black px-3 py-2 text-center text-xs font-medium text-red-400">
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

        <p className="flex items-center justify-center gap-1.5 text-center text-[11px] text-white/60">
          <ShieldCheck className="h-3.5 w-3.5" /> Saves to your account across devices.
        </p>
      </DialogContent>
    </Dialog>
  );
}

/** Small helper for panels that just want to show the stored method. */
export function StoredMethod({ pm }: { pm: PaymentMethod }) {
  return <span className="text-xs">{maskCard(pm)}</span>;
}

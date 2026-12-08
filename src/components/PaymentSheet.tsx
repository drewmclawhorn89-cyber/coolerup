import { useEffect, useRef, useState } from "react";
import { ExternalLink, Loader2, Wallet, X } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { refreshAccountSubscription } from "@/lib/accountSubscriptions";
import { googlePayDiagnose, type GooglePayDiagnosis } from "@/lib/googlepay";
import {
  PAYMENT_FAILED_MESSAGE,
  PAYMENT_TIMEOUT_MS,
  PAYMENTS_UNAVAILABLE_MESSAGE,
  navigateBackToFeed,
  withPaymentTimeout,
} from "@/lib/paymentTimeout";
import { chargePlanWithGooglePay, paymentStatus, saveCardForTrial } from "@/lib/payments.functions";
import { payWithGooglePayFlow } from "@/lib/walletPay";
import {
  VENMO_HANDLE,
  activatePaidSubscription,
  maskCard,
  requestPayment,
  updatePaymentMethod,
  venmoUrl,
  type CardBrand,
  type PaymentMethod,
  type Plan,
  type Subscription,
} from "@/lib/subscriptions";

function toCardBrand(raw: string): CardBrand {
  const b = raw.toLowerCase();
  if (b === "visa" || b === "mastercard" || b === "amex" || b === "discover") return b;
  return "card";
}

type Props = {
  /** The plan being bought. `null` closes the sheet. */
  plan: Plan | null;
  handle?: string | null | undefined;
  sub: Subscription | null;
  onClose: () => void;
  onSignIn?: (() => void) | undefined;
};

/**
 * Tap-to-pay sheet for Coolerup plans (Plus / Pro / VIP).
 *
 * Payment options: Venmo and Google Pay ONLY. Zero Stripe code.
 * Enforces a 10-second timeout, always-working X / Close button, double-tap
 * protection, and an unavailable fallback.
 */
export function PaymentSheet({ plan, handle, sub, onClose, onSignIn }: Props) {
  const open = Boolean(plan);
  const manage = Boolean(
    plan && sub && sub.planId === plan.id && (sub.status === "active" || sub.status === "pending"),
  );

  const [busyMode, setBusyMode] = useState<"venmo" | "gpay" | null>(null);
  const [checking, setChecking] = useState(false);
  const [gpDiag, setGpDiag] = useState<GooglePayDiagnosis | null>(null);
  const [venmoAvailable, setVenmoAvailable] = useState<boolean>(Boolean(VENMO_HANDLE));
  const [failedMessage, setFailedMessage] = useState<string | null>(null);
  const [done, setDone] = useState<{ message: string; venmoHref?: string } | null>(null);

  const inFlightRef = useRef(false);
  const attemptIdRef = useRef(0);

  useEffect(() => {
    if (!open || !plan) {
      attemptIdRef.current += 1;
      inFlightRef.current = false;
      setBusyMode(null);
      return;
    }
    attemptIdRef.current += 1;
    inFlightRef.current = false;
    setBusyMode(null);
    setFailedMessage(null);
    setDone(null);
    setChecking(true);

    let alive = true;
    const statusPromise = withPaymentTimeout(
      Promise.all([
        googlePayDiagnose().catch(
          (): GooglePayDiagnosis => ({ ready: false, reason: "unsupported" }),
        ),
        paymentStatus().catch(() => ({
          configured: false,
          venmoConfigured: Boolean(VENMO_HANDLE),
          venmoRecipient: VENMO_HANDLE,
        })),
      ]),
      4_000,
    );

    statusPromise
      .then(([diag, status]) => {
        if (!alive) return;
        setGpDiag(diag);
        setVenmoAvailable(status?.venmoConfigured !== false);
      })
      .catch(() => {
        if (!alive) return;
        setGpDiag({ ready: false, reason: "unsupported" });
        setVenmoAvailable(Boolean(VENMO_HANDLE));
      })
      .finally(() => {
        if (alive) setChecking(false);
      });

    return () => {
      alive = false;
    };
  }, [open, plan, manage]);

  if (!plan) return null;

  const amount = plan.price;
  const busy = busyMode !== null;
  const googlePayReady = Boolean(gpDiag?.ready);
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

  const finishCharge = (
    charged: Extract<Awaited<ReturnType<typeof chargePlanWithGooglePay>>, { ok: true }>,
    fallbackPm: PaymentMethod,
  ) => {
    const pm: PaymentMethod = {
      ...fallbackPm,
      brand: toCardBrand(charged.card.brand),
      last4: charged.card.last4,
      expMonth: charged.card.expMonth,
      expYear: charged.card.expYear,
    };

    if (charged.status === "succeeded") {
      activatePaidSubscription(handle!, {
        planId: plan.id,
        paymentMethod: pm,
        expiresAt: charged.expiresAt,
        skipServerPersist: true,
      });
      void refreshAccountSubscription(handle!);
      setDone({ message: `${plan.label} is now active (${maskCard(pm)}).` });
      toast.success(`${plan.label} unlocked!`);
    } else {
      requestPayment(handle!, plan.id);
      updatePaymentMethod(handle!, pm);
      void refreshAccountSubscription(handle!);
      setDone({ message: "Payment is processing — your plan activates as soon as it clears." });
      toast.message("Payment processing");
    }
  };

  const payWithGooglePay = async () => {
    if (inFlightRef.current) return;
    if (!handle) {
      onSignIn?.();
      return;
    }

    inFlightRef.current = true;
    const myAttempt = ++attemptIdRef.current;
    setFailedMessage(null);
    setBusyMode("gpay");

    try {
      if (manage) {
        const out = await payWithGooglePayFlow({
          amountUsd: 0,
          label: `Coolerup ${plan.label}`,
          timeoutMs: PAYMENT_TIMEOUT_MS,
          execute: ({ paymentToken }) =>
            saveCardForTrial({ data: { planId: plan.id, paymentToken } }),
        });
        if (attemptIdRef.current !== myAttempt) return;
        if (out.kind === "cancelled") return;
        if (out.kind === "timeout" || out.kind === "error") {
          setFailedMessage(PAYMENT_FAILED_MESSAGE);
          return;
        }
        if (out.result.ok) {
          const pm: PaymentMethod = {
            ...out.paymentMethod,
            brand: toCardBrand(out.result.card.brand),
            last4: out.result.card.last4,
            expMonth: out.result.card.expMonth,
            expYear: out.result.card.expYear,
          };
          updatePaymentMethod(handle, pm);
          setDone({ message: `Payment method (${maskCard(pm)}) saved.` });
          toast.success("Payment method updated");
        } else {
          setFailedMessage(PAYMENT_FAILED_MESSAGE);
        }
        return;
      }

      const out = await payWithGooglePayFlow({
        amountUsd: amount,
        label: `Coolerup ${plan.label}`,
        timeoutMs: PAYMENT_TIMEOUT_MS,
        execute: ({ paymentToken }) =>
          chargePlanWithGooglePay({ data: { planId: plan.id, paymentToken } }),
      });
      if (attemptIdRef.current !== myAttempt) return;
      if (out.kind === "cancelled") return;
      if (out.kind === "timeout" || out.kind === "error") {
        setFailedMessage(PAYMENT_FAILED_MESSAGE);
        return;
      }
      if (out.result.ok) {
        finishCharge(out.result, out.paymentMethod);
      } else {
        setFailedMessage(PAYMENT_FAILED_MESSAGE);
      }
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

  const payWithVenmo = async () => {
    if (inFlightRef.current) return;
    if (!handle) {
      onSignIn?.();
      return;
    }

    inFlightRef.current = true;
    const myAttempt = ++attemptIdRef.current;
    setFailedMessage(null);
    setBusyMode("venmo");

    try {
      const href = await withPaymentTimeout(
        Promise.resolve().then(() => {
          requestPayment(handle, plan.id);
          return venmoUrl(plan, handle);
        }),
        PAYMENT_TIMEOUT_MS,
      );
      if (attemptIdRef.current !== myAttempt) return;
      setDone({
        message: "Tap Open Venmo below to finish your payment, then return here while it clears.",
        venmoHref: href,
      });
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

  const title = manage ? "Payment method" : `Pay for ${plan.label}`;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && handleClose()}>
      <DialogContent
        hideClose
        className="max-h-[88dvh] overflow-y-auto border-white/15 bg-black text-white sm:max-w-md"
      >
        <div className="flex items-start justify-between gap-3">
          <DialogHeader className="text-left">
            <DialogTitle className="text-white">{title}</DialogTitle>
            <DialogDescription className="text-white/70">
              {plan.emoji} {plan.label} · ${plan.price.toFixed(2)}/mo
            </DialogDescription>
          </DialogHeader>
          <button
            type="button"
            aria-label="Close"
            onClick={handleClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/20 bg-black text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {noMethodsAvailable ? (
          <div className="space-y-4 py-2">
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
          <div className="space-y-4 py-2">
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
        ) : done ? (
          <div className="space-y-3">
            <div className="rounded-xl border border-emerald-500/40 bg-zinc-950 p-3 text-sm text-white">
              {done.message}
            </div>
            {done.venmoHref && (
              <a
                href={done.venmoHref}
                target="_blank"
                rel="noopener noreferrer"
                className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#3D95CE] text-sm font-bold text-white"
              >
                <Wallet className="h-4 w-4" />
                Open Venmo
                <ExternalLink className="h-4 w-4" />
              </a>
            )}
            <button
              type="button"
              onClick={handleClose}
              className="h-11 w-full rounded-xl bg-white text-sm font-bold text-black"
            >
              Close
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {!handle && (
              <div className="rounded-xl border border-white/15 bg-zinc-950 p-3 text-sm text-white">
                Sign in first so we can attach the plan to your account.
              </div>
            )}

            <div className="rounded-xl border border-white/15 bg-zinc-950 p-3 text-xs text-white/80">
              {manage ? (
                <>Update your payment method using Venmo or Google Pay.</>
              ) : (
                <>
                  Charged today:{" "}
                  <span className="font-semibold text-white">${amount.toFixed(2)}</span> via Venmo
                  or Google Pay.
                </>
              )}
            </div>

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

            {!handle && (
              <button
                type="button"
                onClick={() => onSignIn?.()}
                className="h-11 w-full rounded-xl border border-white/25 bg-black text-sm font-bold text-white"
              >
                Sign in
              </button>
            )}

            <p className="text-center text-[11px] leading-relaxed text-white/60">
              Your subscription syncs to your account. You can also redeem a gift card code or use a
              1-year free trial anytime.
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Small helper for panels that just want to show the stored method. */
export function StoredMethod({ pm }: { pm: PaymentMethod }) {
  return <span className="text-xs">{maskCard(pm)}</span>;
}

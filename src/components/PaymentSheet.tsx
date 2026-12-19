import { useEffect, useRef, useState } from "react";
import { Loader2, ShieldCheck, Wallet, X } from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { googlePayDiagnose, type GooglePayDiagnosis } from "@/lib/googlepay";
import { GooglePayButton } from "@/components/GooglePayButton";
import { StripePayButton, StripeTrialButton } from "@/components/StripeCardForm";
import { ManualVenmoButton } from "@/components/ManualVenmoButton";
import {
  PAYMENT_FAILED_MESSAGE,
  PAYMENT_TIMEOUT_MS,
  PAYMENTS_UNAVAILABLE_MESSAGE,
  withPaymentTimeout,
} from "@/lib/paymentTimeout";
import { chargePlanWithGooglePay, paymentStatus } from "@/lib/payments.functions";
import { stripeConfigured } from "@/lib/stripeConfig";
import {
  activatePaidSubscription,
  cancelSubscription,
  maskCard,
  type CardBrand,
  type PaymentMethod,
  type Plan,
  type Subscription,
} from "@/lib/subscriptions";
import { payWithGooglePayFlow } from "@/lib/walletPay";
import { subscriptionPriceCents, type SubscriptionBilling } from "@/lib/subscriptionBilling";

type Props = {
  /** The plan being bought. `null` closes the sheet. */
  plan: Plan | null;
  billing?: SubscriptionBilling;
  handle?: string | null | undefined;
  userId?: string | null | undefined;
  sub: Subscription | null;
  /** True when the user is picking a payment method for a free trial. */
  hasTrial?: boolean;
  onClose: () => void;
  onSignIn?: (() => void) | undefined;
  onTrialMethodSaved?: ((pm: PaymentMethod) => void) | undefined;
};

function mapBrand(brand: string): CardBrand {
  switch (brand.toLowerCase()) {
    case "visa":
      return "visa";
    case "mastercard":
      return "mastercard";
    case "amex":
      return "amex";
    case "discover":
      return "discover";
    default:
      return "card";
  }
}

function cardPaymentMethod(card: {
  last4: string;
  brand: string;
  expMonth: number;
  expYear: number;
}): PaymentMethod {
  return {
    brand: mapBrand(card.brand),
    last4: card.last4,
    expMonth: card.expMonth,
    expYear: card.expYear,
    holder: "",
    addedAt: new Date().toISOString(),
    provider: "card",
  };
}

/**
 * Payment sheet for Coolerup subscriptions (Plus / Pro / VIP).
 *
 * Card through Stripe, Google Pay, and manually reviewed Venmo purchases.
 * Enforces a strict timeout,
 * double-submit protection, and an always-working X / Close button.
 */
export function PaymentSheet({
  plan,
  billing = "monthly",
  handle,
  sub,
  hasTrial,
  onClose,
  onSignIn,
  onTrialMethodSaved,
}: Props) {
  const open = Boolean(plan);
  const manage = Boolean(
    plan &&
    sub &&
    sub.planId === plan.id &&
    sub.status === "active" &&
    !hasTrial &&
    (sub.billing ?? "monthly") === billing,
  );

  const [checking, setChecking] = useState(false);
  const [gpDiag, setGpDiag] = useState<GooglePayDiagnosis | null>(null);
  const [busy, setBusy] = useState<"gpay" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const inFlightRef = useRef(false);
  const attemptIdRef = useRef(0);

  useEffect(() => {
    if (!open || !plan) {
      attemptIdRef.current += 1;
      inFlightRef.current = false;
      setBusy(null);
      setError(null);
      return;
    }

    attemptIdRef.current += 1;
    inFlightRef.current = false;
    setBusy(null);
    setError(null);
    setChecking(true);

    let alive = true;
    withPaymentTimeout(
      Promise.all([
        paymentStatus().catch(() => ({ configured: false, googlePayConfigured: false })),
        googlePayDiagnose().catch((): GooglePayDiagnosis => ({
          ready: false,
          reason: "unsupported",
        })),
      ]),
      4_000,
    )
      .then(([, diag]) => {
        if (!alive) return;
        setGpDiag(diag);
      })
      .catch(() => {
        if (!alive) return;
        setGpDiag({ ready: false, reason: "unsupported" });
      })
      .finally(() => {
        if (alive) setChecking(false);
      });

    return () => {
      alive = false;
    };
  }, [open, plan, sub, billing]);

  if (!plan) return null;
  const amountCents = subscriptionPriceCents(plan.id, billing);
  if (amountCents == null) return null;
  const amountUsd = amountCents / 100;

  const googlePayReady = Boolean(gpDiag?.ready);
  const cardReady = stripeConfigured();
  const noMethodsAvailable = !checking && !cardReady && !googlePayReady && Boolean(hasTrial);

  const handleClose = () => {
    attemptIdRef.current += 1;
    inFlightRef.current = false;
    setBusy(null);
    setError(null);
    onClose();
  };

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
      const out = await payWithGooglePayFlow({
        amountUsd,
        label: `Coolerup ${plan.label}`,
        timeoutMs: PAYMENT_TIMEOUT_MS,
        execute: ({ paymentToken }) =>
          chargePlanWithGooglePay({ data: { planId: plan.id, billing, paymentToken } }),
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
        billing,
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
              {plan.emoji} {plan.label} · ${amountUsd.toFixed(2)}
              {billing === "yearly" ? "/year" : "/mo"}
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
                if (handle) cancelSubscription(handle, plan.id);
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
        ) : (
          <div className="space-y-3">
            {hasTrial ? (
              <StripeTrialButton
                planId={plan.id}
                label={`Start ${plan.label} free trial`}
                onStarted={() => {
                  toast.success(`${plan.label} trial started!`);
                  handleClose();
                }}
                onError={setError}
              />
            ) : (
              <StripePayButton
                key={`${plan.id}:${billing}`}
                request={{ purpose: "plan", planId: plan.id, billing }}
                amountLabel={`$${amountUsd.toFixed(2)}`}
                label={`Pay with card`}
                onPaid={(result) => {
                  if (!handle) return;
                  if (result.ok && result.kind === "plan") {
                    activatePaidSubscription(handle, {
                      planId: plan.id,
                      paymentMethod: result.card ? cardPaymentMethod(result.card) : null,
                      expiresAt: result.expiresAt ?? null,
                      billing: result.billing ?? billing,
                    });
                    toast.success(`${plan.label} unlocked!`);
                    handleClose();
                  }
                }}
                onError={setError}
              />
            )}

            {hasTrial && (
              <ManualVenmoButton
                request={{ purpose: "plan", planId: plan.id }}
                disabled={busy !== null}
              />
            )}

            {googlePayReady && (
              <div className="space-y-1.5">
                <GooglePayButton
                  onClick={() => void payWithGooglePay()}
                  disabled={busy !== null}
                  busy={busy === "gpay"}
                />
                <p className="text-center text-[11px] text-white/60">
                  Pay with a card already saved in your Google Wallet.
                </p>
              </div>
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
        {billing === "yearly" && (
          <p className="text-center text-xs text-muted-foreground">
            One payment covers 365 days. Yearly plans do not renew automatically.
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Small helper for panels that just want to show the stored method. */
export function StoredMethod({ pm }: { pm: PaymentMethod }) {
  return <span className="text-xs">{maskCard(pm)}</span>;
}

/** Kept for panels that render a wallet hint next to the card button. */
export function WalletHint() {
  return (
    <p className="flex items-center justify-center gap-1.5 text-[11px] text-white/60">
      <Wallet className="h-3.5 w-3.5" /> Cards are charged securely through Stripe.
    </p>
  );
}

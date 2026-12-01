import { useEffect, useRef, useState } from "react";
import { CardCheckoutForm } from "@/components/CardCheckoutForm";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  HAS_STRIPE,
  googlePayDiagnose,
  requestGooglePay,
  resetGooglePay,
  type GooglePayReason,
} from "@/lib/googlepay";
import {
  chargePlanWithGooglePay,
  confirmPlanPaymentIntent,
  createPlanPaymentIntent,
  paymentStatus,
  saveCardForTrial,
} from "@/lib/payments.functions";
import {
  confirmPayment,
  maskCard,
  requestPayment,
  updatePaymentMethod,
  venmoUrl,
  type PaymentMethod,
  type Plan,
  type Subscription,
} from "@/lib/subscriptions";

/** Maps a gateway brand string ("visa", "VISA") onto our CardBrand union. */
function cardBrandFrom(
  gatewayBrand: string,
  fallback: PaymentMethod["brand"],
): PaymentMethod["brand"] {
  switch (gatewayBrand.toLowerCase()) {
    case "visa":
      return "visa";
    case "mastercard":
      return "mastercard";
    case "amex":
    case "american_express":
      return "amex";
    case "discover":
      return "discover";
    default:
      return fallback;
  }
}

/** Plain-English explanation for why the Google Pay button is disabled. */
function gpayHint(reason: GooglePayReason): string {
  switch (reason) {
    case "script-blocked":
      return "Google Pay couldn't load — an ad blocker or network filter may be blocking pay.google.com. Allow it and tap Try again.";
    case "no-api":
      return "Google Pay didn't pre-check in this browser. The button still works \u2014 if the sheet won't open, try Chrome or Safari.";
    case "no-wallet":
      return "No Google Pay account was detected on this device. If the sheet won't open, add a card at pay.google.com or use a card below.";
    default:
      return "Google Pay isn't available here — use a card below.";
  }
}

type Props = {
  /** The plan being bought. `null` closes the sheet. */
  plan: Plan | null;
  handle?: string | null | undefined;
  sub: Subscription | null;
  onClose: () => void;
  onSignIn?: (() => void) | undefined;
};

/** The Google "G" mark, drawn inline so it works offline. */
function GoogleG({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden="true">
      <path
        fill="#4285F4"
        d="M45.1 24.5c0-1.6-.1-2.8-.4-4.1H24v7.8h12c-.2 2-1.5 5-4.4 7l6.7 5.2c4-3.7 6.8-9.1 6.8-15.9z"
      />
      <path
        fill="#34A853"
        d="M24 46c5.9 0 10.9-1.9 14.5-5.3l-6.9-5.4c-1.9 1.3-4.4 2.2-7.6 2.2-5.8 0-10.7-3.8-12.5-9.1l-7.1 5.5C8 41.1 15.4 46 24 46z"
      />
      <path
        fill="#FBBC05"
        d="M11.5 28.4c-.5-1.4-.8-2.9-.8-4.4s.3-3 .7-4.4l-7.1-5.5C2.8 17 2 20.4 2 24s.8 7 2.3 9.9l7.2-5.5z"
      />
      <path
        fill="#EA4335"
        d="M24 10.5c4.1 0 6.9 1.8 8.5 3.3l6.1-6C34.9 4.3 29.9 2 24 2 15.4 2 8 6.9 4.3 14.1l7.1 5.5c1.8-5.3 6.7-9.1 12.6-9.1z"
      />
    </svg>
  );
}

function GooglePayButton({
  label,
  onClick,
  busy,
  disabled,
}: {
  label: string;
  onClick: () => void;
  busy: boolean;
  disabled: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || busy}
      className="flex h-12 w-full items-center justify-center gap-2 rounded-lg border border-border bg-black text-sm font-medium text-white transition-opacity hover:bg-black/90 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-white dark:text-black dark:hover:bg-white/90"
    >
      <GoogleG className="h-5 w-5" />
      <span>{busy ? "Opening Google Pay…" : label}</span>
    </button>
  );
}

/**
 * Tap-to-pay sheet: opens from a plan's button, offers Google Pay, live
 * Stripe card checkout, or Venmo. Plans only activate after funds succeed.
 */
export function PaymentSheet({ plan, handle, sub, onClose, onSignIn }: Props) {
  const open = Boolean(plan);
  // Managing an existing plan means swapping the card, not buying again.
  const manage = Boolean(
    plan && sub && sub.planId === plan.id && (sub.status === "active" || sub.status === "pending"),
  );

  const [stage, setStage] = useState<"choose" | "card">("choose");
  const [gpayReady, setGpayReady] = useState(false);
  const [gpayReason, setGpayReason] = useState<GooglePayReason>("no-api");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [publishableKeyHint, setPublishableKeyHint] = useState<string | null>(null);
  const verifiedCardRef = useRef<{ amountCents: number; pm: PaymentMethod } | null>(null);

  // Reset whenever a new plan opens the sheet.
  useEffect(() => {
    if (!open) return;
    setStage("choose");
    setError(null);
    setDone(null);
    setBusy(false);
    verifiedCardRef.current = null;
  }, [open, plan?.id, manage]);

  const checkGooglePay = () => {
    googlePayDiagnose().then((d) => {
      setGpayReady(d.ready);
      setGpayReason(d.reason);
    });
  };

  useEffect(() => {
    if (!open) return;
    let alive = true;
    googlePayDiagnose().then((d) => {
      if (!alive) return;
      setGpayReady(d.ready);
      setGpayReason(d.reason);
    });
    if (handle) {
      paymentStatus()
        .then((s) => {
          if (alive && s.publishableKey) setPublishableKeyHint(s.publishableKey);
        })
        .catch(() => {});
    }
    return () => {
      alive = false;
    };
  }, [open, handle]);

  if (!plan) return null;

  const amount = plan.price;
  const amountCents = Math.round(amount * 100);

  const payWithGoogle = async () => {
    setError(null);
    if (!handle) {
      onSignIn?.();
      return;
    }
    setBusy(true);
    try {
      const result = await requestGooglePay(amount, `${plan.label} \u00b7 Coolerup`);
      if (!result.ok) {
        if (result.reason === "cancelled") return;
        if (result.reason === "unavailable") {
          setError(
            "Google Pay couldn't load. If you use an ad blocker, allow pay.google.com and try again \u2014 otherwise use a card below.",
          );
          return;
        }
        setError(
          result.message ?? "Google Pay couldn't complete that payment. Try a card instead.",
        );
        return;
      }

      if (manage) {
        const saved = await saveCardForTrial({
          data: { planId: plan.id, paymentToken: result.token },
        });
        if (!saved.ok) {
          setError(saved.message);
          return;
        }
        updatePaymentMethod(handle, {
          ...result.paymentMethod,
          brand: cardBrandFrom(saved.card.brand, result.paymentMethod.brand),
          last4: saved.card.last4 !== "0000" ? saved.card.last4 : result.paymentMethod.last4,
          expMonth: saved.card.expMonth,
          expYear: saved.card.expYear,
        });
        setDone("Payment method saved.");
        return;
      }

      const charge = await chargePlanWithGooglePay({
        data: { planId: plan.id, paymentToken: result.token },
      });
      if (!charge.ok || charge.status !== "succeeded") {
        setError(
          charge.ok
            ? "Your card payment hasn't cleared yet — plan wasn't activated."
            : charge.message,
        );
        return;
      }

      const pm: PaymentMethod = {
        ...result.paymentMethod,
        brand: cardBrandFrom(charge.card.brand, result.paymentMethod.brand),
        last4: charge.card.last4 !== "0000" ? charge.card.last4 : result.paymentMethod.last4,
        expMonth: charge.card.expMonth,
        expYear: charge.card.expYear,
      };
      requestPayment(handle, plan.id);
      updatePaymentMethod(handle, pm);
      confirmPayment(handle);
      setDone(`Paid $${(charge.amountCents / 100).toFixed(2)} \u2014 ${plan.label} is active.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Google Pay couldn't complete that payment.");
    } finally {
      setBusy(false);
    }
  };

  const payWithVenmo = () => {
    setError(null);
    if (!handle) {
      onSignIn?.();
      return;
    }
    requestPayment(handle, plan.id);
    window.open(venmoUrl(plan, handle), "_blank", "noopener,noreferrer");
    setDone("Opened Venmo — send the payment there, then return here while it clears.");
  };

  const openCardStage = () => {
    setError(null);
    if (!handle) {
      onSignIn?.();
      return;
    }
    setStage("card");
  };

  const title = manage ? "Payment method" : `Pay for ${plan.label}`;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[88dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {plan.emoji} {plan.label} · ${plan.price.toFixed(2)}/mo
          </DialogDescription>
        </DialogHeader>

        {done ? (
          <div className="space-y-3">
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm">
              {done}
            </div>
            <Button className="w-full" onClick={onClose}>
              Done
            </Button>
          </div>
        ) : stage === "card" ? (
          manage ? (
            <div className="space-y-3">
              <div className="rounded-lg border bg-muted/40 p-3 text-xs text-muted-foreground">
                Use Google Pay on the previous screen to vault a verified card for plan renewals.
              </div>
              <Button variant="outline" className="w-full" onClick={() => setStage("choose")}>
                Back
              </Button>
            </div>
          ) : (
            <CardCheckoutForm
              title={`${plan.label} (monthly)`}
              amountCents={amountCents}
              theme="light"
              publishableKeyHint={publishableKeyHint}
              submitLabel={`Pay $${amount.toFixed(2)}`}
              onCreateIntent={async () => {
                const res = await createPlanPaymentIntent({ data: { planId: plan.id } });
                if (!res.ok) return { ok: false, configured: res.configured, message: res.message };
                return {
                  ok: true,
                  clientSecret: res.clientSecret,
                  publishableKey: res.publishableKey,
                };
              }}
              onConfirmPayment={async (paymentIntentId) => {
                const res = await confirmPlanPaymentIntent({
                  data: { planId: plan.id, paymentIntentId },
                });
                if (!res.ok) return { ok: false, message: res.message };
                verifiedCardRef.current = {
                  amountCents: res.amountCents,
                  pm: {
                    brand: cardBrandFrom(res.card.brand, "visa"),
                    last4: res.card.last4,
                    expMonth: res.card.expMonth || 12,
                    expYear: res.card.expYear || new Date().getFullYear() + 3,
                    holder: handle || "Cardholder",
                    addedAt: new Date().toISOString(),
                  },
                };
                return { ok: true };
              }}
              onSuccess={() => {
                const settled = verifiedCardRef.current;
                verifiedCardRef.current = null;
                if (!handle || !settled) return;
                requestPayment(handle, plan.id);
                updatePaymentMethod(handle, settled.pm);
                confirmPayment(handle);
                setDone(
                  `Paid $${(settled.amountCents / 100).toFixed(2)} \u2014 ${plan.label} is active (${maskCard(settled.pm)}).`,
                );
              }}
              onCancel={() => setStage("choose")}
            />
          )
        ) : (
          <div className="space-y-3">
            {!handle && (
              <div className="rounded-lg border bg-muted/40 p-3 text-sm">
                Sign in first so we can attach the plan to your account.
              </div>
            )}

            <div className="rounded-lg border bg-muted/40 p-3 text-xs text-muted-foreground">
              {manage ? (
                <>Your card is what renews the plan. Nothing is charged right now.</>
              ) : (
                <>
                  Charged today:{" "}
                  <span className="font-semibold text-foreground">${amount.toFixed(2)}</span>, then
                  monthly until you cancel.
                </>
              )}
            </div>

            <GooglePayButton
              label={manage ? "Save with Google Pay" : `Pay $${amount.toFixed(2)} with Google Pay`}
              onClick={payWithGoogle}
              busy={busy}
              disabled={busy}
            />
            {!gpayReady && (
              <div className="space-y-1 text-center">
                <p className="text-[11px] text-muted-foreground">{gpayHint(gpayReason)}</p>
                <p className="text-[11px] text-muted-foreground">
                  You can still tap the button above — it will open the Google Pay sheet or tell you
                  exactly what went wrong.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    resetGooglePay();
                    checkGooglePay();
                  }}
                  className="text-[11px] font-medium text-primary underline underline-offset-2"
                >
                  Re-check Google Pay
                </button>
              </div>
            )}
            {!HAS_STRIPE && gpayReady && (
              <p className="text-center text-[11px] text-muted-foreground">
                Live card charging isn&apos;t connected on this deployment yet — a verified payment
                gateway charge is required to activate a plan by card.
              </p>
            )}

            <div className="flex items-center gap-3">
              <span className="h-px flex-1 bg-border" />
              <span className="text-[11px] uppercase tracking-wide text-muted-foreground">or</span>
              <span className="h-px flex-1 bg-border" />
            </div>

            <Button variant="secondary" className="w-full" disabled={busy} onClick={openCardStage}>
              {manage ? "Use a card instead" : "Pay with card"}
            </Button>

            {!manage && (
              <Button
                variant="ghost"
                className="w-full border"
                disabled={busy}
                onClick={payWithVenmo}
              >
                Pay with Venmo
              </Button>
            )}

            {!handle && (
              <Button className="w-full" onClick={() => onSignIn?.()}>
                Sign in
              </Button>
            )}

            {error && <p className="text-center text-xs text-destructive">{error}</p>}

            <p className="text-center text-[11px] leading-relaxed text-muted-foreground">
              Your subscription is saved to this device. We store only the card brand and last 4
              digits.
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

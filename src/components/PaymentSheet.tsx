import { useEffect, useState } from "react";
import { Banknote, CreditCard, DollarSign, Loader2, Smartphone, Wallet } from "lucide-react";
import { toast } from "sonner";
import { StripeCardForm, type TokenizedCardResult } from "@/components/StripeCardForm";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { refreshAccountSubscription } from "@/lib/accountSubscriptions";
import { googlePayDiagnose, type GooglePayDiagnosis } from "@/lib/googlepay";
import { chargePlanWithGooglePay, saveCardForTrial } from "@/lib/payments.functions";
import { prepareStripeWalletRequest, type PreparedWalletRequest } from "@/lib/stripeClient";
import {
  payWithAltMethodFlow,
  payWithApplePayFlow,
  payWithGoogleWalletFlow,
  runWithThreeDSecure,
} from "@/lib/walletPay";
import {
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
 * Tap-to-pay sheet: opens from a plan's button and lets the user pay with
 * Card (Stripe Elements -> PaymentIntent), Google Wallet, or Venmo (no
 * Stripe Hosted Checkout).
 */
export function PaymentSheet({ plan, handle, sub, onClose, onSignIn }: Props) {
  const open = Boolean(plan);
  // Managing an existing plan means swapping the card, not buying again.
  const manage = Boolean(
    plan && sub && sub.planId === plan.id && (sub.status === "active" || sub.status === "pending"),
  );

  const [stage, setStage] = useState<"choose" | "card">("choose");
  const [busyMode, setBusyMode] = useState<"gpay" | "applepay" | "cashapp" | "paypal" | null>(null);
  const [gpDiag, setGpDiag] = useState<GooglePayDiagnosis | null>(null);
  const [preparedWallet, setPreparedWallet] = useState<PreparedWalletRequest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  // Reset whenever a new plan opens the sheet.
  useEffect(() => {
    if (!open || !plan) return;
    setStage("choose");
    setBusyMode(null);
    setError(null);
    setDone(null);
    setPreparedWallet(null);
    let alive = true;
    googlePayDiagnose()
      .then((diag) => {
        if (alive) setGpDiag(diag);
      })
      .catch(() => {
        if (alive) setGpDiag({ ready: false, reason: "unsupported" });
      });
    if (!manage) {
      void prepareStripeWalletRequest(Math.round(plan.price * 100), `Coolerup ${plan.label}`).then(
        (prepared) => {
          if (alive) setPreparedWallet(prepared);
        },
      );
    }
    return () => {
      alive = false;
    };
  }, [open, plan, manage]);

  if (!plan) return null;

  const amount = plan.price;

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
      setDone(`${plan.label} is now active (${maskCard(pm)}).`);
      toast.success(`${plan.label} unlocked!`);
    } else {
      requestPayment(handle!, plan.id);
      updatePaymentMethod(handle!, pm);
      void refreshAccountSubscription(handle!);
      setDone("Payment is processing — your plan activates as soon as it clears.");
      toast.message("Payment processing");
    }
  };

  const handleCardToken = async (cardResult: TokenizedCardResult) => {
    setError(null);
    if (!handle) {
      onSignIn?.();
      throw new Error("Sign in first.");
    }

    const fallbackPm: PaymentMethod = {
      provider: "card",
      brand: toCardBrand(cardResult.brand),
      last4: cardResult.last4,
      expMonth: cardResult.expMonth,
      expYear: cardResult.expYear,
      holder: "Card",
      addedAt: new Date().toISOString(),
    };

    if (manage) {
      const saved = await saveCardForTrial({
        data: { planId: plan.id, paymentToken: cardResult.token },
      });
      if (!saved.ok) throw new Error(saved.message);
      const pm: PaymentMethod = {
        ...fallbackPm,
        brand: toCardBrand(saved.card.brand),
        last4: saved.card.last4,
        expMonth: saved.card.expMonth,
        expYear: saved.card.expYear,
      };
      updatePaymentMethod(handle, pm);
      setDone(`Payment method (${maskCard(pm)}) saved.`);
      toast.success("Payment method updated");
      return;
    }

    const charged = await runWithThreeDSecure(
      (args) => chargePlanWithGooglePay({ data: { planId: plan.id, ...args } }),
      cardResult.token,
    );
    if (!charged.ok) throw new Error(charged.message);
    finishCharge(charged, fallbackPm);
  };

  const payWithGoogleWallet = async () => {
    setError(null);
    if (!handle) {
      onSignIn?.();
      return;
    }
    setBusyMode("gpay");
    try {
      if (manage) {
        const out = await payWithGoogleWalletFlow({
          amountUsd: 0,
          label: `Coolerup ${plan.label}`,
          preparedWallet: null,
          execute: (args) =>
            args.paymentToken
              ? saveCardForTrial({ data: { planId: plan.id, paymentToken: args.paymentToken } })
              : Promise.resolve({ ok: false as const, configured: true, message: "Missing token" }),
        });
        if (out.kind === "cancelled" || out.kind === "redirecting") return;
        if (out.kind === "error") {
          setError(out.message);
          return;
        }
        const saved = out.result;
        if (saved.ok) {
          const pm: PaymentMethod = {
            ...out.paymentMethod,
            brand: toCardBrand(saved.card.brand),
            last4: saved.card.last4,
            expMonth: saved.card.expMonth,
            expYear: saved.card.expYear,
          };
          updatePaymentMethod(handle, pm);
          setDone(`Payment method (${maskCard(pm)}) saved.`);
          toast.success("Payment method updated");
        }
        return;
      }

      const out = await payWithGoogleWalletFlow({
        amountUsd: amount,
        label: `Coolerup ${plan.label}`,
        preparedWallet,
        execute: (args) => chargePlanWithGooglePay({ data: { planId: plan.id, ...args } }),
      });
      if (out.kind === "cancelled" || out.kind === "redirecting") return;
      if (out.kind === "error") {
        setError(out.message);
        return;
      }
      if (out.result.ok) {
        finishCharge(out.result, out.paymentMethod);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Google Wallet payment failed.");
    } finally {
      setBusyMode(null);
    }
  };

  const payWithApplePay = async () => {
    setError(null);
    if (!handle) {
      onSignIn?.();
      return;
    }
    setBusyMode("applepay");
    try {
      if (manage) {
        const out = await payWithApplePayFlow({
          preparedWallet,
          execute: (args) =>
            args.paymentToken
              ? saveCardForTrial({ data: { planId: plan.id, paymentToken: args.paymentToken } })
              : Promise.resolve({ ok: false as const, configured: true, message: "Missing token" }),
        });
        if (out.kind === "cancelled" || out.kind === "redirecting") return;
        if (out.kind === "error") {
          setError(out.message);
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
          setDone(`Payment method (${maskCard(pm)}) saved.`);
          toast.success("Payment method updated");
        }
        return;
      }

      const out = await payWithApplePayFlow({
        preparedWallet,
        execute: (args) => chargePlanWithGooglePay({ data: { planId: plan.id, ...args } }),
      });
      if (out.kind === "cancelled" || out.kind === "redirecting") return;
      if (out.kind === "error") {
        setError(out.message);
        return;
      }
      if (out.result.ok) {
        finishCharge(out.result, out.paymentMethod);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Apple Pay failed.");
    } finally {
      setBusyMode(null);
    }
  };

  const payWithAltMethod = async (method: "cashapp" | "paypal") => {
    setError(null);
    if (!handle) {
      onSignIn?.();
      return;
    }
    setBusyMode(method);
    try {
      const out = await payWithAltMethodFlow({
        method,
        item: { kind: "plan", planId: plan.id },
        amountCents: Math.round(amount * 100),
        returnParams: {
          subscriptions: "1",
          coolerup_pay: "plan",
          plan_id: plan.id,
        },
        confirmIntent: (paymentIntentId) =>
          chargePlanWithGooglePay({ data: { planId: plan.id, paymentIntentId } }),
      });
      if (out.kind === "cancelled" || out.kind === "redirecting") return;
      if (out.kind === "direct_fallback") {
        requestPayment(handle, plan.id);
        window.open(out.url, "_blank", "noopener,noreferrer");
        setDone(
          method === "cashapp"
            ? `Opened Cash App ($${out.handle}) — send the payment there, then return here while it clears.`
            : `Opened PayPal (${out.handle}) — send the payment there, then return here while it clears.`,
        );
        return;
      }
      if (out.kind === "error") {
        setError(out.message);
        return;
      }
      if (out.result.ok) {
        finishCharge(out.result, out.paymentMethod);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : `${method === "cashapp" ? "Cash App" : "PayPal"} payment failed.`,
      );
    } finally {
      setBusyMode(null);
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

  const title = manage ? "Payment method" : `Pay for ${plan.label}`;
  const busy = busyMode !== null;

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
          <div className="space-y-3">
            <StripeCardForm
              amountLabel={`$${amount.toFixed(2)}`}
              submitLabel={manage ? "Save card" : `Pay $${amount.toFixed(2)}`}
              summaryText={
                manage
                  ? `Update the saved card for ${plan.label} ($${amount.toFixed(2)}/mo). No charge today.`
                  : `You'll be charged $${amount.toFixed(2)} today for 1 month of ${plan.label}.`
              }
              onCancel={() => {
                setError(null);
                setStage("choose");
              }}
              onToken={handleCardToken}
            />
            {error && <p className="text-center text-xs text-destructive">{error}</p>}
          </div>
        ) : (
          <div className="space-y-3">
            {!handle && (
              <div className="rounded-lg border bg-muted/40 p-3 text-sm">
                Sign in first so we can attach the plan to your account.
              </div>
            )}

            <div className="rounded-lg border bg-muted/40 p-3 text-xs text-muted-foreground">
              {manage ? (
                <>Update your saved payment method with Card, Apple Pay, or Google Wallet.</>
              ) : (
                <>
                  Charged today:{" "}
                  <span className="font-semibold text-foreground">${amount.toFixed(2)}</span> via
                  Card, Apple Pay, Google Wallet, Cash App, PayPal, or Venmo.
                </>
              )}
            </div>

            <div className="space-y-2">
              <Button
                type="button"
                className="h-12 w-full gap-2 font-bold"
                disabled={busy}
                onClick={() => {
                  if (!handle) {
                    onSignIn?.();
                    return;
                  }
                  setError(null);
                  setStage("card");
                }}
              >
                <CreditCard className="h-4 w-4" />
                {manage ? "Update with Card" : `Pay $${amount.toFixed(2)} with Card`}
              </Button>

              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  className="h-11 gap-1.5 bg-black text-xs font-bold text-white hover:bg-zinc-900 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
                  disabled={busy}
                  onClick={() => void payWithApplePay()}
                >
                  {busyMode === "applepay" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Smartphone className="h-4 w-4" />
                  )}
                  Apple Pay
                </Button>

                <Button
                  type="button"
                  variant="secondary"
                  className="h-11 gap-1.5 bg-zinc-900 text-xs font-bold text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200"
                  disabled={busy}
                  onClick={() => void payWithGoogleWallet()}
                >
                  {busyMode === "gpay" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Wallet className="h-4 w-4" />
                  )}
                  Google Wallet
                </Button>
              </div>

              {!manage && (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      className="h-11 gap-1.5 bg-[#00D632] text-xs font-bold text-white hover:bg-[#00be2c]"
                      disabled={busy}
                      onClick={() => void payWithAltMethod("cashapp")}
                    >
                      {busyMode === "cashapp" ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <DollarSign className="h-4 w-4" />
                      )}
                      Cash App
                    </Button>

                    <Button
                      type="button"
                      variant="secondary"
                      className="h-11 gap-1.5 bg-[#0070BA] text-xs font-bold text-white hover:bg-[#005ea6]"
                      disabled={busy}
                      onClick={() => void payWithAltMethod("paypal")}
                    >
                      {busyMode === "paypal" ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Banknote className="h-4 w-4" />
                      )}
                      PayPal
                    </Button>
                  </div>

                  <Button
                    type="button"
                    variant="outline"
                    className="h-11 w-full gap-2 font-semibold"
                    disabled={busy}
                    onClick={payWithVenmo}
                  >
                    Pay with Venmo
                  </Button>
                </>
              )}
            </div>

            {gpDiag && !gpDiag.ready && !preparedWallet && (
              <p className="text-center text-[11px] text-muted-foreground">
                {gpDiag.reason === "script-blocked"
                  ? "Google Wallet is blocked in this browser — use Card, Apple Pay, Cash App, PayPal, or Venmo."
                  : "Pay with Card, Cash App, PayPal, or Venmo from any browser."}
              </p>
            )}

            {!handle && (
              <Button variant="outline" className="w-full" onClick={() => onSignIn?.()}>
                Sign in
              </Button>
            )}

            {error && <p className="text-center text-xs text-destructive">{error}</p>}

            <p className="text-center text-[11px] leading-relaxed text-muted-foreground">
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

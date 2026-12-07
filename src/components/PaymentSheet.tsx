import { useEffect, useState } from "react";
import { PaymentMethodForm } from "@/components/PaymentMethodForm";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  maskCard,
  requestPayment,
  updatePaymentMethod,
  venmoUrl,
  type PaymentMethod,
  type Plan,
  type Subscription,
} from "@/lib/subscriptions";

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
 * Venmo (no Stripe Checkout).
 */
export function PaymentSheet({ plan, handle, sub, onClose, onSignIn }: Props) {
  const open = Boolean(plan);
  // Managing an existing plan means swapping the card, not buying again.
  const manage = Boolean(
    plan && sub && sub.planId === plan.id && (sub.status === "active" || sub.status === "pending"),
  );

  const [stage, setStage] = useState<"choose" | "card">("choose");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  // Reset whenever a new plan opens the sheet.
  useEffect(() => {
    if (!open) return;
    setStage("choose");
    setError(null);
    setDone(null);
  }, [open, plan?.id, manage]);

  if (!plan) return null;

  const amount = plan.price;

  const saveCardForExistingPlan = (pm: PaymentMethod) => {
    setError(null);
    if (!handle) {
      onSignIn?.();
      return;
    }
    updatePaymentMethod(handle, pm);
    setDone(`Payment method (${maskCard(pm)}) saved.`);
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
            <PaymentMethodForm
              planLabel={plan.label}
              price={amount}
              submitLabel="Save card"
              onCancel={() => setStage("choose")}
              onSubmit={saveCardForExistingPlan}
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
                <>Your payment method keeps track of your plan details.</>
              ) : (
                <>
                  Charged today:{" "}
                  <span className="font-semibold text-foreground">${amount.toFixed(2)}</span> via
                  Venmo, or start your 1-year free trial from the Plans screen with no card needed.
                </>
              )}
            </div>

            {manage ? (
              <Button className="w-full" onClick={() => setStage("card")}>
                Update card details
              </Button>
            ) : (
              <Button className="h-12 w-full" onClick={payWithVenmo}>
                Pay with Venmo
              </Button>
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

import { ManualVenmoButton } from "@/components/ManualVenmoButton";
import { StripeTrialButton } from "@/components/StripeCardForm";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { stripeConfigured } from "@/lib/stripeConfig";
import {
  WEEKEND_DISCOUNT_PERCENT,
  isWeekendSubscriptionSale,
  regularSubscriptionPriceCents,
  subscriptionPriceCents,
  type SubscriptionBilling,
} from "@/lib/subscriptionBilling";
import {
  cancelSubscription,
  maskCard,
  type PaymentMethod,
  type Plan,
  type Subscription,
} from "@/lib/subscriptions";
import { ShieldCheck, Wallet, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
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

/** Paid plans use reviewed Venmo orders; free trials keep existing card setup. */
export function PaymentSheet({
  plan,
  billing = "monthly",
  handle,
  sub,
  hasTrial,
  onClose,
  onSignIn,
}: Props) {
  const [error, setError] = useState<string | null>(null);
  if (!plan) return null;
  const regularCents = regularSubscriptionPriceCents(plan.id, billing);
  const cents = subscriptionPriceCents(plan.id, billing);
  if (cents == null) return null;
  const weekendDiscountApplied =
    isWeekendSubscriptionSale() && regularCents !== null && cents < regularCents;
  const manage =
    sub?.planId === plan.id &&
    sub.status === "active" &&
    !hasTrial &&
    (sub.billing ?? "monthly") === billing;
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        overlayClassName="z-[120]"
        hideClose
        className="z-[120] max-h-[88dvh] overflow-y-auto border-white/20 bg-black text-white sm:max-w-md"
      >
        <div className="flex items-start justify-between gap-3">
          <DialogHeader className="text-left">
            <DialogTitle className="text-white">
              {manage ? `${plan.label} subscription` : `Get ${plan.label}`}
            </DialogTitle>
            <DialogDescription className="text-white/70">
              {plan.emoji} {plan.label} · ${(cents / 100).toFixed(2)}
              {billing === "yearly" ? "/year" : "/mo"}
              {weekendDiscountApplied && regularCents !== null
                ? ` (${WEEKEND_DISCOUNT_PERCENT}% off weekend sale · reg. $${(regularCents / 100).toFixed(2)})`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/25"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {manage ? (
          <div className="space-y-3">
            {sub?.paymentMethod && (
              <p className="text-sm">
                Payment method: <StoredMethod pm={sub.paymentMethod} />
              </p>
            )}
            <button
              type="button"
              className="h-11 w-full rounded-xl border border-red-500/40 text-sm font-bold text-red-400"
              onClick={() => {
                if (handle) cancelSubscription(handle, plan.id);
                toast.success(`Cancelled ${plan.label}`);
                onClose();
              }}
            >
              Cancel subscription
            </button>
          </div>
        ) : !handle ? (
          <button
            type="button"
            onClick={onSignIn}
            className="h-11 w-full rounded-xl border border-white/25 font-bold"
          >
            Sign in to continue
          </button>
        ) : (
          <div className="space-y-3">
            {hasTrial ? (
              stripeConfigured() ? (
                <StripeTrialButton
                  planId={plan.id}
                  label={`Start ${plan.label} free trial`}
                  onStarted={() => {
                    toast.success(`${plan.label} trial started!`);
                    onClose();
                  }}
                  onError={setError}
                />
              ) : (
                <p className="text-sm">
                  Free-trial card setup is currently unavailable. Existing trials are unchanged.
                </p>
              )
            ) : (
              <ManualVenmoButton
                key={`${plan.id}:${billing}`}
                request={{ purpose: "plan", planId: plan.id, billing }}
              />
            )}
            {error && (
              <p role="alert" className="text-sm text-red-400">
                {error}
              </p>
            )}
          </div>
        )}
        <button
          type="button"
          onClick={onClose}
          className="h-11 w-full rounded-xl border border-white/25 text-sm font-bold"
        >
          Close
        </button>
        <p className="flex items-center justify-center gap-1.5 text-center text-[11px] text-white/60">
          <ShieldCheck className="h-3.5 w-3.5" /> Saves to your account across devices.
        </p>
        {!manage && !hasTrial && (
          <p className="text-center text-xs text-white/60">
            One payment covers {billing === "yearly" ? "365" : "30"} days. Venmo purchases do not
            renew automatically.
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
export function StoredMethod({ pm }: { pm: PaymentMethod }) {
  return <span className="text-xs">{maskCard(pm)}</span>;
}
export function WalletHint() {
  return (
    <p className="flex items-center justify-center gap-1.5 text-[11px] text-white/60">
      <Wallet className="h-3.5 w-3.5" /> Pay with Venmo. Purchases unlock after payment review.
    </p>
  );
}

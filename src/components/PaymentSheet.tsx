import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { ManualVenmoCheckout } from "@/components/ManualVenmoCheckout";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { refreshAccountSubscription } from "@/lib/accountSubscriptions";
import { withPaymentTimeout } from "@/lib/paymentTimeout";
import { paymentStatus } from "@/lib/payments.functions";
import { subscriptionItemTypeForPlan } from "@/lib/pendingPurchases";
import { VENMO_HANDLE, maskCard, type PaymentMethod, type Plan, type Subscription } from "@/lib/subscriptions";

type Props = {
  /** The plan being bought. `null` closes the sheet. */
  plan: Plan | null;
  handle?: string | null | undefined;
  userId?: string | null | undefined;
  sub: Subscription | null;
  onClose: () => void;
  onSignIn?: (() => void) | undefined;
};

/**
 * Manual Venmo checkout sheet for Coolerup subscriptions (Plus / Pro / VIP).
 *
 * Flow:
 *  1. Shows Venmo instructions + exact amount + plan + "I Paid" button
 *  2. Tapping "I Paid" writes a `pending_purchases` row and shows "Waiting for approval"
 *  3. Approving unlocks the subscription on the account in Postgres
 *  4. Declining shows "Payment not found"
 *
 * Black background, white text, zero Stripe, no button tap color changes,
 * always-working X / Close button, and strict 10-second timeout.
 */
export function PaymentSheet({ plan, handle, userId, sub, onClose, onSignIn }: Props) {
  const open = Boolean(plan);
  const manage = Boolean(
    plan && sub && sub.planId === plan.id && (sub.status === "active" || sub.status === "pending"),
  );

  const [checking, setChecking] = useState(false);
  const [venmoAvailable, setVenmoAvailable] = useState<boolean>(Boolean(VENMO_HANDLE));
  const [venmoRecipient, setVenmoRecipient] = useState<string | null>(VENMO_HANDLE);
  const [sessionUserId, setSessionUserId] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !plan) return;
    setChecking(true);

    let alive = true;
    const statusPromise = withPaymentTimeout(
      paymentStatus().catch(() => ({
        configured: false,
        venmoConfigured: Boolean(VENMO_HANDLE),
        venmoRecipient: VENMO_HANDLE,
      })),
      4_000,
    );

    statusPromise
      .then((status) => {
        if (!alive) return;
        setVenmoAvailable(status?.venmoConfigured !== false);
        setVenmoRecipient(status?.venmoRecipient ?? VENMO_HANDLE);
      })
      .catch(() => {
        if (!alive) return;
        setVenmoAvailable(Boolean(VENMO_HANDLE));
        setVenmoRecipient(VENMO_HANDLE);
      })
      .finally(() => {
        if (alive) setChecking(false);
      });

    if (!userId && typeof supabase?.auth?.getUser === "function") {
      supabase.auth
        .getUser()
        .then(({ data }) => {
          if (alive) setSessionUserId(data.user?.id ?? null);
        })
        .catch(() => {});
    }

    return () => {
      alive = false;
    };
  }, [open, plan, userId]);

  if (!plan) return null;

  const amountCents = Math.round(plan.price * 100);
  const resolvedUserId = userId ?? sessionUserId ?? null;
  const title = manage ? `${plan.label} subscription` : `Get ${plan.label}`;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        hideClose
        className="max-h-[88dvh] overflow-y-auto border-white/20 bg-black text-white sm:max-w-md"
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
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/25 bg-black text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {(!handle || !resolvedUserId) && (
          <div className="space-y-2 rounded-xl border border-white/20 bg-black p-3 text-sm text-white">
            <p>Sign in first so this purchase saves to your account.</p>
            <button
              type="button"
              onClick={() => onSignIn?.()}
              className="h-10 w-full rounded-xl border border-white bg-black text-sm font-bold text-white"
            >
              Sign in
            </button>
          </div>
        )}

        {checking ? (
          <div className="py-4 text-center text-sm text-white/70">Loading payment details…</div>
        ) : (
          <ManualVenmoCheckout
            userId={resolvedUserId}
            itemType={subscriptionItemTypeForPlan(plan.id)}
            itemId={plan.id}
            itemLabel={`Coolerup ${plan.label} (Monthly)`}
            amountCents={amountCents}
            venmoRecipient={venmoRecipient}
            venmoAvailable={venmoAvailable}
            note={`Coolerup ${plan.label}${handle ? ` (@${handle})` : ""}`}
            metadata={{ planId: plan.id }}
            onSignIn={onSignIn}
            onClose={onClose}
            onApproved={() => {
              if (handle) void refreshAccountSubscription(handle);
            }}
          />
        )}

        <p className="text-center text-[11px] leading-relaxed text-white/60">
          Your subscription saves to your account across iPhone, Android, and web.
        </p>
      </DialogContent>
    </Dialog>
  );
}

/** Small helper for panels that just want to show the stored method. */
export function StoredMethod({ pm }: { pm: PaymentMethod }) {
  return <span className="text-xs">{maskCard(pm)}</span>;
}

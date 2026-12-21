import { useEffect, useState } from "react";
import { toast } from "sonner";
import { RedeemCodeBox } from "@/components/RedeemCodeBox";
import { LifetimeBanner } from "@/components/LifetimeBadge";
import { PaymentSheet } from "@/components/PaymentSheet";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  WEEKEND_DISCOUNT_PERCENT,
  isWeekendSubscriptionSale,
  regularSubscriptionPriceCents,
  subscriptionPriceCents,
  type SubscriptionBilling,
} from "@/lib/subscriptionBilling";
import {
  PLANS,
  cancelSubscription,
  formatExpiry,
  formatPlanPrice,
  maskCard,
  planById,
  useSubscription,
  type Plan,
} from "@/lib/subscriptions";
import { codeSubscriptionSummary } from "@/lib/codes";
import { hasUsedTrial, isTrialActive, useTrial } from "@/lib/trial";
import { startSubscriptionTrial } from "@/lib/subscriptionTrials.functions";
import { startTrial } from "@/lib/trial";

function StatusBadge({ label, tone }: { label: string; tone: "active" | "pending" | "expired" }) {
  const styles = {
    active: "border border-emerald-500/40 bg-black text-emerald-400",
    pending: "border border-amber-500/40 bg-black text-amber-300",
    expired: "border border-white/20 bg-black text-white/70",
  } as const;
  return (
    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${styles[tone]}`}>{label}</span>
  );
}

export function SubscriptionsPanel({
  handle,
  userId,
  onSignIn,
}: {
  handle?: string | null | undefined;
  userId?: string | null | undefined;
  onSignIn?: (() => void) | undefined;
}) {
  const sub = useSubscription(handle);
  const trial = useTrial(handle);
  const codeSummary = codeSubscriptionSummary(sub);
  const [billing, setBilling] = useState<SubscriptionBilling>("monthly");
  const [weekendSale, setWeekendSale] = useState(() => isWeekendSubscriptionSale());
  const [checkout, setCheckout] = useState<{
    plan: Plan;
    billing: SubscriptionBilling;
    hasTrial: boolean;
  } | null>(null);

  useEffect(() => {
    const syncSale = () => setWeekendSale(isWeekendSubscriptionSale());
    syncSale();
    const timer = window.setInterval(syncSale, 60_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") syncSale();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  const openCheckout = (plan: Plan, period: SubscriptionBilling, hasTrial = false) => {
    if (!handle) {
      onSignIn?.();
      return;
    }
    setCheckout({ plan, billing: period, hasTrial });
  };

  const startFreeTrial = async (plan: Plan) => {
    if (!handle) {
      onSignIn?.();
      return;
    }
    try {
      const result = await startSubscriptionTrial({ data: { planId: plan.id } });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      startTrial(handle, plan.id);
      toast.success(`${plan.label} free trial is active for 30 days`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't start the free trial");
    }
  };

  const handleCancel = (planId: string) => {
    if (!handle) return;
    cancelSubscription(handle, planId);
    toast.success(`Cancelled ${planById(planId)?.label ?? "subscription"}`);
  };

  return (
    <div className="mx-auto w-full max-w-2xl space-y-3 bg-black p-4 pb-24 text-white">
      <h2 className="text-xl font-bold text-white">Subscriptions</h2>
      <p className="text-sm text-white/70">
        Coolerup is free to use. Plus, Pro, VIP, 4K, and 8K are optional subscriptions.
      </p>
      <p className="text-sm text-muted-foreground">
        Video and music download limits are separate and apply to this device. YouTube streams
        cannot be downloaded; offline songs need an available audio file or your own file. Creator
        memberships are billed separately. Pro includes 4K Ultra HD, and VIP includes 4K and 8K
        Ultra HD. AI FaceTime shows a talking AI face; the AI does not see your camera.
      </p>

      {weekendSale ? (
        <div className="rounded-xl border border-[#ff2d55]/50 bg-[#ff2d55]/10 p-3 text-sm text-white">
          <p className="font-bold text-[#ff5c7c]">
            Weekend Sale: {WEEKEND_DISCOUNT_PERCENT}% off all subscriptions
          </p>
          <p className="mt-0.5 text-xs text-white/80">
            Every Saturday and Sunday (UTC), all monthly and yearly plans are{" "}
            {WEEKEND_DISCOUNT_PERCENT}% off.
          </p>
        </div>
      ) : (
        <p className="text-xs text-white/60">
          Weekend deal: all subscriptions automatically drop {WEEKEND_DISCOUNT_PERCENT}% off every
          Saturday and Sunday (UTC).
        </p>
      )}

      <ToggleGroup
        type="single"
        value={billing}
        onValueChange={(value) => {
          if (value === "monthly" || value === "yearly") setBilling(value);
        }}
        aria-label="Subscription billing period"
        className="justify-start"
      >
        <ToggleGroupItem value="monthly" aria-label="Monthly subscriptions">
          Monthly
        </ToggleGroupItem>
        <ToggleGroupItem value="yearly" aria-label="Yearly subscriptions">
          Yearly
        </ToggleGroupItem>
      </ToggleGroup>

      {sub?.status === "expired" && (
        <div className="rounded-xl border border-amber-500/40 bg-black p-3 text-sm text-white">
          <span className="font-semibold">Your subscription isn&apos;t active.</span> Choose a plan
          below to subscribe again.
        </div>
      )}

      {sub?.isLifetime && <LifetimeBanner plan={sub.planId} grantedBy={sub.grantedBy ?? null} />}

      {codeSummary && sub?.status === "active" && (
        <div className="rounded-xl border border-emerald-500/40 bg-black p-3 text-sm text-white">
          <p className="font-semibold text-emerald-400">{codeSummary}</p>
          <p className="text-xs text-white/70">
            Redeeming another code adds its months on top of this one.
          </p>
        </div>
      )}

      {trial.active && trial.planId && sub?.status !== "active" && (
        <div className="rounded-xl border border-emerald-500/40 bg-black p-3 text-sm text-white">
          <p className="font-semibold text-emerald-400">
            {planById(trial.planId)?.label ?? trial.planId} active &middot; {trial.label} left
          </p>
          <p className="text-xs text-white/70">All perks in this plan are unlocked.</p>
        </div>
      )}

      {PLANS.map((p) => {
        const regularCents = regularSubscriptionPriceCents(p.id, billing);
        const cents = subscriptionPriceCents(p.id, billing);
        const periodSuffix = billing === "yearly" ? "/year" : "/mo";
        const price =
          cents === null ? "Price unavailable" : `${formatPlanPrice(cents / 100)}${periodSuffix}`;
        const regularPrice =
          regularCents === null ? null : `${formatPlanPrice(regularCents / 100)}${periodSuffix}`;
        const showWeekendDiscount =
          weekendSale && cents !== null && regularCents !== null && cents < regularCents;
        const current = sub?.planId === p.id;
        const currentBilling = sub?.billing ?? "monthly";
        const trialing = isTrialActive(handle, p.id);
        const pending = current && sub?.status === "pending" && currentBilling === billing;
        const active = current && sub?.status === "active";
        const expired = current && sub?.status === "expired";
        const highlighted = pending || active || trialing;
        const lifetime = Boolean(sub?.isLifetime);
        const coveredByLifetime =
          lifetime &&
          (sub?.planId === "all" ||
            current ||
            (sub?.planId === "vip" && (p.id === "pro" || p.id === "plus")) ||
            (sub?.planId === "pro" && p.id === "plus"));

        return (
          <div
            key={p.id}
            aria-label={`${p.label} plan`}
            className={`rounded-xl border bg-black p-4 text-white ${
              highlighted || coveredByLifetime ? "border-white" : "border-white/20"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-lg font-semibold text-white">
                <span>{p.emoji}</span>
                <span>{p.label}</span>
                {showWeekendDiscount && (
                  <span className="rounded-full border border-[#ff2d55]/50 bg-[#ff2d55]/15 px-2 py-0.5 text-xs font-semibold text-[#ff5c7c]">
                    {WEEKEND_DISCOUNT_PERCENT}% OFF
                  </span>
                )}
                {pending && <StatusBadge label="Payment pending" tone="pending" />}
                {active && <StatusBadge label="Active" tone="active" />}
                {trialing && !active && <StatusBadge label="Unlocked" tone="active" />}
                {expired && <StatusBadge label="Inactive" tone="expired" />}
                {coveredByLifetime && <StatusBadge label="Lifetime" tone="active" />}
              </div>
              <div className="text-right text-white">
                {showWeekendDiscount && regularPrice && (
                  <div className="text-xs text-white/45 line-through tabular-nums">
                    {regularPrice}
                  </div>
                )}
                <div className="font-bold tabular-nums">{price}</div>
              </div>
            </div>

            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-white/75">
              {p.perks.map((perk) => (
                <li key={perk}>{perk}</li>
              ))}
            </ul>

            {coveredByLifetime ? (
              <p className="mt-3 rounded-lg border border-amber-400/40 bg-black px-3 py-2 text-xs font-medium text-amber-300">
                Included in your lifetime plan
              </p>
            ) : active ? (
              <div className="mt-3 space-y-2">
                {sub?.paymentMethod && (
                  <div className="rounded-lg border border-white/20 bg-black px-3 py-2 text-xs text-white">
                    {maskCard(sub.paymentMethod)} &middot; exp {formatExpiry(sub.paymentMethod)}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => handleCancel(p.id)}
                  className="h-10 w-full rounded-xl border border-white/25 bg-black text-sm font-bold text-white"
                >
                  Cancel subscription
                </button>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  disabled={cents === null}
                  onClick={() => openCheckout(p, billing)}
                  className="mt-3 h-10 w-full rounded-xl border border-white bg-black text-sm font-bold text-white disabled:opacity-50"
                >
                  {!handle
                    ? `Sign in to subscribe: ${p.label} · ${price}`
                    : pending
                      ? `Finish payment: ${p.label} · ${price}`
                      : sub?.status === "active"
                        ? `Switch to ${p.label} · ${price}`
                        : `Subscribe to ${p.label} · ${price}`}
                </button>
                {!trialing && !hasUsedTrial(handle, p.id) && (
                  <button
                    type="button"
                    onClick={() => void startFreeTrial(p)}
                    className="mt-2 h-10 w-full rounded-xl border border-emerald-400/50 bg-emerald-500/10 text-sm font-bold text-emerald-300"
                  >
                    {handle
                      ? `Start 30-day free trial: ${p.label}`
                      : `Sign in for 30-day free trial: ${p.label}`}
                  </button>
                )}
              </>
            )}
          </div>
        );
      })}

      <RedeemCodeBox handle={handle} onSignIn={onSignIn} className="mt-1" />

      <PaymentSheet
        plan={checkout?.plan ?? null}
        billing={checkout?.billing ?? "monthly"}
        handle={handle}
        userId={userId}
        sub={sub}
        hasTrial={checkout?.hasTrial ?? false}
        onClose={() => setCheckout(null)}
        onSignIn={onSignIn}
      />
    </div>
  );
}

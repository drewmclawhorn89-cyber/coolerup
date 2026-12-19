import { useState } from "react";
import { toast } from "sonner";
import { RedeemCodeBox } from "@/components/RedeemCodeBox";
import { LifetimeBanner } from "@/components/LifetimeBadge";
import { PaymentSheet } from "@/components/PaymentSheet";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { subscriptionPriceCents, type SubscriptionBilling } from "@/lib/subscriptionBilling";
import {
  PLANS,
  QUALITY_PLANS,
  cancelSubscription,
  formatExpiry,
  formatPlanPrice,
  maskCard,
  planById,
  useQualityEntitlement,
  useSubscription,
  type Plan,
} from "@/lib/subscriptions";
import { codeSubscriptionSummary } from "@/lib/codes";
import { isTrialActive, useTrial } from "@/lib/trial";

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
  const qualityEntitlement = useQualityEntitlement(handle);
  const qualitySub = qualityEntitlement.sub;
  const trial = useTrial(handle);
  const codeSummary = codeSubscriptionSummary(sub);
  const [billing, setBilling] = useState<SubscriptionBilling>("monthly");
  const [checkout, setCheckout] = useState<{ plan: Plan; billing: SubscriptionBilling } | null>(
    null,
  );

  const openCheckout = (plan: Plan, period: SubscriptionBilling) => {
    if (!handle) {
      onSignIn?.();
      return;
    }
    setCheckout({ plan, billing: period });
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
        Coolerup is free to use. Plus, Pro, and VIP are optional subscriptions.
      </p>
      <p className="text-sm text-muted-foreground">
        Video and music download limits are separate and apply to this device. YouTube streams
        cannot be downloaded; offline songs need an available audio file or your own file. Creator
        memberships and 4K/8K Ultra HD add-ons are billed separately. AI FaceTime shows a talking AI
        face; the AI does not see your camera.
      </p>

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
        const cents = subscriptionPriceCents(p.id, billing);
        const price =
          cents === null
            ? "Price unavailable"
            : `${formatPlanPrice(cents / 100)}${billing === "yearly" ? "/year" : "/mo"}`;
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
                {pending && <StatusBadge label="Payment pending" tone="pending" />}
                {active && <StatusBadge label="Active" tone="active" />}
                {trialing && !active && <StatusBadge label="Unlocked" tone="active" />}
                {expired && <StatusBadge label="Inactive" tone="expired" />}
                {coveredByLifetime && <StatusBadge label="Lifetime" tone="active" />}
              </div>
              <div className="text-right text-white">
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
            )}
          </div>
        );
      })}

      {/* Paid Ultra HD Video Quality Subscriptions */}
      <section aria-labelledby="uhd-plans-heading" className="space-y-3 pt-3">
        <div>
          <h3 id="uhd-plans-heading" className="text-lg font-bold text-white">
            Ultra HD Video Quality (4K &amp; 8K)
          </h3>
          <p className="text-xs text-white/70">
            Watch, record, go live, and export in Ultra HD. Runs alongside Plus, Pro, and VIP.
          </p>
        </div>

        {QUALITY_PLANS.map((p) => {
          const lifetimeAll = Boolean(qualitySub?.isLifetime && qualitySub.planId === "all");
          const current =
            !lifetimeAll && qualitySub?.planId === p.id && qualitySub.status === "active";
          const includedBy8k =
            p.id === "4k" &&
            !lifetimeAll &&
            qualitySub?.planId === "8k" &&
            qualitySub.status === "active";
          const highlighted = current || includedBy8k || lifetimeAll;

          return (
            <div
              key={p.id}
              aria-label={`${p.label} plan`}
              className={`rounded-xl border bg-black p-4 text-white ${
                highlighted ? "border-white" : "border-white/20"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-lg font-semibold text-white">
                  <span>{p.emoji}</span>
                  <span>{p.label}</span>
                  {current && <StatusBadge label="Active" tone="active" />}
                  {includedBy8k && <StatusBadge label="Included with 8K" tone="active" />}
                  {lifetimeAll && <StatusBadge label="Lifetime" tone="active" />}
                </div>
                <div className="text-right text-white">
                  <div className="font-bold tabular-nums">{formatPlanPrice(p.price)}/mo</div>
                  <div className="text-xs font-medium text-white/70">Monthly add-on</div>
                </div>
              </div>

              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-white/75">
                {p.perks.map((perk) => (
                  <li key={perk}>{perk}</li>
                ))}
              </ul>

              {lifetimeAll ? (
                <p className="mt-3 rounded-lg border border-amber-400/40 bg-black px-3 py-2 text-xs font-medium text-amber-300">
                  Included in your lifetime plan
                </p>
              ) : current ? (
                <div className="mt-3 space-y-2">
                  {qualitySub?.paymentMethod && (
                    <div className="rounded-lg border border-white/20 bg-black px-3 py-2 text-xs text-white">
                      {maskCard(qualitySub.paymentMethod)} &middot; exp{" "}
                      {formatExpiry(qualitySub.paymentMethod)}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => handleCancel(p.id)}
                    className="h-10 w-full rounded-xl border border-white/25 bg-black text-sm font-bold text-white"
                  >
                    Cancel {p.label}
                  </button>
                </div>
              ) : includedBy8k ? (
                <p className="mt-3 rounded-lg border border-emerald-500/40 bg-black px-3 py-2 text-xs font-medium text-emerald-300">
                  Included with your active 8K Ultra HD subscription
                </p>
              ) : !handle ? (
                <button
                  type="button"
                  onClick={() => onSignIn?.()}
                  className="mt-3 h-10 w-full rounded-xl border border-white bg-black text-sm font-bold text-white"
                >
                  Sign in to subscribe &middot; {formatPlanPrice(p.price)}/mo
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => openCheckout(p, "monthly")}
                  className="mt-3 h-10 w-full rounded-xl border border-white bg-black text-sm font-bold text-white"
                >
                  {qualitySub?.status === "active"
                    ? `Switch to ${p.label} — ${formatPlanPrice(p.price)}/mo`
                    : `Subscribe to ${p.label} — ${formatPlanPrice(p.price)}/mo`}
                </button>
              )}
            </div>
          );
        })}
      </section>

      <RedeemCodeBox handle={handle} onSignIn={onSignIn} className="mt-1" />

      <PaymentSheet
        plan={checkout?.plan ?? null}
        billing={checkout?.billing ?? "monthly"}
        handle={handle}
        userId={userId}
        sub={checkout?.plan.maxQuality ? qualitySub : sub}
        onClose={() => setCheckout(null)}
        onSignIn={onSignIn}
      />
    </div>
  );
}

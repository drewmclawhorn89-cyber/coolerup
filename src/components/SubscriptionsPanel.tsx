import { useState } from "react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { subscriptionPriceCents, type SubscriptionBilling } from "@/lib/subscriptionBilling";
import { toast } from "sonner";
import { PaymentSheet } from "@/components/PaymentSheet";
import { RedeemCodeBox } from "@/components/RedeemCodeBox";
import { LifetimeBanner } from "@/components/LifetimeBadge";
import { refreshAccountSubscription } from "@/lib/accountSubscriptions";
import { startSubscriptionTrial } from "@/lib/subscriptionTrials.functions";
import {
  PLANS,
  cancelSubscription,
  formatExpiry,
  maskCard,
  planById,
  useSubscription,
  type Plan,
} from "@/lib/subscriptions";
import { codeSubscriptionSummary } from "@/lib/codes";
import {
  formatTrialRemaining,
  hasUsedTrial,
  isTrialActive,
  saveAccountTrial,
  trialRemainingMs,
  useTrial,
} from "@/lib/trial";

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

  const [sheetPlan, setSheetPlan] = useState<Plan | null>(null);
  const [billing, setBilling] = useState<SubscriptionBilling>("monthly");
  const [startingTrial, setStartingTrial] = useState<string | null>(null);

  const openSheet = (plan: Plan) => {
    if (subscriptionPriceCents(plan.id, billing) == null) return;
    if (!handle) {
      onSignIn?.();
      return;
    }
    setSheetPlan(plan);
  };

  /** Begin this plan's one free year. Each plan gets its own, once. */
  const startPlanTrial = async (plan: Plan) => {
    if (!handle) {
      onSignIn?.();
      return;
    }
    if (hasUsedTrial(handle, plan.id)) {
      toast.error(`Your free ${plan.label} trial has already been used`);
      return;
    }
    setStartingTrial(plan.id);
    try {
      const result = await startSubscriptionTrial({ data: { planId: plan.id } });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      saveAccountTrial(handle, result.trial);
      void refreshAccountSubscription(handle);
      if (Date.parse(result.trial.endsAt) <= Date.now()) {
        toast.error(`Your free ${plan.label} trial has already been used`);
      } else {
        toast.success(`1-year free ${plan.label} trial started — every ${plan.label} perk is on`);
      }
    } catch {
      toast.error("Couldn't start your free trial. Try again.");
    } finally {
      setStartingTrial(null);
    }
  };

  const handleCancel = (planId: string) => {
    if (!handle) return;
    cancelSubscription(handle);
    toast.success(`Cancelled ${PLANS.find((p) => p.id === planId)?.label ?? "subscription"}`);
  };

  return (
    <div className="mx-auto w-full max-w-2xl space-y-3 bg-black p-4 pb-24 text-white">
      <h2 className="text-xl font-bold text-white">Subscriptions</h2>
      <p className="text-sm text-white/70">
        Coolerup is free to use. Optional plans unlock the benefits listed below.
        Pay by card or Venmo, or start a one-year free trial. Trial and paid plans include the same benefits, saved to your account.
      </p>
      <p className="text-sm text-muted-foreground">
        Video and music download limits are separate and apply to this device. YouTube streams cannot be downloaded; offline songs need an available audio file or your own file. Creator memberships are separate purchases. AI FaceTime shows a talking AI face; the AI does not see your camera.
      </p>
      {!handle && <p className="text-sm text-white/70">Sign in to subscribe.</p>}

      <ToggleGroup type="single" value={billing} onValueChange={(value) => {
        if (value === "monthly" || value === "yearly") { setBilling(value); setSheetPlan(null); }
      }} aria-label="Subscription billing period" className="justify-start">
        <ToggleGroupItem value="monthly" aria-label="Monthly subscriptions">Monthly</ToggleGroupItem>
        <ToggleGroupItem value="yearly" aria-label="Yearly subscriptions">Yearly</ToggleGroupItem>
      </ToggleGroup>

      {sub?.status === "expired" && (
        <div className="rounded-xl border border-amber-500/40 bg-black p-3 text-sm text-white">
          <span className="font-semibold">Your subscription isn&apos;t active.</span> Paid features
          are locked until you subscribe below.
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
            {planById(trial.planId)?.label ?? trial.planId} 1-year free trial active &middot;{" "}
            {trial.label} left
          </p>
          <p className="text-xs text-white/70">All perks in this plan are unlocked for 1 year.</p>
        </div>
      )}

      {PLANS.map((p) => {
        const priceCents = subscriptionPriceCents(p.id, billing);
        const priceLabel = priceCents == null ? "Price pending" : `$${(priceCents / 100).toFixed(2)}`;
        const pricePeriod = billing === "yearly" ? "/year" : "/mo";
        const current = sub?.planId === p.id && (sub.billing ?? "monthly") === billing;
        const trialing = isTrialActive(handle, p.id);
        const pending = current && sub?.status === "pending";
        const active = current && sub?.status === "active" && !trialing;
        const expired = current && sub?.status === "expired";
        const planTrialLabel = trialing ? formatTrialRemaining(trialRemainingMs(handle, p.id)) : "";
        const trialSpent = hasUsedTrial(handle, p.id);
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
            role="button"
            tabIndex={0}
            aria-label={`${p.label} plan`}
            onClick={(e) => {
              if ((e.target as HTMLElement).closest("button, a, input")) return;
              openSheet(p);
            }}
            onKeyDown={(e) => {
              if (e.key !== "Enter" && e.key !== " ") return;
              if ((e.target as HTMLElement).closest("button, a, input")) return;
              e.preventDefault();
              openSheet(p);
            }}
            className={`cursor-pointer rounded-xl border bg-black p-4 text-white ${
              highlighted || coveredByLifetime ? "border-white" : "border-white/20"
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="flex flex-wrap items-center gap-2 text-lg font-semibold text-white">
                <span>{p.emoji}</span>
                <span>{p.label}</span>
                {pending && <StatusBadge label="Payment pending" tone="pending" />}
                {active && <StatusBadge label="Active" tone="active" />}
                {trialing && !active && <StatusBadge label="Free trial" tone="active" />}
                {expired && <StatusBadge label="Inactive" tone="expired" />}
                {coveredByLifetime && <StatusBadge label="Lifetime" tone="active" />}
              </div>
              <div className="text-right text-white">
                <div className="font-bold">
                  {priceLabel}
                  {priceCents != null && <span className="text-xs font-normal text-white/65">{pricePeriod}</span>}
                </div>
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
            ) : pending ? (
              <div className="mt-3 space-y-2">
                <p className="text-sm text-white/80">
                  Finish your card payment to unlock {p.label} on your account.
                </p>
                <button
                  type="button"
                  onClick={() => openSheet(p)}
                  className="h-10 w-full rounded-xl border border-white bg-black text-sm font-bold text-white"
                >
                  Finish payment
                </button>
              </div>
            ) : active ? (
              <div className="mt-3 space-y-2">
                {sub.paymentMethod && (
                  <div className="flex items-center justify-between rounded-lg border border-white/20 bg-black px-3 py-2 text-xs text-white">
                    <span>
                      {maskCard(sub.paymentMethod)} &middot; exp {formatExpiry(sub.paymentMethod)}
                    </span>
                    <button
                      type="button"
                      className="font-medium text-white underline underline-offset-2"
                      onClick={() => openSheet(p)}
                    >
                      Manage
                    </button>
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
                  disabled={trialSpent || startingTrial === p.id}
                  onClick={() => void startPlanTrial(p)}
                  className="mt-3 h-10 w-full rounded-xl border border-white/25 bg-black text-sm font-bold text-white disabled:opacity-50"
                >
                  {startingTrial === p.id
                    ? "Starting…"
                    : trialing
                      ? `Trial running \u00b7 ${planTrialLabel} left`
                      : trialSpent
                        ? "Free trial used"
                        : "Start 1-year free trial"}
                </button>
                <button
                  type="button"
                  disabled={priceCents == null}
                  onClick={() => {
                    if (!handle) {
                      onSignIn?.();
                      return;
                    }
                    openSheet(p);
                  }}
                  className="mt-2 h-10 w-full rounded-xl border border-white bg-black text-sm font-bold text-white"
                >
                  {sub?.status === "active" && !trialing
                    ? `Switch to ${p.label} \u2014 ${priceLabel}${priceCents != null ? pricePeriod : ""}`
                    : priceCents == null ? "Yearly price pending" : `Subscribe \u2014 ${priceLabel}${pricePeriod}`}
                </button>
              </>
            )}
          </div>
        );
      })}

      <RedeemCodeBox handle={handle} onSignIn={onSignIn} className="mt-1" />

      <PaymentSheet
        billing={billing}
        plan={sheetPlan}
        handle={handle}
        userId={userId}
        sub={sub}
        onClose={() => setSheetPlan(null)}
        onSignIn={onSignIn ?? undefined}
      />
    </div>
  );
}

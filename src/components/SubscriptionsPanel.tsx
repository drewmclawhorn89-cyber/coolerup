import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { PaymentSheet } from "@/components/PaymentSheet";
import { RedeemCodeBox } from "@/components/RedeemCodeBox";
import { LifetimeBanner } from "@/components/LifetimeBadge";
import { Button } from "@/components/ui/button";
import { refreshAccountSubscription } from "@/lib/accountSubscriptions";
import {
  chargePlanWithGooglePay,
  confirmAppSubscriptionCheckout,
} from "@/lib/payments.functions";
import { startSubscriptionTrial } from "@/lib/subscriptionTrials.functions";
import { syntheticWalletPaymentMethod } from "@/lib/walletPay";
import {
  PLANS,
  activatePaidSubscription,
  cancelSubscription,
  formatExpiry,
  maskCard,
  planById,
  requestPayment,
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
    active: "bg-emerald-500/15 text-emerald-500 border border-emerald-500/30",
    pending: "bg-amber-500/15 text-amber-500 border border-amber-500/30",
    expired: "bg-muted text-muted-foreground border",
  } as const;
  return (
    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${styles[tone]}`}>{label}</span>
  );
}

export function SubscriptionsPanel({
  handle,
  onSignIn,
}: {
  handle?: string | null | undefined;
  onSignIn?: (() => void) | undefined;
}) {
  const sub = useSubscription(handle);
  // Live free-year state: ticks every second so countdowns stay accurate.
  const trial = useTrial(handle);
  const codeSummary = codeSubscriptionSummary(sub);
  const confirmedSessionRef = useRef<string | null>(null);

  // Plan whose tap-to-pay sheet is open, if any.
  const [sheetPlan, setSheetPlan] = useState<Plan | null>(null);
  const [startingTrial, setStartingTrial] = useState<string | null>(null);

  // Finalize Stripe Checkout redirects back onto Settings / Paywall.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    const sessionId = url.searchParams.get("app_sub_session");
    const canceled = url.searchParams.get("app_sub_canceled");

    if (canceled) {
      url.searchParams.delete("app_sub_canceled");
      window.history.replaceState({}, "", url.toString());
      toast.message("Checkout canceled");
      return;
    }

    const payKind = url.searchParams.get("coolerup_pay");
    const returnedPlanId = url.searchParams.get("plan_id");
    const returnedIntentId = url.searchParams.get("payment_intent");
    const returnedMethod = url.searchParams.get("coolerup_pay_method");

    if (payKind === "plan" && returnedPlanId && returnedIntentId && handle) {
      if (confirmedSessionRef.current === returnedIntentId) return;
      confirmedSessionRef.current = returnedIntentId;
      let alive = true;
      void (async () => {
        try {
          const res = await chargePlanWithGooglePay({
            data: { planId: returnedPlanId, paymentIntentId: returnedIntentId },
          });
          for (const key of [
            "coolerup_pay",
            "coolerup_pay_method",
            "plan_id",
            "payment_intent",
            "payment_intent_client_secret",
            "redirect_status",
          ]) {
            url.searchParams.delete(key);
          }
          window.history.replaceState({}, "", url.toString());
          if (!alive) return;
          if (!res.ok) {
            toast.error(res.message);
            return;
          }
          const label = planById(returnedPlanId)?.label ?? returnedPlanId;
          const walletPm =
            returnedMethod === "cashapp" || returnedMethod === "paypal"
              ? syntheticWalletPaymentMethod(returnedMethod)
              : undefined;
          if (res.status === "succeeded") {
            activatePaidSubscription(handle, {
              planId: returnedPlanId,
              ...(walletPm ? { paymentMethod: walletPm } : {}),
              expiresAt: res.expiresAt,
              skipServerPersist: true,
            });
            void refreshAccountSubscription(handle);
            toast.success(`${label} is now active!`);
          } else {
            requestPayment(handle, returnedPlanId);
            void refreshAccountSubscription(handle);
            toast.message("Payment is processing — your plan activates as soon as it clears.");
          }
        } catch (err) {
          if (!alive) return;
          toast.error(err instanceof Error ? err.message : "Could not confirm payment");
        }
      })();
      return () => {
        alive = false;
      };
    }

    if (!sessionId || !handle) return;
    if (confirmedSessionRef.current === sessionId) return;
    confirmedSessionRef.current = sessionId;

    let alive = true;
    void (async () => {
      try {
        const res = await confirmAppSubscriptionCheckout({ data: { sessionId } });
        url.searchParams.delete("app_sub_session");
        window.history.replaceState({}, "", url.toString());
        if (!alive) return;
        if (!res.ok) {
          toast.error(res.message);
          return;
        }
        const label = planById(res.planId)?.label ?? res.planId;
        if (res.status === "active") {
          activatePaidSubscription(handle, {
            planId: res.planId,
            expiresAt: res.expiresAt,
            skipServerPersist: true,
          });
          void refreshAccountSubscription(handle);
          toast.success(`${label} is now active!`);
        } else {
          requestPayment(handle, res.planId);
          void refreshAccountSubscription(handle);
          toast.message("Payment is processing — your plan activates as soon as it clears.");
        }
      } catch (err) {
        if (!alive) return;
        toast.error(err instanceof Error ? err.message : "Could not confirm payment");
      }
    })();

    return () => {
      alive = false;
    };
  }, [handle]);

  const openSheet = (plan: Plan) => {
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
    <div className="mx-auto w-full max-w-2xl space-y-3 p-4 pb-24">
      <h2 className="text-xl font-bold">Subscriptions</h2>
      <p className="text-sm text-muted-foreground">
        Pick a plan and pay with Card, Apple Pay, Google Wallet, Cash App, PayPal, or Venmo, or
        start a one-year free trial &mdash; no card needed.
      </p>
      {!handle && <p className="text-sm text-muted-foreground">Sign in to subscribe.</p>}

      {sub?.status === "expired" && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          <span className="font-semibold">Your subscription isn&apos;t active.</span> Paid features
          are locked until you subscribe below.
        </div>
      )}

      {sub?.isLifetime && <LifetimeBanner plan={sub.planId} grantedBy={sub.grantedBy ?? null} />}

      {codeSummary && sub?.status === "active" && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm">
          <p className="font-semibold text-emerald-700 dark:text-emerald-400">{codeSummary}</p>
          <p className="text-xs text-muted-foreground">
            Redeeming another code adds its months on top of this one.
          </p>
        </div>
      )}

      {trial.active && trial.planId && sub?.status !== "active" && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm">
          <p className="font-semibold text-emerald-700 dark:text-emerald-400">
            {planById(trial.planId)?.label ?? trial.planId} 1-year free trial active &middot;{" "}
            {trial.label} left
          </p>
          <p className="text-xs text-muted-foreground">
            All perks in this plan are unlocked for 1 year.
          </p>
        </div>
      )}

      {PLANS.map((p) => {
        const current = sub?.planId === p.id;
        const trialing = isTrialActive(handle, p.id);
        const pending = current && sub?.status === "pending";
        // Account-backed free trials are not paid renewals. Show their trial
        // countdown instead of an Active badge and a cancel-renewal button.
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
            className={`cursor-pointer rounded-xl border bg-card p-4 transition-colors hover:border-primary/60 active:scale-[0.995] ${
              highlighted || coveredByLifetime ? "border-primary" : ""
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="flex flex-wrap items-center gap-2 text-lg font-semibold">
                <span>{p.emoji}</span>
                <span>{p.label}</span>
                {pending && <StatusBadge label="Payment pending" tone="pending" />}
                {active && <StatusBadge label="Active" tone="active" />}
                {trialing && !active && <StatusBadge label="Free trial" tone="active" />}
                {expired && <StatusBadge label="Inactive" tone="expired" />}
                {coveredByLifetime && <StatusBadge label="Lifetime" tone="active" />}
              </div>
              <div className="text-right">
                <div className="font-bold">
                  ${p.price.toFixed(2)}
                  <span className="text-xs font-normal text-muted-foreground">/mo</span>
                </div>
              </div>
            </div>

            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
              {p.perks.map((perk) => (
                <li key={perk}>{perk}</li>
              ))}
            </ul>

            {coveredByLifetime ? (
              <p className="mt-3 rounded-lg border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-300">
                Included in your lifetime plan
              </p>
            ) : pending ? (
              <div className="mt-3 space-y-2">
                <p className="text-sm text-muted-foreground">
                  Payment pending &mdash; waiting for confirmation of your payment.
                </p>
                <Button className="w-full" onClick={() => openSheet(p)}>
                  Choose another payment method
                </Button>
                <Button className="w-full" variant="secondary" onClick={() => handleCancel(p.id)}>
                  Cancel
                </Button>
              </div>
            ) : active ? (
              <div className="mt-3 space-y-2">
                {sub.paymentMethod && (
                  <div className="flex items-center justify-between rounded-lg border bg-muted/30 px-3 py-2 text-xs">
                    <span>
                      {maskCard(sub.paymentMethod)} &middot; exp {formatExpiry(sub.paymentMethod)}
                    </span>
                    <button
                      type="button"
                      className="font-medium text-primary underline underline-offset-2"
                      onClick={() => openSheet(p)}
                    >
                      Change
                    </button>
                  </div>
                )}
                <Button className="w-full" variant="secondary" onClick={() => handleCancel(p.id)}>
                  Cancel subscription
                </Button>
              </div>
            ) : (
              <>
                <Button
                  className="mt-3 w-full"
                  variant="secondary"
                  disabled={trialSpent || startingTrial === p.id}
                  onClick={() => void startPlanTrial(p)}
                >
                  {startingTrial === p.id
                    ? "Starting…"
                    : trialing
                      ? `Trial running \u00b7 ${planTrialLabel} left`
                      : trialSpent
                        ? "Free trial used"
                        : "Start 1-year free trial"}
                </Button>
                <Button
                  className="mt-2 w-full"
                  onClick={() => {
                    if (!handle) {
                      onSignIn?.();
                      return;
                    }
                    openSheet(p);
                  }}
                >
                  {sub?.status === "active" && !trialing
                    ? `Switch to ${p.label} \u2014 $${p.price.toFixed(2)}/mo`
                    : `Get ${p.label} \u2014 $${p.price.toFixed(2)}/mo`}
                </Button>
              </>
            )}
          </div>
        );
      })}

      <p className="pt-1 text-center text-xs text-muted-foreground">
        Plans renew monthly until you cancel. Cancel anytime and you keep your perks until the end
        of the period you paid for.
      </p>

      <RedeemCodeBox handle={handle} onSignIn={onSignIn} className="mt-1" />

      <PaymentSheet
        plan={sheetPlan}
        handle={handle}
        sub={sub}
        onClose={() => setSheetPlan(null)}
        onSignIn={onSignIn ?? undefined}
      />
    </div>
  );
}

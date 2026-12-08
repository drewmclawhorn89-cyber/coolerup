import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { PaymentSheet } from "@/components/PaymentSheet";
import { RedeemCodeBox } from "@/components/RedeemCodeBox";
import { LifetimeBanner } from "@/components/LifetimeBadge";
import { supabase } from "@/integrations/supabase/client";
import { refreshAccountSubscription } from "@/lib/accountSubscriptions";
import {
  PAYMENT_NOT_FOUND_MESSAGE,
  PENDING_PURCHASES_EVENT,
  WAITING_FOR_APPROVAL_MESSAGE,
  isUuid,
  subscriptionItemTypeForPlan,
  type PendingPurchaseRow,
} from "@/lib/pendingPurchases";
import { myPendingPurchases } from "@/lib/pendingPurchases.functions";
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

function StatusBadge({ label, tone }: { label: string; tone: "active" | "pending" | "declined" | "expired" }) {
  const styles = {
    active: "border border-emerald-500/40 bg-black text-emerald-400",
    pending: "border border-amber-500/40 bg-black text-amber-300",
    declined: "border border-red-500/40 bg-black text-red-400",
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
  const [startingTrial, setStartingTrial] = useState<string | null>(null);
  const [resolvedUserId, setResolvedUserId] = useState<string | null>(userId ?? null);
  const [pendingByPlan, setPendingByPlan] = useState<Record<string, PendingPurchaseRow>>({});

  useEffect(() => {
    if (userId) {
      setResolvedUserId(userId);
      return;
    }
    if (!handle || typeof supabase?.auth?.getUser !== "function") {
      setResolvedUserId(null);
      return;
    }
    let alive = true;
    supabase.auth
      .getUser()
      .then(({ data }) => {
        if (alive) setResolvedUserId(data.user?.id ?? null);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [userId, handle]);

  const loadPending = useCallback(async () => {
    if (!resolvedUserId && !handle) {
      setPendingByPlan({});
      return;
    }
    try {
      const rows = await myPendingPurchases({ data: {} });
      const map: Record<string, PendingPurchaseRow> = {};
      for (const row of rows) {
        if (
          row.item_type === "plus" ||
          row.item_type === "pro" ||
          row.item_type === "vip" ||
          row.item_type === "subscription"
        ) {
          const planId = (row.metadata.planId || row.item_id || row.item_type).toLowerCase();
          if (!map[planId]) map[planId] = row;
        }
      }
      setPendingByPlan(map);
      if (handle && rows.some((r) => r.status === "approved")) {
        void refreshAccountSubscription(handle);
      }
    } catch {
      // ignore read errors when offline
    }
  }, [resolvedUserId, handle]);

  useEffect(() => {
    void loadPending();
    const onChange = () => void loadPending();
    window.addEventListener(PENDING_PURCHASES_EVENT, onChange);

    let channel: ReturnType<typeof supabase.channel> | null = null;
    if (isUuid(resolvedUserId) && typeof supabase.channel === "function") {
      try {
        channel = supabase
          .channel(`subs-pending:${resolvedUserId}`)
          .on(
            "postgres_changes",
            {
              event: "*",
              schema: "public",
              table: "pending_purchases",
              filter: `user_id=eq.${resolvedUserId}`,
            },
            () => void loadPending(),
          )
          .on(
            "postgres_changes",
            {
              event: "*",
              schema: "public",
              table: "user_subscriptions",
              filter: `user_id=eq.${resolvedUserId}`,
            },
            () => {
              if (handle) void refreshAccountSubscription(handle);
              void loadPending();
            },
          )
          .subscribe();
      } catch {
        // Realtime optional
      }
    }

    return () => {
      window.removeEventListener(PENDING_PURCHASES_EVENT, onChange);
      if (channel && typeof supabase.removeChannel === "function") {
        void supabase.removeChannel(channel);
      }
    };
  }, [resolvedUserId, handle, loadPending]);

  const hasPendingPlan = Object.values(pendingByPlan).some((r) => r.status === "pending");

  useEffect(() => {
    if (!resolvedUserId || !hasPendingPlan) return;
    const timer = window.setInterval(() => {
      void loadPending();
      if (handle) void refreshAccountSubscription(handle);
    }, 6_000);
    return () => window.clearInterval(timer);
  }, [resolvedUserId, handle, hasPendingPlan, loadPending]);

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
    <div className="mx-auto w-full max-w-2xl space-y-3 bg-black p-4 pb-24 text-white">
      <h2 className="text-xl font-bold text-white">Subscriptions</h2>
      <p className="text-sm text-white/70">
        Pick a plan to see Venmo payment instructions, or start a one-year free trial &mdash;
        everything saves directly to your account.
      </p>
      {!handle && <p className="text-sm text-white/70">Sign in to subscribe.</p>}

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
          <p className="text-xs text-white/70">
            All perks in this plan are unlocked for 1 year.
          </p>
        </div>
      )}

      {PLANS.map((p) => {
        const current = sub?.planId === p.id;
        const trialing = isTrialActive(handle, p.id);
        const pendingRow = pendingByPlan[p.id] ?? pendingByPlan[subscriptionItemTypeForPlan(p.id)];
        const dbPending = pendingRow?.status === "pending";
        const dbDeclined = pendingRow?.status === "declined" && !(current && sub?.status === "active");
        const pending = dbPending || (current && sub?.status === "pending");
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
                {pending && <StatusBadge label={WAITING_FOR_APPROVAL_MESSAGE} tone="pending" />}
                {dbDeclined && !pending && (
                  <StatusBadge label={PAYMENT_NOT_FOUND_MESSAGE} tone="declined" />
                )}
                {active && <StatusBadge label="Active" tone="active" />}
                {trialing && !active && <StatusBadge label="Free trial" tone="active" />}
                {expired && <StatusBadge label="Inactive" tone="expired" />}
                {coveredByLifetime && <StatusBadge label="Lifetime" tone="active" />}
              </div>
              <div className="text-right text-white">
                <div className="font-bold">
                  ${p.price.toFixed(2)}
                  <span className="text-xs font-normal text-white/65">/mo</span>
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
                  {WAITING_FOR_APPROVAL_MESSAGE} &mdash; your plan activates on your account as soon as
                  your Venmo payment is approved.
                </p>
                <button
                  type="button"
                  onClick={() => openSheet(p)}
                  className="h-10 w-full rounded-xl border border-white bg-black text-sm font-bold text-white"
                >
                  View payment status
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
                      View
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
                  onClick={() => {
                    if (!handle) {
                      onSignIn?.();
                      return;
                    }
                    openSheet(p);
                  }}
                  className="mt-2 h-10 w-full rounded-xl border border-white bg-black text-sm font-bold text-white"
                >
                  {dbDeclined
                    ? `Try ${p.label} again \u2014 $${p.price.toFixed(2)}/mo`
                    : sub?.status === "active" && !trialing
                      ? `Switch to ${p.label} \u2014 $${p.price.toFixed(2)}/mo`
                      : `Buy ${p.label} \u2014 $${p.price.toFixed(2)}/mo`}
                </button>
              </>
            )}
          </div>
        );
      })}

      <p className="pt-1 text-center text-xs text-white/65">
        Plans unlock on your account once approved and transfer automatically when you switch
        devices.
      </p>

      <RedeemCodeBox handle={handle} onSignIn={onSignIn} className="mt-1" />

      <PaymentSheet
        plan={sheetPlan}
        handle={handle}
        userId={resolvedUserId}
        sub={sub}
        onClose={() => setSheetPlan(null)}
        onSignIn={onSignIn ?? undefined}
      />
    </div>
  );
}

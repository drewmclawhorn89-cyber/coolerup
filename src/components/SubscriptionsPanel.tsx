import { useState } from "react";
import { toast } from "sonner";
import { RedeemCodeBox } from "@/components/RedeemCodeBox";
import { LifetimeBanner } from "@/components/LifetimeBadge";
import { PaymentSheet } from "@/components/PaymentSheet";
import { supabase } from "@/integrations/supabase/client";
import { refreshAccountSubscription } from "@/lib/accountSubscriptions";
import { applyOwnerFollowerFloor, useFollowerCount } from "@/lib/followerRequirement";
import { claimFreeSubscription } from "@/lib/subscriptions.functions";
import {
  PLANS,
  QUALITY_PLANS,
  activateFreeSubscription,
  cancelSubscription,
  formatExpiry,
  formatPlanPrice,
  maskCard,
  meetsPlanFollowerRequirement,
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
  isAdmin,
  followerCount,
  onSignIn,
}: {
  handle?: string | null | undefined;
  userId?: string | null | undefined;
  isAdmin?: boolean | undefined;
  followerCount?: number | undefined;
  onSignIn?: (() => void) | undefined;
}) {
  const sub = useSubscription(handle);
  const qualityEntitlement = useQualityEntitlement(handle);
  const qualitySub = qualityEntitlement.sub;
  const trial = useTrial(handle);
  const codeSummary = codeSubscriptionSummary(sub);
  const fetched = useFollowerCount(
    followerCount === undefined ? userId : null,
    followerCount === undefined ? handle : null,
  );
  const effectiveFollowerCount = applyOwnerFollowerFloor(handle, followerCount ?? fetched.count);
  const loadingFollowers = followerCount === undefined && fetched.loading;
  const [claimingPlan, setClaimingPlan] = useState<string | null>(null);
  const [checkoutPlan, setCheckoutPlan] = useState<Plan | null>(null);

  const handleClaimPlan = async (plan: Plan) => {
    if (!handle) {
      onSignIn?.();
      return;
    }
    if (!meetsPlanFollowerRequirement(plan.id, effectiveFollowerCount, Boolean(isAdmin), handle)) {
      toast.error(
        `You need ${plan.requiredFollowers.toLocaleString()} followers to unlock ${plan.label}. You have ${effectiveFollowerCount.toLocaleString()}.`,
      );
      return;
    }

    setClaimingPlan(plan.id);
    try {
      let handledOnServer = false;
      try {
        const res = await claimFreeSubscription({ data: { planId: plan.id } });
        if (res.ok) {
          activateFreeSubscription(handle, {
            planId: plan.id,
            followerCount: res.followerCount,
            isAdmin: Boolean(isAdmin),
            skipServerPersist: true,
          });
          void refreshAccountSubscription(handle);
          toast.success(`${plan.label} unlocked for free!`);
          handledOnServer = true;
        } else if (res.insufficientFollowers) {
          toast.error(res.message);
          handledOnServer = true;
        }
      } catch {
        /* Try direct Supabase RPC or local/Firebase fallback below. */
      }

      if (!handledOnServer && typeof supabase?.rpc === "function") {
        try {
          const { data: rpcData, error: rpcError } = await supabase.rpc(
            "claim_free_subscription" as never,
            { p_plan_id: plan.id } as never,
          );
          const parsed =
            rpcData && typeof rpcData === "object" ? (rpcData as Record<string, unknown>) : null;
          if (!rpcError && parsed) {
            if (parsed["ok"] === true) {
              const count = Number(parsed["followerCount"] ?? effectiveFollowerCount);
              activateFreeSubscription(handle, {
                planId: plan.id,
                followerCount: count,
                isAdmin: Boolean(isAdmin),
                skipServerPersist: true,
              });
              void refreshAccountSubscription(handle);
              toast.success(`${plan.label} unlocked for free!`);
              handledOnServer = true;
            } else if (parsed["insufficientFollowers"] === true) {
              toast.error(
                String(
                  parsed["error"] ??
                    `You need ${plan.requiredFollowers.toLocaleString()} followers to unlock ${plan.label}.`,
                ),
              );
              handledOnServer = true;
            }
          }
        } catch {
          /* Fall back to client activation below */
        }
      }

      if (!handledOnServer) {
        const local = activateFreeSubscription(handle, {
          planId: plan.id,
          followerCount: effectiveFollowerCount,
          isAdmin: Boolean(isAdmin),
        });
        if (!local.ok) {
          toast.error(local.message);
          return;
        }
        toast.success(`${plan.label} unlocked for free!`);
      }
    } finally {
      setClaimingPlan(null);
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
        Plus, Pro, and VIP are free — unlock them with followers: 100 followers for Plus, 200
        followers for Pro, and 300 followers for VIP. 4K Ultra HD is $1.99/mo and 8K Ultra HD is
        $2.99/mo.
      </p>
      <p className="text-sm text-muted-foreground">
        Video and music download limits are separate and apply to this device. YouTube streams
        cannot be downloaded; offline songs need an available audio file or your own file. Creator
        memberships and 4K/8K Ultra HD add-ons are billed separately. AI FaceTime shows a talking AI
        face; the AI does not see your camera.
      </p>

      {!handle ? (
        <p className="text-sm text-white/70">Sign in to check your followers and unlock a plan.</p>
      ) : (
        <div className="rounded-xl border border-white/20 bg-black px-3 py-2 text-sm text-white">
          Your followers:{" "}
          <span className="font-bold">
            {loadingFollowers ? "…" : effectiveFollowerCount.toLocaleString()}
          </span>
        </div>
      )}

      {sub?.status === "expired" && (
        <div className="rounded-xl border border-amber-500/40 bg-black p-3 text-sm text-white">
          <span className="font-semibold">Your subscription isn&apos;t active.</span> Unlock a free
          tier below once you meet its follower requirement.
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
        const current = sub?.planId === p.id;
        const trialing = isTrialActive(handle, p.id);
        const pending = current && sub?.status === "pending";
        const active = current && sub?.status === "active" && !trialing;
        const expired = current && sub?.status === "expired";
        const highlighted = pending || active || trialing;
        const lifetime = Boolean(sub?.isLifetime);
        const coveredByLifetime =
          lifetime &&
          (sub?.planId === "all" ||
            current ||
            (sub?.planId === "vip" && (p.id === "pro" || p.id === "plus")) ||
            (sub?.planId === "pro" && p.id === "plus"));
        const eligible = meetsPlanFollowerRequirement(
          p.id,
          effectiveFollowerCount,
          Boolean(isAdmin),
          handle,
        );
        const busy = claimingPlan === p.id;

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
                {active && <StatusBadge label="Active" tone="active" />}
                {trialing && !active && <StatusBadge label="Unlocked" tone="active" />}
                {expired && <StatusBadge label="Inactive" tone="expired" />}
                {coveredByLifetime && <StatusBadge label="Lifetime" tone="active" />}
              </div>
              <div className="text-right text-white">
                <div className="font-bold">Free</div>
                <div className="text-xs font-medium text-white/70">
                  {p.requiredFollowers.toLocaleString()} followers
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
            ) : !handle ? (
              <button
                type="button"
                onClick={() => onSignIn?.()}
                className="mt-3 h-10 w-full rounded-xl border border-white bg-black text-sm font-bold text-white"
              >
                Sign in to unlock {p.label} &middot; Free ({p.requiredFollowers} followers)
              </button>
            ) : eligible ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleClaimPlan(p)}
                className="mt-3 h-10 w-full rounded-xl border border-white bg-black text-sm font-bold text-white disabled:opacity-50"
              >
                {busy
                  ? "Activating…"
                  : sub?.status === "active" && !trialing
                    ? `Switch to ${p.label} — Free`
                    : `Unlock ${p.label} — Free`}
              </button>
            ) : (
              <button
                type="button"
                disabled
                className="mt-3 h-10 w-full rounded-xl border border-white/20 bg-black text-sm font-bold text-white/60 disabled:cursor-not-allowed"
              >
                {`Need ${p.requiredFollowers.toLocaleString()} followers (${effectiveFollowerCount.toLocaleString()}/${p.requiredFollowers.toLocaleString()})`}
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
                  onClick={() => setCheckoutPlan(p)}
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
        plan={checkoutPlan}
        billing="monthly"
        handle={handle}
        userId={userId}
        sub={qualitySub}
        onClose={() => setCheckoutPlan(null)}
        onSignIn={onSignIn}
      />
    </div>
  );
}

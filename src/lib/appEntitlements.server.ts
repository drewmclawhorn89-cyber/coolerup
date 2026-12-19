import { supabaseAdmin } from "@/integrations/supabase/client.server";

const PLAN_RANK: Record<string, number> = { plus: 1, pro: 2, vip: 3, all: 4 };

/**
 * The highest live plan on this account. Paid plans, account-backed free
 * trials, and lifetime grants all count; the browser never decides this.
 */
export async function callerPlanId(userId: string): Promise<string | null> {
  try {
    const nowIso = new Date().toISOString();
    const [paidResult, trialResult, lifetimeResult] = await Promise.all([
      supabaseAdmin
        .from("user_subscriptions")
        .select("plan_id")
        .eq("user_id", userId)
        .in("status", ["active", "trialing"])
        .or(`expires_at.is.null,expires_at.gt.${nowIso}`),
      supabaseAdmin
        .from("subscription_trials")
        .select("plan_id")
        .eq("user_id", userId)
        .gt("expires_at", nowIso),
      supabaseAdmin
        .from("subscriptions")
        .select("plan")
        .eq("user_id", userId)
        .eq("is_lifetime", true)
        .eq("status", "active"),
    ]);

    const candidates = [
      ...(paidResult.data ?? []).map((row) => row.plan_id),
      ...(trialResult.data ?? []).map((row) => row.plan_id),
      ...(lifetimeResult.data ?? []).map((row) => row.plan),
    ].filter((plan): plan is string => typeof plan === "string" && plan in PLAN_RANK);

    return candidates.sort((a, b) => (PLAN_RANK[b] ?? 0) - (PLAN_RANK[a] ?? 0))[0] ?? null;
  } catch {
    // A lookup failure must not hand out a paid perk.
    return null;
  }
}

export function planIncludesPlan(actual: string | null, required: string): boolean {
  if (!actual) return false;
  if (!(required in PLAN_RANK)) return actual === "all";
  return (PLAN_RANK[actual] ?? 0) >= (PLAN_RANK[required] ?? Number.MAX_SAFE_INTEGER);
}

/**
 * Highest video resolution tier unlocked on the account (`8k` includes `4k`;
 * `vip`/`pro`/`plus` do not unlock `4k`/`8k`, while lifetime `all` unlocks `8k`).
 */
export async function callerQualityTier(userId: string): Promise<"8k" | "4k" | "1080p"> {
  try {
    const nowIso = new Date().toISOString();
    const [paidResult, lifetimeResult] = await Promise.all([
      supabaseAdmin
        .from("user_subscriptions")
        .select("plan_id")
        .eq("user_id", userId)
        .in("status", ["active", "trialing"])
        .or(`expires_at.is.null,expires_at.gt.${nowIso}`),
      supabaseAdmin
        .from("subscriptions")
        .select("plan")
        .eq("user_id", userId)
        .eq("is_lifetime", true)
        .eq("status", "active"),
    ]);

    const hasLifetimeAll = (lifetimeResult.data ?? []).some((row) => row.plan === "all");
    if (hasLifetimeAll) return "8k";

    const qualityPlans = (paidResult.data ?? [])
      .map((row) => row.plan_id)
      .filter((id): id is string => id === "8k" || id === "4k");

    if (qualityPlans.includes("8k")) return "8k";
    if (qualityPlans.includes("4k")) return "4k";
    return "1080p";
  } catch {
    return "1080p";
  }
}

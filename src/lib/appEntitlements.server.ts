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
 * Highest video resolution tier unlocked on the account. Standalone 4K/8K
 * subscriptions, Pro/VIP bundles, and lifetime All Access all count.
 */
export async function callerQualityTier(userId: string): Promise<"8k" | "4k" | "1080p"> {
  const plan = await callerPlanId(userId);
  if (plan === "vip" || plan === "all") return "8k";
  if (plan === "pro") return "4k";

  try {
    const nowIso = new Date().toISOString();
    const qualityResult = await supabaseAdmin
      .from("user_subscriptions")
      .select("plan_id")
      .eq("user_id", userId)
      .in("status", ["active", "trialing"])
      .or(`expires_at.is.null,expires_at.gt.${nowIso}`);
    const rows = qualityResult.data ?? [];
    if (rows.some((row) => row.plan_id === "8k")) return "8k";
    if (rows.some((row) => row.plan_id === "4k")) return "4k";
  } catch {
    return "1080p";
  }
  return "1080p";
}

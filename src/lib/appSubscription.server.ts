import { isQualityPlanId, planById } from "@/lib/plans";

function isMissingColumnError(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  if (error.code === "42703" || error.code === "PGRST204") return true;
  const msg = (error.message ?? "").toLowerCase();
  return (
    msg.includes("does not exist") || msg.includes("schema cache") || msg.includes("could not find")
  );
}

const BASE_PLAN_IDS = ["plus", "pro", "vip"] as const;
const QUALITY_PLAN_IDS = ["4k", "8k"] as const;

export async function persistServerAppSubscription(opts: {
  userId: string;
  planId: string;
  planName?: string | null;
  status: "active" | "pending" | "cancelled" | "expired" | "trialing";
  startedAt?: string;
  expiresAt?: string | null;
  autoRenew?: boolean;
  source?: string | null;
  billing?: "monthly" | "yearly";
  client?: unknown;
}): Promise<void> {
  const hasServerSupabase = Boolean(
    process.env["SUPABASE_SERVICE_ROLE_KEY"] && process.env["SUPABASE_URL"],
  );
  const resolvedClient = hasServerSupabase
    ? (await import("@/integrations/supabase/client.server")).supabaseAdmin
    : (opts.client ?? (await import("@/integrations/supabase/client.server")).supabaseAdmin);
  const now = new Date().toISOString();
  const baseRow = {
    user_id: opts.userId,
    plan_id: opts.planId,
    plan_name: opts.planName ?? planById(opts.planId)?.label ?? opts.planId,
    status: opts.status,
    started_at: opts.startedAt ?? now,
    expires_at: opts.expiresAt ?? null,
    auto_renew: opts.autoRenew ?? opts.status === "active",
    updated_at: now,
  };

  const extendedRow = {
    ...baseRow,
    billing_interval: opts.billing ?? "monthly",
    ...(opts.source !== undefined ? { source: opts.source } : {}),
  };

  type UpdateChain = {
    eq: (
      col: string,
      val: unknown,
    ) => Promise<{ error: { message?: string } | null }> & UpdateChain;
    neq: (col: string, val: unknown) => Promise<{ error: { message?: string } | null }>;
    in?: (col: string, vals: string[]) => Promise<{ error: { message?: string } | null }>;
  };

  const admin = resolvedClient as unknown as {
    from: (table: string) => {
      upsert: (
        values: Record<string, unknown>,
        options?: { onConflict?: string },
      ) => Promise<{ error: { code?: string; message?: string } | null }>;
      update: (values: Record<string, unknown>) => UpdateChain;
    };
  };

  let { error } = await admin
    .from("user_subscriptions")
    .upsert(extendedRow, { onConflict: "user_id,plan_id" });

  if (isMissingColumnError(error)) {
    ({ error } = await admin
      .from("user_subscriptions")
      .upsert(baseRow, { onConflict: "user_id,plan_id" }));
  }
  if (error) {
    throw new Error(error.message ?? "Failed to save subscription");
  }

  if (opts.status === "active" || opts.status === "trialing") {
    const cancelChain = admin
      .from("user_subscriptions")
      .update({ status: "cancelled", auto_renew: false, updated_at: now })
      .eq("user_id", opts.userId);

    if (isQualityPlanId(opts.planId)) {
      const sibling = opts.planId === "4k" ? "8k" : "4k";
      if (typeof cancelChain.in === "function") {
        await cancelChain.in(
          "plan_id",
          QUALITY_PLAN_IDS.filter((id) => id !== opts.planId),
        );
      } else {
        await cancelChain.eq("plan_id", sibling);
      }
    } else if (typeof cancelChain.in === "function") {
      await cancelChain.in(
        "plan_id",
        BASE_PLAN_IDS.filter((id) => id !== opts.planId),
      );
    } else {
      await cancelChain.neq("plan_id", opts.planId);
    }
  }
}

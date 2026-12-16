import { planById } from "@/lib/plans";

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

  const admin = resolvedClient as unknown as {
    from: (table: string) => {
      upsert: (
        values: Record<string, unknown>,
        options?: { onConflict?: string },
      ) => Promise<{ error: { code?: string; message?: string } | null }>;
      update: (values: Record<string, unknown>) => {
        eq: (
          col: string,
          val: unknown,
        ) => {
          neq: (col: string, val: unknown) => Promise<{ error: { message?: string } | null }>;
        };
      };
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
    await admin
      .from("user_subscriptions")
      .update({ status: "cancelled", auto_renew: false, updated_at: now })
      .eq("user_id", opts.userId)
      .neq("plan_id", opts.planId);
  }
}

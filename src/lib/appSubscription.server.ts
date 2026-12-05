import type Stripe from "stripe";
import { createStripeClient, type StripeEnv } from "@/lib/stripe.server";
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
  stripeSubscriptionId?: string | null;
  stripeCustomerId?: string | null;
}): Promise<void> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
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
    ...(opts.source !== undefined ? { source: opts.source } : {}),
    ...(opts.stripeSubscriptionId !== undefined
      ? { stripe_subscription_id: opts.stripeSubscriptionId }
      : {}),
    ...(opts.stripeCustomerId !== undefined ? { stripe_customer_id: opts.stripeCustomerId } : {}),
  };

  const admin = supabaseAdmin as unknown as {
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

  // Graceful fallback if optional tracking columns haven't been migrated yet or
  // PostgREST hasn't picked them up in its schema cache (PGRST204 / 42703).
  if (isMissingColumnError(error)) {
    const hasStripeFields =
      opts.stripeSubscriptionId !== undefined || opts.stripeCustomerId !== undefined;
    if (hasStripeFields && opts.source !== undefined) {
      const stripeOnlyRow = {
        ...baseRow,
        ...(opts.stripeSubscriptionId !== undefined
          ? { stripe_subscription_id: opts.stripeSubscriptionId }
          : {}),
        ...(opts.stripeCustomerId !== undefined
          ? { stripe_customer_id: opts.stripeCustomerId }
          : {}),
      };
      ({ error } = await admin
        .from("user_subscriptions")
        .upsert(stripeOnlyRow, { onConflict: "user_id,plan_id" }));
    }
    if (isMissingColumnError(error)) {
      ({ error } = await admin
        .from("user_subscriptions")
        .upsert(baseRow, { onConflict: "user_id,plan_id" }));
    }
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

export async function syncAppSubscriptionFromStripe(
  subscriptionId: string,
  env: StripeEnv,
): Promise<void> {
  const stripe = createStripeClient(env);
  const subscription = await stripe.subscriptions.retrieve(subscriptionId, {
    expand: ["latest_invoice"],
  });
  if (subscription.metadata["kind"] !== "app_subscription") return;

  const userId = subscription.metadata["userId"];
  const planId = subscription.metadata["planId"];
  if (!userId || !planId || !planById(planId)) return;

  const item = subscription.items.data[0] as
    (Stripe.SubscriptionItem & { current_period_end?: number }) | undefined;
  const periodEndSec =
    item?.current_period_end ??
    (subscription as unknown as { current_period_end?: number }).current_period_end ??
    null;

  let invoice =
    typeof subscription.latest_invoice === "object" ? subscription.latest_invoice : null;
  if (!invoice && typeof subscription.latest_invoice === "string") {
    invoice = await stripe.invoices.retrieve(subscription.latest_invoice).catch(() => null);
  }

  const paid = invoice?.status === "paid";
  const expiresAt =
    paid && typeof periodEndSec === "number" ? new Date(periodEndSec * 1000).toISOString() : null;

  let mappedStatus: "active" | "pending" | "cancelled" | "expired" | "trialing" = "pending";
  if (subscription.status === "active") {
    // A later webhook must not restore a plan the user already canceled.
    mappedStatus = subscription.cancel_at_period_end ? "cancelled" : paid ? "active" : "pending";
  } else if (subscription.status === "trialing") mappedStatus = "trialing";
  else if (subscription.status === "canceled") mappedStatus = "cancelled";
  else if (subscription.status === "incomplete_expired" || subscription.status === "unpaid") {
    mappedStatus = "expired";
  }

  const customerId =
    typeof subscription.customer === "string" ? subscription.customer : subscription.customer.id;

  await persistServerAppSubscription({
    userId,
    planId,
    planName: planById(planId)?.label ?? planId,
    status: mappedStatus,
    expiresAt,
    autoRenew: !subscription.cancel_at_period_end && mappedStatus === "active",
    source: "payment",
    stripeSubscriptionId: subscription.id,
    stripeCustomerId: customerId,
  });
}

import type Stripe from "stripe";
import { createStripeClient, type StripeEnv } from "@/lib/stripe.server";

export async function resolveOrCreateCustomer(
  stripe: ReturnType<typeof createStripeClient>,
  options: { email?: string; userId?: string },
): Promise<string> {
  if (options.userId && !/^[a-zA-Z0-9_-]+$/.test(options.userId)) throw new Error("Invalid userId");
  if (options.userId) {
    const found = await stripe.customers.search({
      query: `metadata['userId']:'${options.userId}'`,
      limit: 1,
    });
    const customer = found.data[0];
    if (customer) return customer.id;
  }
  if (options.email) {
    const existing = await stripe.customers.list({ email: options.email, limit: 1 });
    const customer = existing.data[0];
    if (customer) {
      if (options.userId && customer.metadata["userId"] !== options.userId)
        await stripe.customers.update(customer.id, {
          metadata: { ...customer.metadata, userId: options.userId },
        });
      return customer.id;
    }
  }
  const created = await stripe.customers.create({
    ...(options.email && { email: options.email }),
    ...(options.userId && { metadata: { userId: options.userId } }),
  });
  return created.id;
}

function resolveSubscriptionPeriodEnd(subscription: Stripe.Subscription): number | null {
  const item = subscription.items.data[0] as
    (Stripe.SubscriptionItem & { current_period_end?: number }) | undefined;
  const raw =
    item?.current_period_end ??
    (subscription as unknown as { current_period_end?: number }).current_period_end;
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

export async function syncCreatorMembership(subscriptionId: string, env: StripeEnv) {
  const stripe = createStripeClient(env);
  const subscription = await stripe.subscriptions.retrieve(subscriptionId, {
    expand: ["latest_invoice"],
  });
  const creatorId = subscription.metadata["creatorId"];
  const userId = subscription.metadata["userId"];
  if (subscription.metadata["kind"] !== "creator_membership" || !creatorId || !userId) return;
  const item = subscription.items.data[0];
  if (!item) throw new Error("Missing subscription item");
  const periodEnd = resolveSubscriptionPeriodEnd(subscription);
  let invoice =
    typeof subscription.latest_invoice === "object" ? subscription.latest_invoice : null;
  if (!invoice && typeof subscription.latest_invoice === "string") {
    invoice = await stripe.invoices.retrieve(subscription.latest_invoice).catch(() => null);
  }
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: old, error: readError } = await supabaseAdmin
    .from("creator_memberships")
    .select("paid_until")
    .eq("stripe_subscription_id", subscription.id)
    .maybeSingle();
  if (readError) throw readError;
  const confirmedUntil =
    invoice?.status === "paid" && periodEnd ? new Date(periodEnd * 1000).toISOString() : null;
  const paidUntil =
    confirmedUntil && (!old?.paid_until || confirmedUntil > old.paid_until)
      ? confirmedUntil
      : (old?.paid_until ?? null);
  const customerId =
    typeof subscription.customer === "string" ? subscription.customer : subscription.customer.id;
  const { error } = await supabaseAdmin.from("creator_memberships").upsert(
    {
      creator_id: creatorId,
      subscriber_id: userId,
      environment: env,
      stripe_subscription_id: subscription.id,
      stripe_customer_id: customerId,
      status: subscription.status,
      paid_until: paidUntil,
      cancel_at_period_end: subscription.cancel_at_period_end,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "stripe_subscription_id" },
  );
  if (error) throw error;
}

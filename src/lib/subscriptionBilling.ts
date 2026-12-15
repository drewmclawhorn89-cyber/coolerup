import { planPriceCents } from "@/lib/plans";

export type SubscriptionBilling = "monthly" | "yearly";

/** Missing billing on historical purchases always means the existing monthly option. */
export function subscriptionBilling(value: unknown): SubscriptionBilling {
  if (value === undefined || value === null || value === "monthly") return "monthly";
  if (value === "yearly") return "yearly";
  throw new Error("Choose monthly or yearly billing.");
}

/**
 * Yearly prices in cents.
 *
 * Every Coolerup plan — monthly or yearly, Plus, Pro or VIP — costs 99 cents,
 * so the yearly option is the same 99 cents for a full year instead of twelve
 * monthly charges. Keep this in step with `PLANS[].price` in `@/lib/plans`.
 */
const YEARLY_PRICES_CENTS: Record<string, number> = { plus: 99, pro: 99, vip: 99 };

export function subscriptionPriceCents(
  planId: string,
  billing: SubscriptionBilling,
): number | null {
  if (billing === "monthly") return planPriceCents(planId);
  return YEARLY_PRICES_CENTS[planId] ?? null;
}

export function subscriptionExpiresAt(billing: SubscriptionBilling, now = new Date()): string {
  const days = billing === "yearly" ? 365 : 30;
  return new Date(now.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
}

import { PLANS, planPriceCents } from "@/lib/plans";

export type SubscriptionBilling = "monthly" | "yearly";

/** Missing billing on historical purchases always means the existing monthly option. */
export function subscriptionBilling(value: unknown): SubscriptionBilling {
  if (value === undefined || value === null || value === "monthly") return "monthly";
  if (value === "yearly") return "yearly";
  throw new Error("Choose monthly or yearly billing.");
}

// Only base plans have yearly billing, at twelve times the monthly rate.
const YEARLY_PLAN_IDS = new Set(
  PLANS.filter((plan) => plan.id === "plus" || plan.id === "pro" || plan.id === "vip").map(
    (plan) => plan.id,
  ),
);

export const WEEKEND_DISCOUNT_PERCENT = 70;

/** True on Saturday and Sunday (UTC) when all subscriptions are 70% off. */
export function isWeekendSubscriptionSale(now: Date = new Date()): boolean {
  const day = now.getUTCDay();
  return day === 0 || day === 6;
}

export function regularSubscriptionPriceCents(
  planId: string,
  billing: SubscriptionBilling,
): number | null {
  const monthly = planPriceCents(planId);
  if (billing === "monthly") return monthly;
  return monthly !== null && YEARLY_PLAN_IDS.has(planId) ? monthly * 12 : null;
}

export function applyWeekendSubscriptionDiscount(cents: number): number {
  return Math.round((cents * (100 - WEEKEND_DISCOUNT_PERCENT)) / 100);
}

export function subscriptionPriceCents(
  planId: string,
  billing: SubscriptionBilling,
  now: Date = new Date(),
): number | null {
  const regular = regularSubscriptionPriceCents(planId, billing);
  if (regular === null) return null;
  return isWeekendSubscriptionSale(now) ? applyWeekendSubscriptionDiscount(regular) : regular;
}

export function subscriptionExpiresAt(billing: SubscriptionBilling, now = new Date()): string {
  const days = billing === "yearly" ? 365 : 30;
  return new Date(now.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
}

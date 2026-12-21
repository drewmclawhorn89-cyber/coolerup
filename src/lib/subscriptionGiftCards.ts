import { PLANS, type Plan } from "@/lib/plans";
import type { CodePlan } from "@/lib/codes";

/**
 * Purchasable Coolerup Subscription Gift Cards.
 *
 * Each gift card mints a single-use, server-generated code in
 * `public.subscription_codes` (only after verified payment) that anyone
 * can redeem at `/redeem`, `/paywall`, or Settings → Subscriptions.
 *
 * Allowed durations match the `subscription_codes.months` CHECK constraint
 * (`months in (1, 3, 12)`).
 */

export const SUBSCRIPTION_GIFT_MONTHS = [1, 3, 12] as const;
export type SubscriptionGiftMonths = (typeof SUBSCRIPTION_GIFT_MONTHS)[number];

export type SubscriptionGiftPlanId = "plus" | "pro" | "vip";

export type SubscriptionGiftCard = {
  /** Stored as `gift_card_orders.card_id`. */
  id: `coolerup-sub-${SubscriptionGiftPlanId}`;
  planId: SubscriptionGiftPlanId;
  /** Database plan name in `public.subscription_codes.plan`. */
  codePlan: CodePlan;
  name: string;
  shortLabel: string;
  monthlyPriceUsd: number;
  emoji: string;
  tagline: string;
  perks: readonly string[];
  /** Tailwind gradient for the card face. */
  face: string;
  /** Highlight border class for the card tile. */
  borderClass: string;
  featured?: boolean;
};

function requirePlan(id: SubscriptionGiftPlanId): Plan {
  const plan = PLANS.find((p) => p.id === id);
  if (!plan) throw new Error(`Missing Coolerup plan definition: ${id}`);
  return plan;
}

const PLUS = requirePlan("plus");
const PRO = requirePlan("pro");
const VIP = requirePlan("vip");

export const SUBSCRIPTION_GIFT_CARDS: readonly SubscriptionGiftCard[] = [
  {
    id: "coolerup-sub-plus",
    planId: "plus",
    codePlan: "basic",
    name: `Coolerup ${PLUS.label}`,
    shortLabel: PLUS.label,
    monthlyPriceUsd: PLUS.price,
    emoji: PLUS.emoji,
    tagline: "Plus badge and 100 AI text messages/month.",
    perks: [
      "Plus badge & offline video and music downloads",
      "100 AI text messages/month",
      "Stream your game live",
      "Works on any account — no auto-renew",
    ],
    face: "from-sky-500 via-blue-600 to-indigo-800",
    borderClass: "border-sky-400/35",
  },
  {
    id: "coolerup-sub-pro",
    planId: "pro",
    codePlan: "pro",
    name: `Coolerup ${PRO.label}`,
    shortLabel: PRO.label,
    monthlyPriceUsd: PRO.price,
    emoji: PRO.emoji,
    tagline: "HD uploads, offline downloads, Shop unlocks, and 200 AI/month.",
    perks: [
      "Everything in Plus + all Shop tops & names",
      "HD uploads, offline downloads & 200 AI/month",
      "Stream your game live",
      "Works on any account — no auto-renew",
    ],
    face: "from-fuchsia-500 via-purple-600 to-indigo-900",
    borderClass: "border-fuchsia-400/40",
    featured: true,
  },
  {
    id: "coolerup-sub-vip",
    planId: "vip",
    codePlan: "premium",
    name: `Coolerup ${VIP.label}`,
    shortLabel: VIP.label,
    monthlyPriceUsd: VIP.price,
    emoji: VIP.emoji,
    tagline: "VIP crown, AI voice & video calls, early features, and 300 AI/month.",
    perks: [
      "Everything in Pro + AI voice & video calls",
      "VIP crown, early features & 300 AI/month",
      "Stream your game live",
      "Works on any account — no auto-renew",
    ],
    face: "from-amber-400 via-orange-500 to-rose-700",
    borderClass: "border-amber-400/45",
  },
];

export function subscriptionGiftCardById(id: string): SubscriptionGiftCard | undefined {
  return SUBSCRIPTION_GIFT_CARDS.find((c) => c.id === id);
}

export function subscriptionGiftCardByPlanId(planId: string): SubscriptionGiftCard | undefined {
  return SUBSCRIPTION_GIFT_CARDS.find((c) => c.planId === planId);
}

export function isSubscriptionGiftMonths(value: unknown): value is SubscriptionGiftMonths {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    (SUBSCRIPTION_GIFT_MONTHS as readonly number[]).includes(value)
  );
}

/**
 * Authoritative price in USD cents for a Coolerup subscription gift card.
 * Always computed from `SUBSCRIPTION_GIFT_CARDS` — never from client input.
 */
export function subscriptionGiftPriceCents(planId: string, months: number): number | null {
  const card = subscriptionGiftCardByPlanId(planId);
  if (!card || !isSubscriptionGiftMonths(months)) return null;
  return Math.round(card.monthlyPriceUsd * 100) * months;
}

export function subscriptionGiftDurationLabel(months: SubscriptionGiftMonths): string {
  return months === 1 ? "1 Month" : `${months} Months`;
}

export function isCoolerupSubGiftOrder(cardId: string): boolean {
  return cardId.startsWith("coolerup-sub-");
}

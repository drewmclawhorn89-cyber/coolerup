import { planById } from "@/lib/plans";
import { packById } from "@/lib/coins";
import type { StripeIntentRequest } from "@/lib/stripe.functions";
import { giftCardById, giftCardPriceCents, isEmail } from "@/lib/giftcards";
import {
  subscriptionGiftCardByPlanId,
  subscriptionGiftPriceCents,
  isSubscriptionGiftMonths,
} from "@/lib/subscriptionGiftCards";
import {
  isWeekendSubscriptionSale,
  subscriptionBilling,
  subscriptionPriceCents,
} from "@/lib/subscriptionBilling";

export function venmoPurchaseDetails(request: StripeIntentRequest, now: Date = new Date()) {
  if (request.purpose === "plan") {
    const plan = planById(request.planId);
    const billing = subscriptionBilling(request.billing);
    const weekendSale = isWeekendSubscriptionSale(now);
    const cents = subscriptionPriceCents(request.planId, billing, now);
    if (!plan || cents == null || cents <= 0) return null;
    return {
      itemType: plan.id,
      itemId: billing === "yearly" ? `${plan.id}:yearly` : plan.id,
      label: `Coolerup ${plan.label} · ${billing === "yearly" ? "1 year" : "30 days"}`,
      cents,
      coins: 0,
      billing,
      ...(weekendSale ? { metadata: { weekendSale: true } } : {}),
    };
  }
  if (request.purpose === "coins") {
    const pack = packById(request.packId);
    if (!pack) return null;
    return {
      itemType: "coins",
      itemId: pack.id,
      label: `${pack.coins.toLocaleString()} Coolerup coins`,
      cents: pack.cents,
      coins: pack.coins,
    };
  }

  if (request.purpose === "giftcard") {
    const card = giftCardById(request.cardId);
    const cents = giftCardPriceCents(request.cardId, request.amount);
    if (!card || cents == null || !isEmail(request.recipientEmail ?? "")) return null;
    const recipientEmail = request.recipientEmail!.trim().toLowerCase();
    return {
      itemType: "giftcard",
      itemId: `${card.id}:${request.amount}:${recipientEmail}`,
      label: `${card.name} $${request.amount} gift card`,
      cents,
      coins: 0,
      metadata: { cardId: card.id, cardName: card.name, recipientEmail },
    };
  }
  if (request.purpose === "subscription_gift") {
    const card = subscriptionGiftCardByPlanId(request.planId);
    const cents = subscriptionGiftPriceCents(request.planId, request.months);
    if (
      !card ||
      cents == null ||
      !isSubscriptionGiftMonths(request.months) ||
      !isEmail(request.recipientEmail)
    )
      return null;
    const recipientEmail = request.recipientEmail.trim().toLowerCase();
    return {
      itemType: "subscription_gift",
      itemId: `${card.id}:${request.months}:${recipientEmail}`,
      label: `${card.name} Code (${request.months} ${request.months === 1 ? "Month" : "Months"})`,
      cents,
      coins: 0,
      metadata: {
        cardId: card.id,
        cardName: `${card.name} Code (${request.months} ${request.months === 1 ? "Month" : "Months"})`,
        planId: card.planId,
        months: request.months,
        recipientEmail,
      },
    };
  }
  return null;
}

/** Server-resolved order totals only; the UUID links payment to its account. */
export function manualVenmoPayUrl(order: ManualVenmoOrder): string {
  const params = new URLSearchParams({
    txn: "pay",
    amount: (order.amount_cents / 100).toFixed(2),
    note: `Coolerup order ${order.id}`,
  });
  return `https://venmo.com/${encodeURIComponent(order.metadata.recipient ?? "")}?${params}`;
}

export type ManualVenmoOrder = {
  id: string;
  item_label: string;
  amount_cents: number;
  status: string;
  metadata: { method?: string; payerHandle?: string; submitted?: boolean; recipient?: string };
  user_id: string;
};

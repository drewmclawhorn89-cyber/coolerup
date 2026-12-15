import { planById } from "@/lib/plans";
import { packById } from "@/lib/coins";
import type { StripeIntentRequest } from "@/lib/stripe.functions";
import { subscriptionBilling, subscriptionPriceCents } from "@/lib/subscriptionBilling";

export function venmoPurchaseDetails(request: StripeIntentRequest) {
  if (request.purpose === "plan") {
    const plan = planById(request.planId);
    const billing = subscriptionBilling(request.billing);
    const cents = subscriptionPriceCents(request.planId, billing);
    if (!plan || cents == null || cents <= 0) return null;
    return {
      itemType: plan.id,
      itemId: billing === "yearly" ? `${plan.id}:yearly` : plan.id,
      label: `Coolerup ${plan.label} · ${billing === "yearly" ? "1 year" : "30 days"}`,
      cents,
      coins: 0,
      billing,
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
  return null;
}

export type ManualVenmoOrder = {
  id: string;
  item_label: string;
  amount_cents: number;
  status: string;
  metadata: { method?: string; payerHandle?: string; submitted?: boolean; recipient?: string };
  user_id: string;
};

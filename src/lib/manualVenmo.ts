import { planById, planPriceCents } from "@/lib/plans";
import { packById } from "@/lib/coins";
import type { StripeIntentRequest } from "@/lib/stripe.functions";

export function venmoPurchaseDetails(request: StripeIntentRequest) {
  if (request.purpose === "plan") {
    const plan = planById(request.planId);
    const cents = planPriceCents(request.planId);
    if (!plan || cents == null) return null;
    return { itemType: plan.id, itemId: plan.id, label: `Coolerup ${plan.label} · 30 days`, cents, coins: 0 };
  }
  if (request.purpose === "coins") {
    const pack = packById(request.packId);
    if (!pack) return null;
    return { itemType: "coins", itemId: pack.id, label: `${pack.coins.toLocaleString()} Coolerup coins`, cents: pack.cents, coins: pack.coins };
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
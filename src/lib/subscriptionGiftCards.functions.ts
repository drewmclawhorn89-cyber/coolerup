import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isEmail, type GiftCardOrder, type GiftCardOrderStatus } from "@/lib/giftcards";
import {
  isSubscriptionGiftMonths,
  subscriptionGiftCardByPlanId,
  subscriptionGiftDurationLabel,
  subscriptionGiftPriceCents,
  type SubscriptionGiftPlanId,
} from "@/lib/subscriptionGiftCards";
import { chargeGooglePayToken } from "@/lib/googlepay.server";
import { stripeServerConfigured } from "@/lib/stripe.server";

/**
 * Server-side purchase handling for Coolerup Subscription Gift Cards
 * (Stripe card + Google Pay).
 */

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32 chars -> zero modulo bias with byte & 31

/** Generates a cryptographically random, human-friendly single-use code. */
export function generateCoolerupGiftCode(planId: SubscriptionGiftPlanId): string {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  let partA = "";
  let partB = "";
  for (let i = 0; i < 4; i++) {
    partA += CODE_ALPHABET[(bytes[i] ?? 0) & 31];
    partB += CODE_ALPHABET[(bytes[i + 4] ?? 0) & 31];
  }
  return `COOL-${planId.toUpperCase()}-${partA}-${partB}`;
}

function toOrder(row: Record<string, unknown>): GiftCardOrder {
  return {
    id: String(row["id"]),
    card_id: String(row["card_id"]),
    card_name: String(row["card_name"]),
    amount_cents: Number(row["amount_cents"]),
    recipient_email: String(row["recipient_email"]),
    status: String(row["status"]) as GiftCardOrderStatus,
    code: (row["code"] as string | null) ?? null,
    redemption_url: (row["redemption_url"] as string | null) ?? null,
    created_at: String(row["created_at"]),
  };
}

export const subscriptionGiftCheckoutStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async () => ({
    stripeConfigured: stripeServerConfigured(),
  }));

type CardSummary = { last4: string; brand: string; expMonth: number; expYear: number };

export type GooglePaySubGiftResult =
  | { ok: true; order: GiftCardOrder; card: CardSummary }
  | {
      ok: false;
      configured: boolean;
      message: string;
    };

/**
 * Direct Google Pay subscription gift card purchase. The wallet card is
 * charged first, then a single-use code is minted and stored as delivered.
 */
export const purchaseSubscriptionGiftWithGooglePay = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (d: { planId: string; months: number; recipientEmail: string; paymentToken: string }) => {
      if (!d?.planId || typeof d.planId !== "string") throw new Error("Choose a Coolerup plan");
      if (!isSubscriptionGiftMonths(d?.months)) throw new Error("Choose 1, 3, or 12 months");
      if (!d?.recipientEmail || !isEmail(d.recipientEmail)) {
        throw new Error("Enter a valid email address");
      }
      if (!d?.paymentToken || typeof d.paymentToken !== "string") {
        throw new Error("Missing payment token");
      }
      return d;
    },
  )
  .handler(async ({ data, context }): Promise<GooglePaySubGiftResult> => {
    const card = subscriptionGiftCardByPlanId(data.planId);
    const amountCents = subscriptionGiftPriceCents(data.planId, data.months);
    if (!card || !isSubscriptionGiftMonths(data.months) || amountCents == null) {
      return {
        ok: false,
        configured: false,
        message: "That Coolerup gift card option isn't available.",
      };
    }

    const durationLabel = subscriptionGiftDurationLabel(data.months);
    const cardLabel = `${card.name} Code (${durationLabel})`;
    const charge = await chargeGooglePayToken({
      token: data.paymentToken,
      amountCents,
      description: cardLabel,
      reference: `subgift:${data.planId}:${data.months}:${context.userId}`,
      idempotencySeed: `${context.userId}:${data.planId}:${data.months}:${data.paymentToken}`,
    });
    if (!charge.ok) {
      return { ok: false, configured: charge.configured, message: charge.message };
    }

    const email = data.recipientEmail.trim().toLowerCase();
    const code = generateCoolerupGiftCode(data.planId as SubscriptionGiftPlanId);
    const { hasServerSupabase, supabaseAdmin } =
      await import("@/integrations/supabase/client.server");
    const dbClient = (hasServerSupabase()
      ? supabaseAdmin
      : context.supabase) as unknown as typeof supabaseAdmin;
    const { data: inserted, error } = await dbClient
      .from("gift_card_orders")
      .insert({
        user_id: context.userId,
        card_id: card.id,
        card_name: cardLabel,
        amount_cents: amountCents,
        recipient_email: email,
        status: "delivered",
        code,
        payment_intent_id: charge.processorId,
      })
      .select("*")
      .single();

    if (error || !inserted) {
      return { ok: false, configured: true, message: "Payment did not go through" };
    }

    return {
      ok: true,
      order: toOrder(inserted as unknown as Record<string, unknown>),
      card: charge.card,
    };
  });

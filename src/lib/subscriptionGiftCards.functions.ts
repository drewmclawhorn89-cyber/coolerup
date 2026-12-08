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
import { DEFAULT_VENMO_RECIPIENT, amountString, normalizeVenmoHandle } from "@/lib/venmo";
import { chargeGooglePayToken } from "@/lib/googlepay.server";

/**
 * Server-side purchase handling for Coolerup Subscription Gift Cards
 * (Venmo + Google Pay only, no Stripe).
 */

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32 chars -> zero modulo bias with byte & 31

function resolveVenmoRecipient(): string | null {
  return (
    normalizeVenmoHandle(process.env["VENMO_RECIPIENT"]) ??
    normalizeVenmoHandle(DEFAULT_VENMO_RECIPIENT)
  );
}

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
  .handler(async () => {
    const venmoRecipient = resolveVenmoRecipient();
    return {
      venmoConfigured: Boolean(venmoRecipient),
      venmoRecipient,
    };
  });

export type ReserveSubGiftOrderResult =
  | { ok: true; order: GiftCardOrder; venmoUrl: string; recipient: string }
  | { ok: false; message: string };

/**
 * Reserves a Coolerup subscription gift card order (paid via Venmo).
 * Price is always computed server-side from the catalogue and stored as `pending`.
 */
export const reserveSubscriptionGiftOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { planId: string; months: number; recipientEmail: string }) => {
    if (!d?.planId || typeof d.planId !== "string") throw new Error("Choose a Coolerup plan");
    if (!isSubscriptionGiftMonths(d?.months)) throw new Error("Choose 1, 3, or 12 months");
    if (!d?.recipientEmail || !isEmail(d.recipientEmail)) {
      throw new Error("Enter a valid email address");
    }
    return d;
  })
  .handler(async ({ data, context }): Promise<ReserveSubGiftOrderResult> => {
    const card = subscriptionGiftCardByPlanId(data.planId);
    const amountCents = subscriptionGiftPriceCents(data.planId, data.months);
    if (!card || !isSubscriptionGiftMonths(data.months) || amountCents == null) {
      return { ok: false, message: "That Coolerup gift card option isn't available." };
    }

    const recipient = resolveVenmoRecipient();
    if (!recipient) {
      return { ok: false, message: "Payments are unavailable right now" };
    }

    const email = data.recipientEmail.trim().toLowerCase();
    const durationLabel = subscriptionGiftDurationLabel(data.months);
    const cardLabel = `${card.name} Code (${durationLabel})`;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: inserted, error } = await supabaseAdmin
      .from("gift_card_orders")
      .insert({
        user_id: context.userId,
        card_id: card.id,
        card_name: cardLabel,
        amount_cents: amountCents,
        recipient_email: email,
        status: "pending",
      })
      .select("*")
      .single();

    if (error || !inserted) {
      return { ok: false, message: "Couldn't place that gift card order. Try again." };
    }

    const venmoParams = new URLSearchParams({
      txn: "pay",
      recipients: recipient,
      amount: amountString(amountCents),
      note: `${cardLabel} for ${email}`,
    });

    return {
      ok: true,
      order: toOrder(inserted as unknown as Record<string, unknown>),
      venmoUrl: `https://venmo.com/?${venmoParams.toString()}`,
      recipient,
    };
  });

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
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: inserted, error } = await supabaseAdmin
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

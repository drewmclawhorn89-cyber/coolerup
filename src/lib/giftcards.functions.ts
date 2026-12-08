import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { giftCardById, giftCardPriceCents, isEmail, type GiftCardOrder } from "@/lib/giftcards";
import { DEFAULT_VENMO_RECIPIENT, amountString, normalizeVenmoHandle } from "@/lib/venmo";
import { chargeGooglePayToken } from "@/lib/googlepay.server";

/**
 * Gift card purchasing (Venmo + Google Pay only, no Stripe).
 *
 * Price is always resolved server-side from the catalogue — never from the
 * client. Nothing here fabricates a gift card code.
 */

function resolveVenmoRecipient(): string | null {
  return (
    normalizeVenmoHandle(process.env["VENMO_RECIPIENT"]) ??
    normalizeVenmoHandle(DEFAULT_VENMO_RECIPIENT)
  );
}

function tremendousKey(): string | null {
  const key = process.env["TREMENDOUS_API_KEY"];
  return key && key.trim().length > 0 ? key.trim() : null;
}

function tremendousFundingSource(): string | null {
  const id = process.env["TREMENDOUS_FUNDING_SOURCE_ID"];
  return id && id.trim().length > 0 ? id.trim() : null;
}

/** True when gift cards can be delivered via Tremendous. */
export function giftCardProviderConfigured(): boolean {
  return Boolean(tremendousKey() && tremendousFundingSource());
}

type CardSummary = { last4: string; brand: string; expMonth: number; expYear: number };

export type GiftCardPurchaseResult =
  | {
      ok: true;
      order: GiftCardOrder;
      delivered: boolean;
      charged: boolean;
      card: CardSummary;
    }
  | {
      ok: false;
      message: string;
    };

/**
 * Direct Google Pay gift card purchase. The wallet card is charged first; the
 * order row is only written once the processor confirms the capture.
 */
export const purchaseGiftCard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (d: { cardId: string; amount: number; recipientEmail: string; paymentToken: string }) => {
      if (!d?.cardId || typeof d.cardId !== "string") throw new Error("Choose a gift card");
      if (typeof d?.amount !== "number") throw new Error("Choose an amount");
      if (!d?.recipientEmail || !isEmail(d.recipientEmail)) {
        throw new Error("Enter a valid delivery email");
      }
      if (!d?.paymentToken || typeof d.paymentToken !== "string") {
        throw new Error("Missing payment token");
      }
      return d;
    },
  )
  .handler(async ({ data, context }): Promise<GiftCardPurchaseResult> => {
    const card = giftCardById(data.cardId);
    const priceCents = giftCardPriceCents(data.cardId, data.amount);
    if (!card || priceCents == null) {
      return { ok: false, message: "That gift card or amount isn't available" };
    }

    const charge = await chargeGooglePayToken({
      token: data.paymentToken,
      amountCents: priceCents,
      description: `${card.name} $${data.amount} gift card`,
      reference: `giftcard:${card.id}:${context.userId}`,
      idempotencySeed: `${context.userId}:${card.id}:${data.amount}:${data.paymentToken}`,
    });
    if (!charge.ok) {
      return { ok: false, message: charge.message };
    }

    const email = data.recipientEmail.trim().toLowerCase();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: inserted, error } = await supabaseAdmin
      .from("gift_card_orders")
      .insert({
        user_id: context.userId,
        card_id: card.id,
        card_name: card.name,
        amount_cents: priceCents,
        recipient_email: email,
        status: "pending",
        payment_intent_id: charge.processorId,
      })
      .select("*")
      .single();

    if (error || !inserted) {
      return { ok: false, message: "Payment did not go through" };
    }

    const row = inserted as unknown as Record<string, unknown>;
    return {
      ok: true,
      order: {
        id: String(row["id"]),
        card_id: String(row["card_id"]),
        card_name: String(row["card_name"]),
        amount_cents: Number(row["amount_cents"]),
        recipient_email: String(row["recipient_email"]),
        status: String(row["status"]) as GiftCardOrder["status"],
        code: (row["code"] as string | null) ?? null,
        redemption_url: (row["redemption_url"] as string | null) ?? null,
        created_at: String(row["created_at"]),
      },
      delivered: false,
      charged: true,
      card: charge.card,
    };
  });

/** Reports gift card delivery and Venmo availability. */
export const giftCardStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    const venmoRecipient = resolveVenmoRecipient();
    return {
      providerConfigured: giftCardProviderConfigured(),
      venmoConfigured: Boolean(venmoRecipient),
      venmoRecipient,
    };
  });

/**
 * Reserves a gift card order paid via Venmo. Price is always resolved from the
 * server catalogue, never from the client.
 */
export const reserveGiftCardOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { cardId: string; amount: number; recipientEmail: string }) => {
    if (!d?.cardId || typeof d.cardId !== "string") throw new Error("Choose a gift card");
    if (typeof d?.amount !== "number") throw new Error("Choose an amount");
    if (!d?.recipientEmail || !isEmail(d.recipientEmail)) {
      throw new Error("Enter a valid delivery email");
    }
    return d;
  })
  .handler(
    async ({
      data,
      context,
    }): Promise<
      | { ok: true; order: GiftCardOrder; venmoUrl: string; recipient: string }
      | { ok: false; message: string }
    > => {
      const card = giftCardById(data.cardId);
      const priceCents = giftCardPriceCents(data.cardId, data.amount);
      if (!card || priceCents == null) {
        return { ok: false, message: "That gift card or amount isn't available" };
      }

      const recipient = resolveVenmoRecipient();
      if (!recipient) {
        return { ok: false, message: "Payments are unavailable right now" };
      }

      const email = data.recipientEmail.trim().toLowerCase();
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data: inserted, error } = await supabaseAdmin
        .from("gift_card_orders")
        .insert({
          user_id: context.userId,
          card_id: card.id,
          card_name: card.name,
          amount_cents: priceCents,
          recipient_email: email,
          status: "pending",
        })
        .select("*")
        .single();

      if (error || !inserted) {
        return { ok: false, message: "Couldn't place that order. Try again." };
      }

      const params = new URLSearchParams({
        txn: "pay",
        recipients: recipient,
        amount: amountString(priceCents),
        note: `${card.name} $${data.amount} gift card for ${email}`,
      });

      return {
        ok: true,
        order: {
          id: String(inserted.id),
          card_id: String(inserted.card_id),
          card_name: String(inserted.card_name),
          amount_cents: Number(inserted.amount_cents),
          recipient_email: String(inserted.recipient_email),
          status: "pending",
          code: null,
          redemption_url: null,
          created_at: String(inserted.created_at),
        },
        venmoUrl: `https://venmo.com/?${params.toString()}`,
        recipient,
      };
    },
  );

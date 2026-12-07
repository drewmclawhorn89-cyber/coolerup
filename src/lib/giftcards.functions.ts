import { STRIPE_API_VERSION } from "@/lib/stripeApiVersion";
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  giftCardById,
  giftCardPriceCents,
  isEmail,
  type GiftCardOrder,
  type GiftCardOrderStatus,
} from "@/lib/giftcards";

/**
 * Gift card purchasing.
 *
 * Flow:
 *   1. Client sends { cardId, amount, recipientEmail, paymentToken }.
 *   2. Server looks up the card and price in the catalogue — never trusts a
 *      client-supplied price — and charges that amount through Stripe.
 *   3. The order row is written immediately so the buyer can always see what
 *      they bought.
 *   4. The code is requested from the fulfilment provider (Tremendous). If no
 *      provider key is configured the order stays `pending` instead of
 *      pretending a code was issued.
 *
 * Nothing here fabricates a gift card code. A code only ever comes back from
 * the provider.
 */

function giftCardStripeConfigured(): boolean {
  const direct = process.env["STRIPE_SECRET_KEY"]?.trim();
  const hasDirect = Boolean(direct && direct.startsWith("sk_"));
  const hasGateway = Boolean(
    process.env["LOVABLE_API_KEY"]?.trim() &&
      (process.env["STRIPE_LIVE_API_KEY"]?.trim() || process.env["STRIPE_SANDBOX_API_KEY"]?.trim()),
  );
  return hasDirect || hasGateway;
}

function tremendousKey(): string | null {
  const key = process.env["TREMENDOUS_API_KEY"];
  return key && key.trim().length > 0 ? key.trim() : null;
}

function tremendousFundingSource(): string | null {
  const id = process.env["TREMENDOUS_FUNDING_SOURCE_ID"];
  return id && id.trim().length > 0 ? id.trim() : null;
}

/** True when gift cards can actually be delivered to a buyer. */
export function giftCardProviderConfigured(): boolean {
  return Boolean(tremendousKey() && tremendousFundingSource());
}

async function stripe(
  path: string,
  params: Record<string, string>,
  method: "POST" | "GET" = "POST",
): Promise<Record<string, unknown>> {
  const { stripeApi } = await import("@/lib/stripePayment.server");
  return stripeApi(path, params, method);
}

function resolveAppOrigin(): string {
  const configured = process.env["APP_URL"] ?? process.env["VITE_APP_URL"];
  if (configured && /^https?:\/\//.test(configured)) return configured.replace(/\/+$/, "");
  const request = getRequest();
  const originHeader = request?.headers?.get("origin");
  if (originHeader && /^https?:\/\//.test(originHeader)) return originHeader.replace(/\/+$/, "");
  return new URL(request.url).origin;
}

function sanitizeReturnPath(raw?: string): string {
  if (!raw || typeof raw !== "string") return "/?tab=shop";
  if (!raw.startsWith("/") || raw.startsWith("//")) return "/?tab=shop";
  return raw;
}

type CardSummary = { last4: string; brand: string; expMonth: number; expYear: number };
const EMPTY_CARD: CardSummary = { last4: "0000", brand: "CARD", expMonth: 0, expYear: 0 };

function cardSummary(pm: Record<string, unknown>): CardSummary {
  const card = (pm["card"] as Record<string, unknown> | undefined) ?? {};
  return {
    last4: String(card["last4"] ?? "0000"),
    brand: String(card["brand"] ?? "card").toUpperCase(),
    expMonth: Number(card["exp_month"] ?? 0) || 0,
    expYear: Number(card["exp_year"] ?? 0) || 0,
  };
}

/** Exchanges a Google Pay gateway token for a Stripe PaymentMethod. */
async function paymentMethodFromToken(token: string): Promise<Record<string, unknown>> {
  if (!/^(tok|pm)_[A-Za-z0-9_]+$/.test(token)) {
    throw new Error("That Google Pay token is not a Stripe token");
  }
  if (token.startsWith("pm_")) {
    return stripe(`payment_methods/${token}`, {}, "GET");
  }
  return stripe("payment_methods", { type: "card", "card[token]": token });
}

type IssuedCard = {
  code: string | null;
  redemptionUrl: string | null;
  providerOrderId: string | null;
};

/**
 * Asks Tremendous to issue the reward and email it to the recipient.
 *
 * Field names differ slightly between provider versions, so the response is
 * read defensively: we look for a code and a link anywhere in the first reward
 * rather than assuming one exact shape.
 */
async function issueWithTremendous(input: {
  productId: string;
  amount: number;
  recipientEmail: string;
  recipientName: string;
  cardName: string;
  orderId: string;
}): Promise<IssuedCard> {
  const key = tremendousKey();
  const funding = tremendousFundingSource();
  if (!key || !funding) throw new Error("Gift card provider is not configured");

  const res = await fetch("https://api.tremendous.com/api/v2/orders", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      external_id: input.orderId,
      payment: { funding_source_id: funding },
      reward: {
        value: { denomination: input.amount, currency_code: "USD" },
        delivery: { method: "EMAIL" },
        recipient: { name: input.recipientName, email: input.recipientEmail },
        products: [input.productId],
        message: `Your ${input.cardName} gift card from Coolerup`,
      },
    }),
  });

  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const message =
      (json["message"] as string | undefined) ??
      (json["error"] as string | undefined) ??
      `Gift card provider error ${res.status}`;
    throw new Error(message);
  }

  const order = (json["order"] as Record<string, unknown> | undefined) ?? json;
  const rewards = (order["rewards"] as Record<string, unknown>[] | undefined) ?? [];
  const reward = rewards[0] ?? {};
  const delivery = (reward["delivery"] as Record<string, unknown> | undefined) ?? {};

  const code =
    (delivery["code"] as string | undefined) ??
    (reward["code"] as string | undefined) ??
    (delivery["number"] as string | undefined) ??
    null;

  const redemptionUrl =
    (delivery["link"] as string | undefined) ??
    (delivery["redemption_url"] as string | undefined) ??
    (reward["link"] as string | undefined) ??
    null;

  return {
    code,
    redemptionUrl,
    providerOrderId: (order["id"] as string | undefined) ?? null,
  };
}

export type GiftCardPurchaseResult =
  | {
      ok: true;
      order: GiftCardOrder;
      /** False when no provider key is set, so the UI can explain the wait. */
      delivered: boolean;
      charged: boolean;
      card: CardSummary;
    }
  | {
      ok: false;
      message: string;
      requiresAction?: boolean;
      clientSecret?: string;
      paymentIntentId?: string;
    };

/**
 * Buys a gift card. The amount is validated against the catalogue on the
 * server, then charged via Stripe PaymentIntent, then fulfilled via Tremendous.
 * Fails closed if Stripe is not configured and supports 3DS re-confirmation.
 */
export const purchaseGiftCard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (d: {
      cardId: string;
      amount: number;
      recipientEmail: string;
      paymentToken?: string;
      paymentIntentId?: string;
    }) => {
      if (!d?.cardId || typeof d.cardId !== "string") throw new Error("Choose a gift card");
      if (typeof d?.amount !== "number") throw new Error("Choose an amount");
      if (!d?.recipientEmail || !isEmail(d.recipientEmail))
        throw new Error("Enter a valid delivery email");
      const hasToken = typeof d.paymentToken === "string" && d.paymentToken.length > 0;
      const hasIntent =
        typeof d.paymentIntentId === "string" && /^pi_[A-Za-z0-9_]+$/.test(d.paymentIntentId);
      if (!hasToken && !hasIntent) throw new Error("Missing payment token");
      return d;
    },
  )
  .handler(async ({ data, context }): Promise<GiftCardPurchaseResult> => {
    const card = giftCardById(data.cardId);
    const priceCents = giftCardPriceCents(data.cardId, data.amount);
    if (!card || priceCents == null) {
      return { ok: false, message: "That gift card or amount isn't available" };
    }

    if (!giftCardStripeConfigured()) {
      return {
        ok: false,
        message: "Card & Google Wallet payments aren't configured yet — pay with Venmo instead.",
      };
    }

    const email = data.recipientEmail.trim().toLowerCase();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    let inserted: Record<string, unknown> | null = null;
    if (data.paymentIntentId) {
      const { data: existing } = await supabaseAdmin
        .from("gift_card_orders")
        .select("*")
        .eq("payment_intent_id", data.paymentIntentId)
        .eq("user_id", context.userId)
        .maybeSingle();

      if (!existing) {
        return { ok: false, message: "Could not find that gift card order." };
      }
      if (existing.status === "delivered" && (existing.code || existing.redemption_url)) {
        return {
          ok: true,
          delivered: true,
          charged: true,
          card: EMPTY_CARD,
          order: {
            id: String(existing.id),
            card_id: String(existing.card_id),
            card_name: String(existing.card_name),
            amount_cents: Number(existing.amount_cents),
            recipient_email: String(existing.recipient_email),
            status: "delivered",
            code: existing.code ?? null,
            redemption_url: existing.redemption_url ?? null,
            created_at: String(existing.created_at),
          },
        };
      }
      inserted = existing as unknown as Record<string, unknown>;
    } else {
      const { data: created, error: insertError } = await supabaseAdmin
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

      if (insertError || !created) {
        return { ok: false, message: "Couldn't start that order. Try again." };
      }
      inserted = created as unknown as Record<string, unknown>;
    }

    const orderId = String(inserted["id"]);
    let paymentIntentId: string;
    let summary: CardSummary = EMPTY_CARD;

    try {
      let intent: Record<string, unknown>;
      if (data.paymentIntentId) {
        intent = await stripe(
          `payment_intents/${encodeURIComponent(data.paymentIntentId)}`,
          {},
          "GET",
        );
        const meta = (intent["metadata"] as Record<string, unknown> | undefined) ?? {};
        if (meta["user_id"] !== context.userId || meta["order_id"] !== orderId) {
          return { ok: false, message: "That payment does not match this gift card order." };
        }
        const paidAmount = Number(intent["amount_received"] ?? intent["amount"] ?? 0);
        if (String(intent["currency"] ?? "").toLowerCase() !== "usd" || paidAmount < priceCents) {
          return { ok: false, message: "Payment amount did not match the gift card value." };
        }
        if (typeof intent["payment_method"] === "string" && intent["payment_method"].startsWith("pm_")) {
          const pm = await stripe(`payment_methods/${intent["payment_method"]}`, {}, "GET").catch(
            () => null,
          );
          if (pm) summary = cardSummary(pm);
        }
      } else {
        const pm = await paymentMethodFromToken(data.paymentToken!);
        summary = cardSummary(pm);
        intent = await stripe("payment_intents", {
          amount: String(priceCents),
          currency: "usd",
          payment_method: String(pm["id"]),
          confirm: "true",
          description: `Coolerup gift card \u00b7 ${card.name} $${data.amount}`,
          "automatic_payment_methods[enabled]": "false",
          "payment_method_types[0]": "card",
          "metadata[kind]": "gift_card",
          "metadata[card_id]": card.id,
          "metadata[order_id]": orderId,
          "metadata[user_id]": context.userId,
        });
      }

      paymentIntentId = String(intent["id"]);
      const status = String(intent["status"]);
      if (status === "requires_action" && typeof intent["client_secret"] === "string") {
        await supabaseAdmin
          .from("gift_card_orders")
          .update({ payment_intent_id: paymentIntentId, status: "pending" })
          .eq("id", orderId);
        return {
          ok: false,
          requiresAction: true,
          clientSecret: intent["client_secret"],
          paymentIntentId,
          message: "Complete bank verification to complete your gift card purchase.",
        };
      }
      if (status === "processing") {
        await supabaseAdmin
          .from("gift_card_orders")
          .update({ payment_intent_id: paymentIntentId, status: "pending" })
          .eq("id", orderId);
        return {
          ok: false,
          message: "Your payment is still processing. The gift card is sent only once it clears.",
        };
      }
      if (status !== "succeeded") {
        const lastError = intent["last_payment_error"] as Record<string, unknown> | undefined;
        await supabaseAdmin
          .from("gift_card_orders")
          .update({ status: "failed" })
          .eq("id", orderId);
        return {
          ok: false,
          message: String(lastError?.["message"] ?? `Payment ${status}`),
        };
      }

      await supabaseAdmin
        .from("gift_card_orders")
        .update({ payment_intent_id: paymentIntentId })
        .eq("id", orderId);
    } catch (err) {
      await supabaseAdmin
        .from("gift_card_orders")
        .update({ status: "failed" })
        .eq("id", orderId);
      return {
        ok: false,
        message: err instanceof Error ? err.message : "Payment failed",
      };
    }

    // Fulfilment. Only issue a real reward after payment has actually cleared,
    // and never invent a code when the fulfilment provider is not configured.
    let issued: IssuedCard = { code: null, redemptionUrl: null, providerOrderId: null };
    let nextStatus: GiftCardOrderStatus = "pending";

    if (giftCardProviderConfigured()) {
      try {
        issued = await issueWithTremendous({
          productId: card.providerProductId,
          amount: data.amount,
          recipientEmail: email,
          recipientName: email.split("@")[0] ?? "Coolerup user",
          cardName: card.name,
          orderId,
        });
        nextStatus = issued.code || issued.redemptionUrl ? "delivered" : "pending";
      } catch {
        nextStatus = "pending";
      }
    }

    const { data: updated } = await supabaseAdmin
      .from("gift_card_orders")
      .update({
        status: nextStatus,
        code: issued.code,
        redemption_url: issued.redemptionUrl,
        provider_order_id: issued.providerOrderId,
      })
      .eq("id", orderId)
      .select("*")
      .single();

    const row = (updated ?? inserted) as Record<string, unknown>;

    return {
      ok: true,
      delivered: nextStatus === "delivered",
      charged: true,
      card: summary,
      order: {
        id: String(row["id"]),
        card_id: String(row["card_id"]),
        card_name: String(row["card_name"]),
        amount_cents: Number(row["amount_cents"]),
        recipient_email: String(row["recipient_email"]),
        status: String(row["status"]) as GiftCardOrderStatus,
        code: (row["code"] as string | null) ?? null,
        redemption_url: (row["redemption_url"] as string | null) ?? null,
        created_at: String(row["created_at"]),
      },
    };
  });

/** Lets the shop say honestly whether codes are delivered instantly. */
export const giftCardStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    return {
      providerConfigured: giftCardProviderConfigured(),
      stripeConfigured: giftCardStripeConfigured(),
    };
  });

export type GiftCardCheckoutResult =
  | { ok: true; url: string; sessionId: string }
  | { ok: false; configured: boolean; message: string };

/**
 * Starts a hosted Stripe Checkout Session (with Dynamic Payment Methods: Card,
 * Google Pay, Apple Pay, Link) for a Visa or retailer gift card.
 */
export const createGiftCardCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (d: { cardId: string; amount: number; recipientEmail: string; returnPath?: string }) => {
      if (!d?.cardId || typeof d.cardId !== "string") throw new Error("Choose a gift card");
      if (typeof d?.amount !== "number") throw new Error("Choose an amount");
      if (!d?.recipientEmail || !isEmail(d.recipientEmail)) {
        throw new Error("Enter a valid delivery email");
      }
      return d;
    },
  )
  .handler(async ({ data, context }): Promise<GiftCardCheckoutResult> => {
    const card = giftCardById(data.cardId);
    const priceCents = giftCardPriceCents(data.cardId, data.amount);
    if (!card || priceCents == null) {
      return {
        ok: false,
        configured: giftCardStripeConfigured(),
        message: "That gift card or amount isn't available",
      };
    }

    if (!giftCardStripeConfigured()) {
      return {
        ok: false,
        configured: false,
        message: "Stripe Checkout isn't enabled on this deployment yet.",
      };
    }

    const email = data.recipientEmail.trim().toLowerCase();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: inserted, error: insertError } = await supabaseAdmin
      .from("gift_card_orders")
      .insert({
        user_id: context.userId,
        card_id: card.id,
        card_name: card.name,
        amount_cents: priceCents,
        recipient_email: email,
        status: "pending",
      })
      .select("id")
      .single();

    if (insertError || !inserted) {
      return {
        ok: false,
        configured: true,
        message: "Couldn't start that order. Try again.",
      };
    }

    try {
      const origin = resolveAppOrigin();
      const cleanPath = sanitizeReturnPath(data.returnPath);
      const separator = cleanPath.includes("?") ? "&" : "?";
      const successUrl = `${origin}${cleanPath}${separator}gift_session={CHECKOUT_SESSION_ID}`;
      const cancelUrl = `${origin}${cleanPath}${separator}gift_canceled=1`;

      const {
        data: { user },
      } = await context.supabase.auth.getUser();

      const params: Record<string, string> = {
        mode: "payment",
        "managed_payments[enabled]": "false",
        success_url: successUrl,
        cancel_url: cancelUrl,
        client_reference_id: context.userId,
        "line_items[0][quantity]": "1",
        "line_items[0][price_data][currency]": "usd",
        "line_items[0][price_data][unit_amount]": String(priceCents),
        "line_items[0][price_data][product_data][name]": `${card.name} Gift Card ($${data.amount})`,
        "line_items[0][price_data][product_data][description]": `${card.blurb} Delivered to ${email}.`,
        "metadata[kind]": "retail_gift_card",
        "metadata[userId]": context.userId,
        "metadata[orderId]": String(inserted.id),
        "metadata[cardId]": card.id,
        "metadata[amount]": String(data.amount),
        "metadata[recipientEmail]": email,
      };
      params["customer_email"] = user?.email ?? email;

      const session = await stripe("checkout/sessions", params);
      const url = typeof session["url"] === "string" ? session["url"] : "";
      const sessionId = typeof session["id"] === "string" ? session["id"] : "";
      if (!url || !sessionId) {
        await supabaseAdmin.from("gift_card_orders").update({ status: "failed" }).eq("id", inserted.id);
        return {
          ok: false,
          configured: true,
          message: "Stripe Checkout is unavailable right now.",
        };
      }

      await supabaseAdmin
        .from("gift_card_orders")
        .update({ provider_order_id: sessionId })
        .eq("id", inserted.id);

      return { ok: true, url, sessionId };
    } catch (err) {
      await supabaseAdmin.from("gift_card_orders").update({ status: "failed" }).eq("id", inserted.id);
      return {
        ok: false,
        configured: true,
        message: err instanceof Error ? err.message : "Could not start checkout",
      };
    }
  });

export type ConfirmGiftCardCheckoutResult =
  | { ok: true; delivered: boolean; order: GiftCardOrder }
  | { ok: false; message: string };

/**
 * Verifies a completed Stripe Checkout Session for a Visa / retailer gift card
 * and fulfills it via Tremendous idempotently once payment is confirmed paid.
 */
export const confirmGiftCardCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { sessionId: string }) => {
    if (!d?.sessionId || !/^cs_[A-Za-z0-9_]+$/.test(d.sessionId)) {
      throw new Error("Invalid checkout session");
    }
    return d;
  })
  .handler(async ({ data, context }): Promise<ConfirmGiftCardCheckoutResult> => {
    if (!giftCardStripeConfigured()) {
      return { ok: false, message: "Stripe is not configured" };
    }

    try {
      const session = await stripe(`checkout/sessions/${data.sessionId}`, {}, "GET");
      const meta = (session["metadata"] as Record<string, unknown> | undefined) ?? {};
      if (meta["kind"] !== "retail_gift_card" || meta["userId"] !== context.userId) {
        return { ok: false, message: "This gift card payment does not belong to your account." };
      }

      const cardId = String(meta["cardId"] ?? "");
      const amount = Number(meta["amount"] ?? 0);
      const orderId = String(meta["orderId"] ?? "");
      const card = giftCardById(cardId);
      const expectedCents = giftCardPriceCents(cardId, amount);
      if (!card || expectedCents == null || !orderId) {
        return { ok: false, message: "Unknown gift card order." };
      }

      const status = String(session["status"] ?? "");
      const paymentStatus = String(session["payment_status"] ?? "");
      const amountTotal = Number(session["amount_total"] ?? 0);
      if (status !== "complete" || paymentStatus !== "paid") {
        return { ok: false, message: "Your payment has not cleared yet." };
      }
      if (!Number.isFinite(amountTotal) || amountTotal < expectedCents) {
        return { ok: false, message: "Payment amount did not match the gift card value." };
      }

      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data: existing } = await supabaseAdmin
        .from("gift_card_orders")
        .select("*")
        .eq("id", orderId)
        .eq("user_id", context.userId)
        .maybeSingle();

      if (!existing) {
        return { ok: false, message: "Could not find that gift card order." };
      }

      // Already fulfilled on an earlier return visit — never issue twice.
      if (existing.status === "delivered" && (existing.code || existing.redemption_url)) {
        return {
          ok: true,
          delivered: true,
          order: {
            id: String(existing.id),
            card_id: String(existing.card_id),
            card_name: String(existing.card_name),
            amount_cents: Number(existing.amount_cents),
            recipient_email: String(existing.recipient_email),
            status: "delivered",
            code: existing.code ?? null,
            redemption_url: existing.redemption_url ?? null,
            created_at: String(existing.created_at),
          },
        };
      }

      const rawIntent = session["payment_intent"];
      const paymentIntentId = typeof rawIntent === "string" ? rawIntent : null;

      let issued: IssuedCard = { code: null, redemptionUrl: null, providerOrderId: data.sessionId };
      let nextStatus: GiftCardOrderStatus = "pending";
      const recipientEmail = String(existing.recipient_email);

      if (giftCardProviderConfigured()) {
        try {
          issued = await issueWithTremendous({
            productId: card.providerProductId,
            amount,
            recipientEmail,
            recipientName: recipientEmail.split("@")[0] ?? "Coolerup user",
            cardName: card.name,
            orderId: String(existing.id),
          });
          nextStatus = issued.code || issued.redemptionUrl ? "delivered" : "pending";
        } catch {
          nextStatus = "pending";
        }
      }

      const { data: updated } = await supabaseAdmin
        .from("gift_card_orders")
        .update({
          status: nextStatus,
          payment_intent_id: paymentIntentId,
          code: issued.code,
          redemption_url: issued.redemptionUrl,
          provider_order_id: issued.providerOrderId ?? data.sessionId,
        })
        .eq("id", existing.id)
        .select("*")
        .single();

      const row = (updated ?? existing) as Record<string, unknown>;
      return {
        ok: true,
        delivered: nextStatus === "delivered",
        order: {
          id: String(row["id"]),
          card_id: String(row["card_id"]),
          card_name: String(row["card_name"]),
          amount_cents: Number(row["amount_cents"]),
          recipient_email: String(row["recipient_email"]),
          status: String(row["status"]) as GiftCardOrderStatus,
          code: (row["code"] as string | null) ?? null,
          redemption_url: (row["redemption_url"] as string | null) ?? null,
          created_at: String(row["created_at"]),
        },
      };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : "Could not confirm your gift card payment.",
      };
    }
  });

/**
 * Records an order that will be paid by card outside the instant gateway flow.
 *
 * The client cannot insert into `gift_card_orders` directly (RLS only grants
 * SELECT to buyers), so this server function is the only way to reserve one.
 * The price is still resolved from the catalogue, never from the client.
 */
export const reserveGiftCardOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { cardId: string; amount: number; recipientEmail: string }) => {
    if (!d?.cardId || typeof d.cardId !== "string") throw new Error("Choose a gift card");
    if (typeof d?.amount !== "number") throw new Error("Choose an amount");
    if (!d?.recipientEmail || !isEmail(d.recipientEmail))
      throw new Error("Enter a valid delivery email");
    return d;
  })
  .handler(
    async ({
      data,
      context,
    }): Promise<{ ok: true; order: GiftCardOrder } | { ok: false; message: string }> => {
      const card = giftCardById(data.cardId);
      const priceCents = giftCardPriceCents(data.cardId, data.amount);
      if (!card || priceCents == null) {
        return { ok: false, message: "That gift card or amount isn't available" };
      }

      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data: inserted, error } = await supabaseAdmin
        .from("gift_card_orders")
        .insert({
          user_id: context.userId,
          card_id: card.id,
          card_name: card.name,
          amount_cents: priceCents,
          recipient_email: data.recipientEmail.trim().toLowerCase(),
          status: "pending",
        })
        .select("*")
        .single();

      if (error || !inserted)
        return { ok: false, message: "Couldn't place that order. Try again." };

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
      };
    },
  );

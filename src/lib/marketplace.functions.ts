import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { checkMarketplaceCardPurchase } from "@/lib/marketplace";

/**
 * Server-side Marketplace card checkout.
 *
 * The client sends only the `itemId` — never a price. The server reads the
 * listing's price from `marketplace_items`, verifies it isn't already sold and
 * doesn't belong to the caller, charges via Stripe, and settles the order via
 * `complete_marketplace_order` (which marks the item sold and credits the
 * seller's cashable wallet).
 */

export type MarketplaceOrderSummary = {
  id: string;
  itemId: string;
  itemTitle: string;
  amountCents: number;
  sellerCents: number;
  status: string;
  cardBrand: string | null;
  cardLast4: string | null;
  role: "buyer" | "seller";
  createdAt: string;
  paidAt: string | null;
};

export const marketplacePaymentStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    const stripe = await import("@/lib/stripe.server");
    return {
      configured: stripe.isStripeServerConfigured(),
      cardFormConfigured: stripe.isStripeCardFormConfigured(),
      publishableKey: stripe.stripePublishableKey(),
    };
  });

export type MarketplaceIntentResult =
  | {
      ok: true;
      orderId: string;
      clientSecret: string;
      publishableKey: string | null;
      amountCents: number;
      itemTitle: string;
    }
  | { ok: false; configured: boolean; message: string };

export const createMarketplacePaymentIntent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { itemId: string }) => {
    if (!d?.itemId || typeof d.itemId !== "string") throw new Error("Missing item id");
    return d;
  })
  .handler(async ({ data, context }): Promise<MarketplaceIntentResult> => {
    const stripe = await import("@/lib/stripe.server");
    if (!stripe.isStripeServerConfigured()) {
      return {
        ok: false,
        configured: false,
        message: "Card payments aren't set up yet — message the seller instead.",
      };
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as unknown as {
      from: (table: string) => {
        select: (cols: string) => {
          eq: (
            col: string,
            val: unknown,
          ) => {
            maybeSingle: () => Promise<{ data: Record<string, unknown> | null; error: unknown }>;
          };
        };
        insert: (row: Record<string, unknown>) => {
          select: (cols: string) => {
            single: () => Promise<{ data: Record<string, unknown> | null; error: unknown }>;
          };
        };
        update: (patch: Record<string, unknown>) => {
          eq: (col: string, val: unknown) => Promise<unknown>;
        };
      };
    };

    const { data: item, error: readError } = await db
      .from("marketplace_items")
      .select("id, user_id, title, price, is_sold")
      .eq("id", data.itemId)
      .maybeSingle();

    if (readError || !item) {
      return { ok: false, configured: true, message: "This listing is no longer available" };
    }

    const sellerId = String(item["user_id"] ?? "");
    const title = String(item["title"] ?? "Marketplace item").slice(0, 120);
    const check = checkMarketplaceCardPurchase({
      price: item["price"] as number | string | null,
      isSold: Boolean(item["is_sold"]),
      sellerId,
      viewerId: context.userId,
    });

    if (!check.ok) {
      return { ok: false, configured: true, message: check.message };
    }

    const { data: order, error: insertError } = await db
      .from("marketplace_orders")
      .insert({
        item_id: data.itemId,
        buyer_id: context.userId,
        seller_id: sellerId,
        item_title: title,
        amount_cents: check.priceCents,
        seller_cents: check.priceCents,
        platform_cents: 0,
        status: "pending",
      })
      .select("id")
      .single();

    if (insertError || !order) {
      return { ok: false, configured: true, message: "Couldn't start that order. Try again." };
    }

    const orderId = String(order["id"]);

    try {
      const intent = await stripe.stripeRequest("payment_intents", {
        amount: String(check.priceCents),
        currency: "usd",
        capture_method: "automatic",
        "automatic_payment_methods[enabled]": "false",
        "payment_method_types[0]": "card",
        description: `Coolerup Marketplace · ${title}`,
        "metadata[kind]": "marketplace_order",
        "metadata[order_id]": orderId,
        "metadata[item_id]": data.itemId,
        "metadata[buyer_id]": context.userId,
      });

      const clientSecret = String(intent["client_secret"] ?? "");
      const intentId = String(intent["id"] ?? "");
      if (!clientSecret || !intentId) {
        throw new Error("Stripe didn't return a payment intent");
      }

      await db.from("marketplace_orders").update({ payment_intent_id: intentId }).eq("id", orderId);

      return {
        ok: true,
        orderId,
        clientSecret,
        publishableKey: stripe.stripePublishableKey(),
        amountCents: check.priceCents,
        itemTitle: title,
      };
    } catch (err) {
      await db.from("marketplace_orders").update({ status: "failed" }).eq("id", orderId);
      return {
        ok: false,
        configured: true,
        message: err instanceof Error ? err.message : "Couldn't start card checkout",
      };
    }
  });

export type MarketplaceConfirmResult =
  | {
      ok: true;
      orderId: string;
      itemId: string;
      amountCents: number;
      alreadyPaid: boolean;
      cardBrand: string;
      cardLast4: string;
    }
  | { ok: false; message: string };

export const confirmMarketplacePaymentIntent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { orderId: string; paymentIntentId: string }) => {
    if (!d?.orderId || typeof d.orderId !== "string") throw new Error("Missing order id");
    if (
      !d?.paymentIntentId ||
      typeof d.paymentIntentId !== "string" ||
      !d.paymentIntentId.startsWith("pi_")
    ) {
      throw new Error("Missing payment intent");
    }
    return d;
  })
  .handler(async ({ data, context }): Promise<MarketplaceConfirmResult> => {
    const stripe = await import("@/lib/stripe.server");
    if (!stripe.isStripeServerConfigured()) {
      return { ok: false, message: "Card payments aren't set up yet" };
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as unknown as {
      from: (table: string) => {
        select: (cols: string) => {
          eq: (
            col: string,
            val: unknown,
          ) => {
            maybeSingle: () => Promise<{ data: Record<string, unknown> | null; error: unknown }>;
          };
        };
      };
    };

    const { data: orderRow } = await db
      .from("marketplace_orders")
      .select("id, buyer_id, amount_cents, payment_intent_id")
      .eq("id", data.orderId)
      .maybeSingle();

    if (!orderRow || String(orderRow["buyer_id"] ?? "") !== context.userId) {
      return { ok: false, message: "Couldn't find that order" };
    }
    if (
      orderRow["payment_intent_id"] &&
      String(orderRow["payment_intent_id"]) !== data.paymentIntentId
    ) {
      return { ok: false, message: "That payment doesn't match this order" };
    }

    let intent: Record<string, unknown>;
    try {
      intent = await stripe.stripeRequest(
        `payment_intents/${encodeURIComponent(data.paymentIntentId)}`,
        { "expand[0]": "payment_method", "expand[1]": "latest_charge" },
        "GET",
      );
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : "Couldn't verify that payment",
      };
    }

    const expectedCents = Number(orderRow["amount_cents"] ?? 0);
    const verified = stripe.verifySucceededCardIntent(intent, {
      amountCents: expectedCents,
      metadata: {
        kind: "marketplace_order",
        buyer_id: context.userId,
        order_id: data.orderId,
      },
    });
    if (!verified.ok) {
      return { ok: false, message: verified.message };
    }

    const card = verified.card;
    const admin = supabaseAdmin as unknown as {
      rpc: (
        fn: string,
        args: Record<string, unknown>,
      ) => Promise<{ data: unknown; error: { message: string } | null }>;
    };

    const { data: completed, error } = await admin.rpc("complete_marketplace_order", {
      p_order_id: data.orderId,
      p_buyer: context.userId,
      p_payment_ref: data.paymentIntentId,
      p_card_brand: card.brand,
      p_card_last4: card.last4,
    });

    if (error) return { ok: false, message: error.message };

    const row = (Array.isArray(completed) ? completed[0] : completed) as Record<
      string,
      unknown
    > | null;
    if (!row || row["ok"] !== true) {
      if (row?.["error"] === "already_sold") {
        await stripe.refundPaymentIntent(data.paymentIntentId);
        return {
          ok: false,
          message: "Someone else just bought this item — your card was automatically refunded.",
        };
      }
      return { ok: false, message: String(row?.["error"] ?? "Couldn't complete that order") };
    }

    return {
      ok: true,
      orderId: String(row["orderId"] ?? data.orderId),
      itemId: String(row["itemId"] ?? ""),
      amountCents: Number(row["amountCents"] ?? 0),
      alreadyPaid: row["alreadyPaid"] === true,
      cardBrand: card.brand,
      cardLast4: card.last4,
    };
  });

export type MarketplaceCheckoutResult =
  { ok: true; url: string; orderId: string } | { ok: false; configured: boolean; message: string };

export const createMarketplaceCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { itemId: string }) => {
    if (!d?.itemId || typeof d.itemId !== "string") throw new Error("Missing item id");
    return d;
  })
  .handler(async ({ data, context }): Promise<MarketplaceCheckoutResult> => {
    const stripe = await import("@/lib/stripe.server");
    if (!stripe.isStripeServerConfigured()) {
      return {
        ok: false,
        configured: false,
        message: "Card payments aren't set up yet — message the seller instead.",
      };
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as unknown as {
      from: (table: string) => {
        select: (cols: string) => {
          eq: (
            col: string,
            val: unknown,
          ) => {
            maybeSingle: () => Promise<{ data: Record<string, unknown> | null; error: unknown }>;
          };
        };
        insert: (row: Record<string, unknown>) => {
          select: (cols: string) => {
            single: () => Promise<{ data: Record<string, unknown> | null; error: unknown }>;
          };
        };
        update: (patch: Record<string, unknown>) => {
          eq: (col: string, val: unknown) => Promise<unknown>;
        };
      };
    };

    const { data: item, error: readError } = await db
      .from("marketplace_items")
      .select("id, user_id, title, price, is_sold")
      .eq("id", data.itemId)
      .maybeSingle();

    if (readError || !item) {
      return { ok: false, configured: true, message: "This listing is no longer available" };
    }

    const sellerId = String(item["user_id"] ?? "");
    const title = String(item["title"] ?? "Marketplace item").slice(0, 120);
    const check = checkMarketplaceCardPurchase({
      price: item["price"] as number | string | null,
      isSold: Boolean(item["is_sold"]),
      sellerId,
      viewerId: context.userId,
    });

    if (!check.ok) {
      return { ok: false, configured: true, message: check.message };
    }

    const { data: order, error: insertError } = await db
      .from("marketplace_orders")
      .insert({
        item_id: data.itemId,
        buyer_id: context.userId,
        seller_id: sellerId,
        item_title: title,
        amount_cents: check.priceCents,
        seller_cents: check.priceCents,
        platform_cents: 0,
        status: "pending",
      })
      .select("id")
      .single();

    if (insertError || !order) {
      return { ok: false, configured: true, message: "Couldn't start checkout. Try again." };
    }

    const orderId = String(order["id"]);
    const origin = stripe.resolveAppOrigin();

    try {
      const session = await stripe.stripeRequest("checkout/sessions", {
        mode: "payment",
        "payment_method_types[0]": "card",
        client_reference_id: context.userId,
        "line_items[0][quantity]": "1",
        "line_items[0][price_data][currency]": "usd",
        "line_items[0][price_data][unit_amount]": String(check.priceCents),
        "line_items[0][price_data][product_data][name]": title,
        "line_items[0][price_data][product_data][description]": "Coolerup Marketplace purchase",
        success_url: `${origin}/?tab=marketplace&market_session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${origin}/?tab=marketplace&market_canceled=1`,
        "metadata[kind]": "marketplace_order",
        "metadata[order_id]": orderId,
        "metadata[item_id]": data.itemId,
        "metadata[buyer_id]": context.userId,
      });

      const url = String(session["url"] ?? "");
      const sessionId = String(session["id"] ?? "");
      if (!url || !sessionId) throw new Error("Stripe didn't return a checkout link");

      await db
        .from("marketplace_orders")
        .update({ stripe_session_id: sessionId })
        .eq("id", orderId);

      return { ok: true, url, orderId };
    } catch (err) {
      await db.from("marketplace_orders").update({ status: "failed" }).eq("id", orderId);
      return {
        ok: false,
        configured: true,
        message: err instanceof Error ? err.message : "Couldn't open checkout",
      };
    }
  });

export const confirmMarketplaceCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { sessionId: string }) => {
    if (!d?.sessionId || typeof d.sessionId !== "string" || !d.sessionId.startsWith("cs_")) {
      throw new Error("Missing checkout session");
    }
    return d;
  })
  .handler(async ({ data, context }): Promise<MarketplaceConfirmResult> => {
    const stripe = await import("@/lib/stripe.server");
    if (!stripe.isStripeServerConfigured()) {
      return { ok: false, message: "Card payments aren't set up yet" };
    }

    let session: Record<string, unknown>;
    try {
      session = await stripe.stripeRequest(
        `checkout/sessions/${encodeURIComponent(data.sessionId)}`,
        {
          "expand[0]": "payment_intent.payment_method",
          "expand[1]": "payment_intent.latest_charge",
        },
        "GET",
      );
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : "Couldn't verify that checkout",
      };
    }

    const metadata = (session["metadata"] as Record<string, unknown> | undefined) ?? {};
    const orderId = String(metadata["order_id"] ?? "");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as unknown as {
      from: (table: string) => {
        select: (cols: string) => {
          eq: (
            col: string,
            val: unknown,
          ) => {
            maybeSingle: () => Promise<{ data: Record<string, unknown> | null; error: unknown }>;
          };
        };
      };
    };

    const { data: orderRow } = await db
      .from("marketplace_orders")
      .select("id, buyer_id, amount_cents, stripe_session_id")
      .eq("id", orderId)
      .maybeSingle();

    if (!orderRow || String(orderRow["buyer_id"] ?? "") !== context.userId) {
      return { ok: false, message: "Couldn't find that order" };
    }
    if (orderRow["stripe_session_id"] && String(orderRow["stripe_session_id"]) !== data.sessionId) {
      return { ok: false, message: "That checkout session doesn't match this order" };
    }

    const expectedCents = Number(orderRow["amount_cents"] ?? 0);
    const verified = stripe.verifyPaidCheckoutSession(session, {
      amountCents: expectedCents,
      metadata: {
        kind: "marketplace_order",
        buyer_id: context.userId,
        order_id: orderId,
      },
    });
    if (!verified.ok) {
      return { ok: false, message: verified.message };
    }

    const paymentIntentId = verified.intentId;
    const card = verified.card;

    const admin = supabaseAdmin as unknown as {
      rpc: (
        fn: string,
        args: Record<string, unknown>,
      ) => Promise<{ data: unknown; error: { message: string } | null }>;
    };

    const { data: completed, error } = await admin.rpc("complete_marketplace_order", {
      p_order_id: orderId,
      p_buyer: context.userId,
      p_payment_ref: paymentIntentId,
      p_card_brand: card.brand,
      p_card_last4: card.last4,
    });

    if (error) return { ok: false, message: error.message };

    const row = (Array.isArray(completed) ? completed[0] : completed) as Record<
      string,
      unknown
    > | null;
    if (!row || row["ok"] !== true) {
      if (row?.["error"] === "already_sold" && paymentIntentId.startsWith("pi_")) {
        await stripe.refundPaymentIntent(paymentIntentId);
        return {
          ok: false,
          message: "Someone else just bought this item — your card was automatically refunded.",
        };
      }
      return { ok: false, message: String(row?.["error"] ?? "Couldn't complete that order") };
    }

    return {
      ok: true,
      orderId: String(row["orderId"] ?? orderId),
      itemId: String(row["itemId"] ?? ""),
      amountCents: Number(row["amountCents"] ?? 0),
      alreadyPaid: row["alreadyPaid"] === true,
      cardBrand: card.brand,
      cardLast4: card.last4,
    };
  });

export const myMarketplaceOrders = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<MarketplaceOrderSummary[]> => {
    const rpc = context.supabase.rpc as unknown as (
      fn: string,
      args?: Record<string, unknown>,
    ) => Promise<{ data: unknown; error: { message: string } | null }>;
    const { data, error } = await rpc("my_marketplace_orders", { p_limit: 50 });
    if (error || !Array.isArray(data)) return [];
    return (data as Record<string, unknown>[]).map((r) => ({
      id: String(r["id"] ?? ""),
      itemId: String(r["item_id"] ?? ""),
      itemTitle: String(r["item_title"] ?? ""),
      amountCents: Number(r["amount_cents"] ?? 0),
      sellerCents: Number(r["seller_cents"] ?? 0),
      status: String(r["status"] ?? "paid"),
      cardBrand: (r["card_brand"] as string | null) ?? null,
      cardLast4: (r["card_last4"] as string | null) ?? null,
      role: r["role"] === "seller" ? "seller" : "buyer",
      createdAt: String(r["created_at"] ?? ""),
      paidAt: (r["paid_at"] as string | null) ?? null,
    }));
  });

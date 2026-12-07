import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { packById } from "@/lib/coins";
import { giftCardById, giftCardPriceCents, isEmail } from "@/lib/giftcards";
import { planById, planPriceCents } from "@/lib/plans";
import {
  isSubscriptionGiftMonths,
  subscriptionGiftCardByPlanId,
  subscriptionGiftDurationLabel,
  subscriptionGiftPriceCents,
} from "@/lib/subscriptionGiftCards";

export type AltPaymentMethod = "cashapp" | "paypal";

export type AltPaymentItem =
  | { kind: "plan"; planId: string }
  | { kind: "coin"; packId: string }
  | { kind: "video"; videoId: string; videoKind: "short" | "full" }
  | { kind: "gift_card"; cardId: string; amount: number; recipientEmail: string }
  | { kind: "sub_gift"; planId: string; months: number; recipientEmail: string };

export type CreateAltPaymentIntentResult =
  | {
      ok: true;
      clientSecret: string;
      paymentIntentId: string;
      amountCents: number;
      method: AltPaymentMethod;
    }
  | {
      ok: false;
      configured: boolean;
      message: string;
    };

/**
 * Creates a real Stripe PaymentIntent specifically configured for Cash App Pay
 * (`cashapp`) or PayPal (`paypal`) using ONLY server-verified catalogue or DB
 * pricing. Entitlements are never granted here — they are granted only after
 * the client completes authorization and calls the item's verified confirmation
 * server function with `paymentIntentId`.
 */
export const createAltMethodPaymentIntent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { method: AltPaymentMethod; item: AltPaymentItem }) => {
    if (!d || (d.method !== "cashapp" && d.method !== "paypal")) {
      throw new Error("Unsupported payment method");
    }
    if (!d.item || typeof d.item !== "object" || typeof d.item.kind !== "string") {
      throw new Error("Missing purchase details");
    }
    const item = d.item;
    if (item.kind === "plan") {
      if (!item.planId || typeof item.planId !== "string") throw new Error("Unknown plan");
    } else if (item.kind === "coin") {
      if (!item.packId || typeof item.packId !== "string") throw new Error("Choose a coin pack");
    } else if (item.kind === "video") {
      if (!item.videoId || typeof item.videoId !== "string") throw new Error("Unknown video");
      if (item.videoKind !== "short" && item.videoKind !== "full") {
        throw new Error("Unknown video type");
      }
    } else if (item.kind === "gift_card") {
      if (!item.cardId || typeof item.cardId !== "string") throw new Error("Choose a gift card");
      if (typeof item.amount !== "number") throw new Error("Choose an amount");
      if (!item.recipientEmail || !isEmail(item.recipientEmail)) {
        throw new Error("Enter a valid delivery email");
      }
    } else if (item.kind === "sub_gift") {
      if (!item.planId || typeof item.planId !== "string") throw new Error("Choose a Coolerup plan");
      if (!isSubscriptionGiftMonths(item.months)) throw new Error("Choose 1, 3, or 12 months");
      if (!item.recipientEmail || !isEmail(item.recipientEmail)) {
        throw new Error("Enter a valid email address");
      }
    } else {
      throw new Error("Unsupported purchase type");
    }
    return d;
  })
  .handler(async ({ data, context }): Promise<CreateAltPaymentIntentResult> => {
    const { isServerStripeConfigured, stripeApi } = await import("@/lib/stripePayment.server");
    const methodLabel = data.method === "cashapp" ? "Cash App Pay" : "PayPal";

    if (!isServerStripeConfigured()) {
      return {
        ok: false,
        configured: false,
        message: `${methodLabel} requires Stripe to be connected on this server — pay with Venmo or connect Stripe first.`,
      };
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const item = data.item;

    let amountCents = 0;
    let description = "";
    const metadata: Record<string, string> = {
      user_id: context.userId,
      payment_method_type: data.method,
    };

    let coinPurchaseRowId: string | null = null;
    let giftCardOrderRowId: string | null = null;

    if (item.kind === "plan") {
      const plan = planById(item.planId);
      const price = planPriceCents(item.planId);
      if (!plan || price == null || plan.id === "all") {
        return { ok: false, configured: true, message: "Unknown plan" };
      }
      amountCents = price;
      description = `Coolerup ${plan.label} (monthly)`;
      metadata["plan_id"] = plan.id;
      metadata["source"] = data.method;
    } else if (item.kind === "coin") {
      const pack = packById(item.packId);
      if (!pack) {
        return { ok: false, configured: true, message: "That coin pack isn't available" };
      }
      const { data: purchase, error: insertError } = await supabaseAdmin
        .from("coin_purchases")
        .insert({
          user_id: context.userId,
          pack_id: pack.id,
          coins: pack.coins,
          amount_cents: pack.cents,
          status: "pending",
        })
        .select("id")
        .single();
      if (insertError || !purchase) {
        return { ok: false, configured: true, message: "Couldn't start that coin purchase." };
      }
      coinPurchaseRowId = String(purchase.id);
      amountCents = pack.cents;
      description = `${pack.coins.toLocaleString()} Coolerup coins`;
      metadata["kind"] = "coin_purchase";
      metadata["pack_id"] = pack.id;
      metadata["purchase_id"] = coinPurchaseRowId;
    } else if (item.kind === "video") {
      const table = item.videoKind === "full" ? "full_videos" : "videos";
      const { data: row, error: readError } = await context.supabase
        .from(table)
        .select("is_paid, price_cents")
        .eq("id", item.videoId)
        .maybeSingle();
      if (readError || !row) {
        return { ok: false, configured: true, message: "This video is no longer available" };
      }
      const priceCents = Number((row as { price_cents?: number | null }).price_cents ?? 0);
      const isPaid = Boolean((row as { is_paid?: boolean | null }).is_paid);
      if (!isPaid || priceCents <= 0) {
        return { ok: false, configured: true, message: "This video is free" };
      }
      amountCents = priceCents;
      description = `Coolerup paid video (${item.videoKind})`;
      metadata["video_id"] = item.videoId;
      metadata["video_kind"] = item.videoKind;
      metadata["source"] = "paid_video";
    } else if (item.kind === "gift_card") {
      const card = giftCardById(item.cardId);
      const priceCents = giftCardPriceCents(item.cardId, item.amount);
      if (!card || priceCents == null) {
        return { ok: false, configured: true, message: "That gift card or amount isn't available" };
      }
      const email = item.recipientEmail.trim().toLowerCase();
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
        .select("id")
        .single();
      if (insertError || !created) {
        return { ok: false, configured: true, message: "Couldn't start that gift card order." };
      }
      giftCardOrderRowId = String(created.id);
      amountCents = priceCents;
      description = `Coolerup gift card \u00b7 ${card.name} $${item.amount}`;
      metadata["kind"] = "gift_card";
      metadata["card_id"] = card.id;
      metadata["order_id"] = giftCardOrderRowId;
    } else {
      const card = subscriptionGiftCardByPlanId(item.planId);
      const priceCents = subscriptionGiftPriceCents(item.planId, item.months);
      if (!card || !isSubscriptionGiftMonths(item.months) || priceCents == null) {
        return {
          ok: false,
          configured: true,
          message: "That Coolerup gift card option isn't available.",
        };
      }
      const email = item.recipientEmail.trim().toLowerCase();
      const durationLabel = subscriptionGiftDurationLabel(item.months);
      amountCents = priceCents;
      description = `${card.name} Gift Card (${durationLabel})`;
      metadata["kind"] = "subscription_gift_card";
      metadata["plan_id"] = card.planId;
      metadata["months"] = String(item.months);
      metadata["recipient_email"] = email;
    }

    const params: Record<string, string> = {
      amount: String(amountCents),
      currency: "usd",
      description,
      "automatic_payment_methods[enabled]": "false",
      "payment_method_types[0]": data.method,
    };
    for (const [k, v] of Object.entries(metadata)) {
      params[`metadata[${k}]`] = v;
    }

    try {
      const intent = await stripeApi("payment_intents", params, "POST");
      const paymentIntentId = String(intent["id"] ?? "");
      const clientSecret = String(intent["client_secret"] ?? "");
      if (!paymentIntentId || !clientSecret) {
        throw new Error(`Stripe did not return a ${methodLabel} payment session.`);
      }

      if (coinPurchaseRowId) {
        await supabaseAdmin
          .from("coin_purchases")
          .update({ stripe_session_id: paymentIntentId })
          .eq("id", coinPurchaseRowId);
      }
      if (giftCardOrderRowId) {
        await supabaseAdmin
          .from("gift_card_orders")
          .update({ payment_intent_id: paymentIntentId })
          .eq("id", giftCardOrderRowId);
      }

      return {
        ok: true,
        clientSecret,
        paymentIntentId,
        amountCents,
        method: data.method,
      };
    } catch (err) {
      if (coinPurchaseRowId) {
        await supabaseAdmin
          .from("coin_purchases")
          .update({ status: "failed" })
          .eq("id", coinPurchaseRowId);
      }
      if (giftCardOrderRowId) {
        await supabaseAdmin
          .from("gift_card_orders")
          .update({ status: "failed" })
          .eq("id", giftCardOrderRowId);
      }
      const rawMsg = err instanceof Error ? err.message : `${methodLabel} payment failed`;
      if (/payment_method_types|not activated|not enabled/i.test(rawMsg)) {
        return {
          ok: false,
          configured: true,
          message: `${methodLabel} needs to be turned on in your Stripe Dashboard under Settings → Payment methods.`,
        };
      }
      return {
        ok: false,
        configured: true,
        message: rawMsg,
      };
    }
  });

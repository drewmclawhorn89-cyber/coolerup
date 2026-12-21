import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { planById } from "@/lib/plans";
import {
  isWeekendSubscriptionSale,
  subscriptionBilling,
  subscriptionPriceCents,
  type SubscriptionBilling,
} from "@/lib/subscriptionBilling";
import { packById } from "@/lib/coins";
import { giftCardById, giftCardPriceCents } from "@/lib/giftcards";
import {
  isSubscriptionGiftMonths,
  subscriptionGiftCardByPlanId,
  subscriptionGiftPriceCents,
} from "@/lib/subscriptionGiftCards";
import {
  createStripePaymentIntent,
  createStripeSetupIntent,
  stripeServerConfigured,
  stripeStatus,
} from "@/lib/stripe.server";

/**
 * Creates a Stripe PaymentIntent for a purchase.
 *
 * The client sends *what* it is buying, never *how much it costs*. Every price
 * is resolved here from the server catalogue, and the resolved amount is
 * written onto the PaymentIntent so `verifyStripePayment` can later refuse a
 * payment whose amount or purpose does not match.
 */

export type StripeIntentRequest =
  | { purpose: "plan"; planId: string; billing?: SubscriptionBilling }
  | { purpose: "coins"; packId: string }
  | { purpose: "giftcard"; cardId: string; amount: number; recipientEmail?: string }
  | { purpose: "subscription_gift"; planId: string; months: number; recipientEmail: string }
  | { purpose: "membership"; creatorId: string }
  | { purpose: "video"; videoId: string; kind: "short" | "full" };

export type StripeIntentResult =
  | { ok: true; clientSecret: string; paymentIntentId: string; amountCents: number }
  | { ok: false; configured: boolean; message: string };

function fail(message: string): StripeIntentResult {
  return { ok: false, configured: stripeServerConfigured(), message };
}

export const createStripeIntent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: StripeIntentRequest) => {
    if (!d || typeof d !== "object" || typeof d.purpose !== "string") {
      throw new Error("Unknown purchase");
    }
    return d;
  })
  .handler(async ({ data, context }): Promise<StripeIntentResult> => {
    const userId = context.userId;

    if (data.purpose === "plan") {
      const plan = planById(data.planId);
      const billing = subscriptionBilling(data.billing);
      const now = new Date();
      const weekendSale = isWeekendSubscriptionSale(now);
      const amountCents = subscriptionPriceCents(data.planId, billing, now);
      if (!plan || amountCents == null)
        return fail("That subscription option is not available yet.");
      if (amountCents <= 0) {
        return fail("This plan is free — unlock it with followers in Subscriptions.");
      }
      return createStripePaymentIntent({
        amountCents,
        description: `Coolerup ${plan.label} ${billing} subscription`,
        purpose: "plan",
        userId,
        metadata: {
          planId: plan.id,
          billing,
          ...(weekendSale ? { weekendSale: "true" } : {}),
        },
        idempotencyKey: `plan:${userId}:${plan.id}:${billing}:${weekendSale ? "wknd" : "reg"}:${Math.floor(Date.now() / 60000)}`,
      });
    }

    if (data.purpose === "coins") {
      const pack = packById(data.packId);
      if (!pack) return fail("That coin pack isn't available");
      return createStripePaymentIntent({
        amountCents: pack.cents,
        description: `Coolerup ${pack.label} (${pack.coins.toLocaleString()} coins)`,
        purpose: "coins",
        userId,
        metadata: { packId: pack.id },
        idempotencyKey: `coins:${userId}:${pack.id}:${Math.floor(Date.now() / 60000)}`,
      });
    }

    if (data.purpose === "giftcard") {
      const card = giftCardById(data.cardId);
      const amountCents = giftCardPriceCents(data.cardId, data.amount);
      if (!card || amountCents == null) return fail("That gift card or amount isn't available");
      return createStripePaymentIntent({
        amountCents,
        description: `${card.name} $${data.amount} gift card`,
        purpose: "giftcard",
        userId,
        metadata: { cardId: card.id, faceAmount: String(data.amount) },
        idempotencyKey: `giftcard:${userId}:${card.id}:${data.amount}:${Math.floor(Date.now() / 60000)}`,
      });
    }

    if (data.purpose === "subscription_gift") {
      const card = subscriptionGiftCardByPlanId(data.planId);
      const amountCents = subscriptionGiftPriceCents(data.planId, data.months);
      if (!card || !isSubscriptionGiftMonths(data.months) || amountCents == null) {
        return fail("That Coolerup gift card option isn't available.");
      }
      return createStripePaymentIntent({
        amountCents,
        description: `${card.name} gift (${data.months} months)`,
        purpose: "subscription_gift",
        userId,
        metadata: { planId: data.planId, months: String(data.months) },
        idempotencyKey: `subgift:${userId}:${data.planId}:${data.months}:${Math.floor(Date.now() / 60000)}`,
      });
    }

    if (data.purpose === "membership") {
      const { data: offer, error } = await context.supabase
        .from("creator_subscription_settings")
        .select("enabled, monthly_price_cents")
        .eq("creator_id", data.creatorId)
        .maybeSingle();
      const priceCents = Number(
        (offer as { monthly_price_cents?: number | null } | null)?.monthly_price_cents ?? 0,
      );
      const enabled = Boolean((offer as { enabled?: boolean | null } | null)?.enabled);
      if (error || !enabled || priceCents <= 0) {
        return fail("This creator isn't taking members right now");
      }
      return createStripePaymentIntent({
        amountCents: priceCents,
        description: "Coolerup creator membership",
        purpose: "membership",
        userId,
        metadata: { creatorId: data.creatorId },
        idempotencyKey: `membership:${userId}:${data.creatorId}:${Math.floor(Date.now() / 60000)}`,
      });
    }

    if (data.purpose === "video") {
      const table = data.kind === "full" ? "full_videos" : "videos";
      const { data: row, error } = await context.supabase
        .from(table)
        .select("is_paid, price_cents")
        .eq("id", data.videoId)
        .maybeSingle();
      const priceCents = Number((row as { price_cents?: number | null } | null)?.price_cents ?? 0);
      const isPaid = Boolean((row as { is_paid?: boolean | null } | null)?.is_paid);
      if (error || !row) return fail("This video is no longer available");
      if (!isPaid || priceCents <= 0) return fail("This video is free");
      return createStripePaymentIntent({
        amountCents: priceCents,
        description: `Coolerup paid video (${data.kind})`,
        purpose: "video",
        userId,
        metadata: { videoId: data.videoId, kind: data.kind },
        idempotencyKey: `video:${userId}:${data.videoId}:${Math.floor(Date.now() / 60000)}`,
      });
    }

    return fail("Unknown purchase");
  });

export type StripeSetupResult =
  | { ok: true; clientSecret: string; setupIntentId: string }
  | { ok: false; configured: boolean; message: string };

/** Saves a card for the free trial without charging anything. */
export const createStripeTrialSetup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { planId: string }) => {
    if (!d?.planId || typeof d.planId !== "string") throw new Error("Unknown plan");
    return d;
  })
  .handler(async ({ data, context }): Promise<StripeSetupResult> => {
    const plan = planById(data.planId);
    if (!plan) return { ok: false, configured: stripeServerConfigured(), message: "Unknown plan" };
    return createStripeSetupIntent({
      userId: context.userId,
      purpose: "trial",
      metadata: { planId: plan.id },
    });
  });

/** Reports whether card payments are live, for the checkout UI. */
export const stripePaymentStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    const status = stripeStatus();
    return {
      configured: status.configured,
      live: status.live,
      missing: status.missing,
    };
  });

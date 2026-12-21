import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { planById } from "@/lib/plans";
import {
  applyWeekendSubscriptionDiscount,
  regularSubscriptionPriceCents,
  subscriptionBilling,
  subscriptionExpiresAt,
} from "@/lib/subscriptionBilling";
import { packById } from "@/lib/coins";
import { giftCardById, giftCardPriceCents, type GiftCardOrder } from "@/lib/giftcards";
import {
  isSubscriptionGiftMonths,
  subscriptionGiftCardByPlanId,
  subscriptionGiftDurationLabel,
  subscriptionGiftPriceCents,
  type SubscriptionGiftPlanId,
} from "@/lib/subscriptionGiftCards";
import { persistServerAppSubscription } from "@/lib/appSubscription.server";
import { generateCoolerupGiftCode } from "@/lib/subscriptionGiftCards.functions";
import { TRIAL_MS } from "@/lib/trial";
import {
  PAYMENT_FAILED_MESSAGE,
  stripeServerConfigured,
  verifyStripeIntentForUser,
  verifyStripeSetup,
} from "@/lib/stripe.server";

/**
 * Fulfilment for Stripe card payments.
 *
 * The browser only ever hands back a PaymentIntent id. Everything that grants
 * value happens here, after Stripe itself confirms the charge:
 *
 *   1. `verifyStripeIntentForUser` retrieves the intent and proves it belongs
 *      to this user and really captured money.
 *   2. The price is resolved again from the server catalogue and compared with
 *      the amount Stripe actually captured, so a stale or edited intent can
 *      never buy something it did not pay for.
 *   3. Only then is the entitlement written.
 *
 * A PaymentIntent can be spent once: `verifyStripeIntentForUser` refuses a
 * second confirmation of the same id.
 */

export type StripePurchaseKind =
  "plan" | "coins" | "giftcard" | "subscription_gift" | "membership" | "video";

export type StripePurchaseResult =
  | {
      ok: true;
      kind: StripePurchaseKind;
      message: string;
      order?: GiftCardOrder;
      coins?: number;
      balance?: number;
      expiresAt?: string;
      billing?: "monthly" | "yearly";
      card?: { last4: string; brand: string; expMonth: number; expYear: number };
      purchaseId?: string;
      alreadyOwned?: boolean;
    }
  | {
      ok: false;
      configured: boolean;
      pending?: boolean;
      message: string;
    };

function fail(message: string): StripePurchaseResult {
  return { ok: false, configured: stripeServerConfigured(), message };
}

type AdminFilter = {
  eq: (col: string, val: unknown) => AdminFilter;
  maybeSingle: () => Promise<{ data: Record<string, unknown> | null; error: unknown }>;
};

type AdminClient = {
  from: (table: string) => {
    insert: (values: Record<string, unknown>) => {
      select: (cols: string) => {
        single: () => Promise<{ data: Record<string, unknown> | null; error: unknown }>;
      };
    };
    select: (cols: string) => AdminFilter;
    upsert: (
      values: Record<string, unknown>,
      options?: { onConflict?: string },
    ) => Promise<{ error: { message?: string } | null }>;
    update: (values: Record<string, unknown>) => {
      eq: (col: string, val: unknown) => Promise<{ error: { message?: string } | null }>;
    };
  };
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message?: string } | null }>;
};

async function adminClient(fallbackClient?: unknown): Promise<AdminClient> {
  const { hasServerSupabase, supabaseAdmin } =
    await import("@/integrations/supabase/client.server");
  return (hasServerSupabase() || !fallbackClient
    ? supabaseAdmin
    : fallbackClient) as unknown as AdminClient;
}

function toOrder(row: Record<string, unknown>): GiftCardOrder {
  return {
    id: String(row["id"]),
    card_id: String(row["card_id"]),
    card_name: String(row["card_name"]),
    amount_cents: Number(row["amount_cents"]),
    recipient_email: String(row["recipient_email"]),
    status: String(row["status"]) as GiftCardOrder["status"],
    code: (row["code"] as string | null) ?? null,
    redemption_url: (row["redemption_url"] as string | null) ?? null,
    created_at: String(row["created_at"]),
  };
}

/** Confirms a card payment and grants exactly what was paid for. */
export const confirmStripePurchase = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { paymentIntentId: string }) => {
    if (!d?.paymentIntentId || typeof d.paymentIntentId !== "string") {
      throw new Error("Missing payment");
    }
    return d;
  })
  .handler(async ({ data, context }): Promise<StripePurchaseResult> => {
    const verified = await verifyStripeIntentForUser({
      paymentIntentId: data.paymentIntentId,
      userId: context.userId,
    });
    if (!verified.ok) {
      return {
        ok: false,
        configured: verified.configured,
        ...(verified.pending ? { pending: true } : {}),
        message: verified.message,
      };
    }

    const meta = verified.metadata;
    const purpose = meta["purpose"];

    try {
      if (purpose === "plan") {
        const planId = meta["planId"] ?? "";
        const plan = planById(planId);
        const billing = subscriptionBilling(meta["billing"]);
        const regular = regularSubscriptionPriceCents(planId, billing);
        const expected =
          regular === null
            ? null
            : meta["weekendSale"] === "true"
              ? applyWeekendSubscriptionDiscount(regular)
              : regular;
        if (!plan || expected == null || expected <= 0 || expected !== verified.amountCents) {
          return fail(PAYMENT_FAILED_MESSAGE);
        }

        const expiresAt = subscriptionExpiresAt(billing);
        await persistServerAppSubscription({
          userId: context.userId,
          planId: plan.id,
          planName: plan.label,
          status: "active",
          expiresAt,
          source: "stripe",
          billing,
          ...(billing === "yearly" ? { autoRenew: false } : {}),
          client: context.supabase,
        });
        return {
          ok: true,
          kind: "plan",
          message: `${plan.label} unlocked`,
          expiresAt,
          billing,
          card: verified.card,
        };
      }

      if (purpose === "coins") {
        const pack = packById(meta["packId"] ?? "");
        if (!pack || pack.cents !== verified.amountCents) return fail(PAYMENT_FAILED_MESSAGE);

        const admin = await adminClient(context.supabase);
        const { data: wallet } = await admin
          .from("user_coins")
          .select("balance")
          .eq("user_id", context.userId)
          .maybeSingle();
        const balance = Number(wallet?.["balance"] ?? 0) + pack.coins;
        const { error } = await admin
          .from("user_coins")
          .upsert(
            { user_id: context.userId, balance, updated_at: new Date().toISOString() },
            { onConflict: "user_id" },
          );
        if (error) return fail(PAYMENT_FAILED_MESSAGE);
        return {
          ok: true,
          kind: "coins",
          message: `${pack.coins.toLocaleString()} coins added`,
          coins: pack.coins,
          balance,
        };
      }

      if (purpose === "giftcard") {
        const cardId = meta["cardId"] ?? "";
        const amount = Number(meta["amount"] ?? 0);
        const card = giftCardById(cardId);
        const expected = giftCardPriceCents(cardId, amount);
        if (!card || expected == null || expected !== verified.amountCents) {
          return fail(PAYMENT_FAILED_MESSAGE);
        }
        const email = String(meta["recipientEmail"] ?? "")
          .trim()
          .toLowerCase();
        if (!email) return fail(PAYMENT_FAILED_MESSAGE);

        const admin = await adminClient(context.supabase);
        const { data: inserted, error } = await admin
          .from("gift_card_orders")
          .insert({
            user_id: context.userId,
            card_id: card.id,
            card_name: card.name,
            amount_cents: expected,
            recipient_email: email,
            status: "pending",
            payment_intent_id: verified.intentId,
          })
          .select("*")
          .single();
        if (error || !inserted) return fail(PAYMENT_FAILED_MESSAGE);

        return {
          ok: true,
          kind: "giftcard",
          message: "Gift card ordered",
          order: toOrder(inserted),
        };
      }

      if (purpose === "subscription_gift") {
        const planId = meta["planId"] ?? "";
        const rawMonths = Number(meta["months"] ?? 0);
        if (!isSubscriptionGiftMonths(rawMonths)) return fail(PAYMENT_FAILED_MESSAGE);
        const months = rawMonths;
        const card = subscriptionGiftCardByPlanId(planId);
        const expected = subscriptionGiftPriceCents(planId, months);
        if (!card || expected == null || expected !== verified.amountCents) {
          return fail(PAYMENT_FAILED_MESSAGE);
        }
        const email = String(meta["recipientEmail"] ?? "")
          .trim()
          .toLowerCase();
        if (!email) return fail(PAYMENT_FAILED_MESSAGE);

        const cardLabel = `${card.name} Code (${subscriptionGiftDurationLabel(months)})`;
        const code = generateCoolerupGiftCode(planId as SubscriptionGiftPlanId);
        const admin = await adminClient(context.supabase);
        const { data: inserted, error } = await admin
          .from("gift_card_orders")
          .insert({
            user_id: context.userId,
            card_id: card.id,
            card_name: cardLabel,
            amount_cents: expected,
            recipient_email: email,
            status: "delivered",
            code,
            payment_intent_id: verified.intentId,
          })
          .select("*")
          .single();
        if (error || !inserted) return fail(PAYMENT_FAILED_MESSAGE);

        return {
          ok: true,
          kind: "subscription_gift",
          message: "Gift code created",
          order: toOrder(inserted),
        };
      }

      if (purpose === "membership") {
        const creatorId = meta["creatorId"] ?? "";
        if (!creatorId) return fail(PAYMENT_FAILED_MESSAGE);

        const { data: offer, error } = await context.supabase
          .from("creator_subscription_settings")
          .select("enabled, monthly_price_cents")
          .eq("creator_id", creatorId)
          .maybeSingle();
        const priceCents = Number(
          (offer as { monthly_price_cents?: number | null } | null)?.monthly_price_cents ?? 0,
        );
        if (error || !offer?.enabled || priceCents <= 0) return fail(PAYMENT_FAILED_MESSAGE);
        if (priceCents !== verified.amountCents) return fail(PAYMENT_FAILED_MESSAGE);

        const admin = await adminClient(context.supabase);
        const paidUntil = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
        const { data: existing } = await admin
          .from("creator_memberships")
          .select("id")
          .eq("creator_id", creatorId)
          .eq("subscriber_id", context.userId)
          .maybeSingle();

        const row = {
          creator_id: creatorId,
          subscriber_id: context.userId,
          status: "active",
          environment: "live",
          paid_until: paidUntil,
          cancel_at_period_end: false,
          stripe_customer_id: "",
          stripe_subscription_id: verified.intentId,
          updated_at: new Date().toISOString(),
        };

        const write = existing?.["id"]
          ? await admin.from("creator_memberships").update(row).eq("id", existing["id"])
          : await admin.from("creator_memberships").insert(row).select("id").single();
        if (write.error) return fail(PAYMENT_FAILED_MESSAGE);

        return { ok: true, kind: "membership", message: "Membership active" };
      }

      if (purpose === "video") {
        const videoId = meta["videoId"] ?? "";
        const kind = meta["kind"] === "full" ? "full" : "short";
        if (!videoId) return fail(PAYMENT_FAILED_MESSAGE);

        const table = kind === "full" ? "full_videos" : "videos";
        const { data: row, error: readError } = await context.supabase
          .from(table)
          .select("is_paid, price_cents")
          .eq("id", videoId)
          .maybeSingle();
        const priceCents = Number(
          (row as { price_cents?: number | null } | null)?.price_cents ?? 0,
        );
        const isPaid = Boolean((row as { is_paid?: boolean | null } | null)?.is_paid);
        if (readError || !row || !isPaid || priceCents <= 0) return fail(PAYMENT_FAILED_MESSAGE);
        if (priceCents !== verified.amountCents) return fail(PAYMENT_FAILED_MESSAGE);

        const admin = await adminClient(context.supabase);
        const { data: granted, error: grantError } = await admin.rpc("grant_paid_video_purchase", {
          p_buyer: context.userId,
          p_video_id: videoId,
          p_kind: kind,
          p_payment_ref: verified.intentId,
        });
        if (grantError) return fail(PAYMENT_FAILED_MESSAGE);

        const record = (Array.isArray(granted) ? granted[0] : granted) as Record<
          string,
          unknown
        > | null;
        if (!record || record["ok"] !== true) return fail(PAYMENT_FAILED_MESSAGE);

        return {
          ok: true,
          kind: "video",
          message: "Unlocked",
          purchaseId: String(record["purchaseId"] ?? verified.intentId),
          alreadyOwned: Boolean(record["alreadyOwned"]),
        };
      }

      return fail("Unknown purchase");
    } catch {
      return fail(PAYMENT_FAILED_MESSAGE);
    }
  });

export type StripeTrialResult =
  | { ok: true; planId: string; startedAt: string; endsAt: string }
  | { ok: false; configured: boolean; message: string };

/**
 * Confirms a SetupIntent saved a real card, then starts the free trial.
 * No money moves, but the card is verified by Stripe first.
 */
export const confirmStripeTrialSetup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { setupIntentId: string; planId: string }) => {
    if (!d?.setupIntentId || typeof d.setupIntentId !== "string") {
      throw new Error("Missing card");
    }
    if (!d?.planId || typeof d.planId !== "string") throw new Error("Unknown plan");
    return d;
  })
  .handler(async ({ data, context }): Promise<StripeTrialResult> => {
    const plan = planById(data.planId);
    if (!plan) return { ok: false, configured: false, message: "Unknown plan" };

    const verified = await verifyStripeSetup({
      setupIntentId: data.setupIntentId,
      purpose: "trial",
      userId: context.userId,
    });
    if (!verified.ok) {
      return { ok: false, configured: verified.configured, message: verified.message };
    }

    try {
      const admin = await adminClient(context.supabase);
      const startedAt = new Date();
      const endsAt = new Date(startedAt.getTime() + TRIAL_MS).toISOString();

      const { data: existing } = await admin
        .from("subscription_trials")
        .select("plan_id, started_at, expires_at")
        .eq("user_id", context.userId)
        .eq("plan_id", plan.id)
        .maybeSingle();

      if (existing) {
        return {
          ok: true,
          planId: String(existing["plan_id"]),
          startedAt: String(existing["started_at"]),
          endsAt: String(existing["expires_at"]),
        };
      }

      const { error } = await admin
        .from("subscription_trials")
        .insert({
          user_id: context.userId,
          plan_id: plan.id,
          started_at: startedAt.toISOString(),
          expires_at: endsAt,
        })
        .select("plan_id")
        .single();
      if (error) return { ok: false, configured: true, message: PAYMENT_FAILED_MESSAGE };

      return {
        ok: true,
        planId: plan.id,
        startedAt: startedAt.toISOString(),
        endsAt,
      };
    } catch {
      return { ok: false, configured: true, message: PAYMENT_FAILED_MESSAGE };
    }
  });

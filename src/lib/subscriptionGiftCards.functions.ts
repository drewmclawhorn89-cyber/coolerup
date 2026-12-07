import { STRIPE_API_VERSION } from "@/lib/stripeApiVersion";
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isEmail, type GiftCardOrder, type GiftCardOrderStatus } from "@/lib/giftcards";
import {
  isSubscriptionGiftMonths,
  subscriptionGiftCardByPlanId,
  subscriptionGiftDurationLabel,
  subscriptionGiftPriceCents,
  type SubscriptionGiftCard,
  type SubscriptionGiftMonths,
  type SubscriptionGiftPlanId,
} from "@/lib/subscriptionGiftCards";

/**
 * Server-side purchase & code-minting for Coolerup Subscription Gift Cards.
 *
 * Security invariants:
 *   1. Price is always computed server-side from `subscriptionGiftPriceCents(planId, months)`.
 *   2. A single-use row in `public.subscription_codes` is ONLY inserted after
 *      Stripe confirms payment (`payment_status === "paid"` on Checkout Session
 *      or `status === "succeeded"` on PaymentIntent) and the charged amount
 *      matches the server price.
 *   3. Minting is idempotent per Stripe session / payment intent so refreshing
 *      the return URL never creates duplicate codes.
 */

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32 chars -> zero modulo bias with byte & 31

export function subscriptionGiftStripeConfigured(): boolean {
  const direct = process.env["STRIPE_SECRET_KEY"]?.trim();
  const hasDirect = Boolean(direct && direct.startsWith("sk_"));
  const hasGateway = Boolean(
    process.env["LOVABLE_API_KEY"]?.trim() &&
      (process.env["STRIPE_LIVE_API_KEY"]?.trim() || process.env["STRIPE_SANDBOX_API_KEY"]?.trim()),
  );
  return hasDirect || hasGateway;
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

type CardSummary = { last4: string; brand: string; expMonth: number; expYear: number };

function cardSummary(pm: Record<string, unknown>): CardSummary {
  const card = (pm["card"] as Record<string, unknown> | undefined) ?? {};
  return {
    last4: String(card["last4"] ?? "0000"),
    brand: String(card["brand"] ?? "card").toUpperCase(),
    expMonth: Number(card["exp_month"] ?? 0) || 0,
    expYear: Number(card["exp_year"] ?? 0) || 0,
  };
}

/**
 * Inserts a single-use code into `public.subscription_codes` and records the
 * delivered order in `public.gift_card_orders`.
 *
 * Idempotent: if an order already exists for the same Stripe checkout session
 * (`providerOrderId`) or `paymentIntentId`, returns that existing order without
 * minting a second code.
 */
async function mintPaidSubscriptionGiftCode(input: {
  userId: string;
  card: SubscriptionGiftCard;
  months: SubscriptionGiftMonths;
  amountCents: number;
  recipientEmail: string;
  paymentIntentId: string | null;
  providerOrderId: string | null;
}): Promise<GiftCardOrder> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

  // 1. Idempotency check by Stripe Checkout Session ID or PaymentIntent ID.
  if (input.providerOrderId) {
    const { data: existingBySession } = await supabaseAdmin
      .from("gift_card_orders")
      .select("*")
      .eq("user_id", input.userId)
      .eq("provider_order_id", input.providerOrderId)
      .maybeSingle();
    if (existingBySession && existingBySession.code) {
      return toOrder(existingBySession as unknown as Record<string, unknown>);
    }
  }
  if (input.paymentIntentId) {
    const { data: existingByIntent } = await supabaseAdmin
      .from("gift_card_orders")
      .select("*")
      .eq("user_id", input.userId)
      .eq("payment_intent_id", input.paymentIntentId)
      .maybeSingle();
    if (existingByIntent && existingByIntent.code) {
      return toOrder(existingByIntent as unknown as Record<string, unknown>);
    }
  }

  // 2. Mint a unique, single-use code in `public.subscription_codes`.
  let mintedCode: string | null = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = generateCoolerupGiftCode(input.card.planId);
    const { error: codeErr } = await supabaseAdmin.from("subscription_codes").insert({
      code: candidate,
      plan: input.card.codePlan,
      months: input.months,
      max_uses: 1,
      uses_count: 0,
      active: true,
      created_by: `shop:${input.userId}`,
    });
    if (!codeErr) {
      mintedCode = candidate;
      break;
    }
    // Retry only on unique-key conflict (23505); fail fast on other DB errors.
    if (codeErr.code !== "23505") {
      throw new Error(`Could not generate subscription code: ${codeErr.message}`);
    }
  }

  if (!mintedCode) {
    throw new Error("Could not generate a unique subscription code. Please contact support.");
  }

  // 3. Persist the delivered order in `public.gift_card_orders`.
  const cardLabel = `${input.card.name} Code (${subscriptionGiftDurationLabel(input.months)})`;
  const { data: inserted, error: orderErr } = await supabaseAdmin
    .from("gift_card_orders")
    .insert({
      user_id: input.userId,
      card_id: input.card.id,
      card_name: cardLabel,
      amount_cents: input.amountCents,
      recipient_email: input.recipientEmail,
      status: "delivered",
      code: mintedCode,
      redemption_url: "/redeem",
      payment_intent_id: input.paymentIntentId,
      provider_order_id: input.providerOrderId,
    })
    .select("*")
    .single();

  if (orderErr || !inserted) {
    // Deactivate the orphan code if saving the order somehow failed so we don't leak it.
    await supabaseAdmin
      .from("subscription_codes")
      .update({ active: false })
      .eq("code", mintedCode);
    throw new Error("Payment succeeded, but saving the gift card order failed. Contact support.");
  }

  return toOrder(inserted as unknown as Record<string, unknown>);
}

export const subscriptionGiftCheckoutStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    return { stripeConfigured: subscriptionGiftStripeConfigured() };
  });

export type ReserveSubGiftOrderResult =
  | { ok: true; order: GiftCardOrder; venmoUrl: string; recipient: string }
  | { ok: false; message: string };

/**
 * Reserves a Coolerup subscription gift card order (paid via Venmo) without
 * Stripe. Price is always computed server-side from the catalog and the order
 * is stored in `public.gift_card_orders` as `pending` until confirmed.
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

    const { DEFAULT_VENMO_RECIPIENT, normalizeVenmoHandle, amountString } = await import(
      "@/lib/venmo"
    );
    const recipient =
      normalizeVenmoHandle(process.env["VENMO_RECIPIENT"]) ?? DEFAULT_VENMO_RECIPIENT;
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

export type CreateSubGiftCheckoutResult =
  | { ok: true; url: string; sessionId: string }
  | { ok: false; configured: boolean; message: string };

/**
 * Starts a one-time hosted Stripe Checkout Session for a Coolerup subscription
 * gift card code (Plus / Pro / VIP for 1, 3, or 12 months).
 */
export const createSubscriptionGiftCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (d: { planId: string; months: number; recipientEmail: string; returnPath?: string }) => {
      if (!d?.planId || typeof d.planId !== "string") throw new Error("Choose a Coolerup plan");
      if (!isSubscriptionGiftMonths(d?.months)) throw new Error("Choose 1, 3, or 12 months");
      if (!d?.recipientEmail || !isEmail(d.recipientEmail)) {
        throw new Error("Enter a valid email address");
      }
      return d;
    },
  )
  .handler(async ({ data, context }): Promise<CreateSubGiftCheckoutResult> => {
    const card = subscriptionGiftCardByPlanId(data.planId);
    const amountCents = subscriptionGiftPriceCents(data.planId, data.months);
    if (!card || !isSubscriptionGiftMonths(data.months) || amountCents == null) {
      return {
        ok: false,
        configured: subscriptionGiftStripeConfigured(),
        message: "That Coolerup gift card option isn't available.",
      };
    }

    if (!subscriptionGiftStripeConfigured()) {
      return {
        ok: false,
        configured: false,
        message: "Card payments aren't enabled on this deployment yet.",
      };
    }

    const recipientEmail = data.recipientEmail.trim().toLowerCase();
    const durationLabel = subscriptionGiftDurationLabel(data.months);

    try {
      const origin = resolveAppOrigin();
      const cleanPath = sanitizeReturnPath(data.returnPath);
      const separator = cleanPath.includes("?") ? "&" : "?";
      const successUrl = `${origin}${cleanPath}${separator}sub_gift_session={CHECKOUT_SESSION_ID}`;
      const cancelUrl = `${origin}${cleanPath}${separator}sub_gift_canceled=1`;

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
        "line_items[0][price_data][unit_amount]": String(amountCents),
        "line_items[0][price_data][product_data][name]": `${card.name} Gift Card (${durationLabel})`,
        "line_items[0][price_data][product_data][description]": `Single-use Coolerup ${card.shortLabel} subscription code for ${durationLabel.toLowerCase()} (redeemable on any account, no auto-renew).`,
        "metadata[kind]": "subscription_gift_card",
        "metadata[userId]": context.userId,
        "metadata[planId]": card.planId,
        "metadata[months]": String(data.months),
        "metadata[recipientEmail]": recipientEmail,
      };
      if (user?.email) {
        params["customer_email"] = user.email;
      } else {
        params["customer_email"] = recipientEmail;
      }

      const session = await stripe("checkout/sessions", params);
      const url = typeof session["url"] === "string" ? session["url"] : "";
      const sessionId = typeof session["id"] === "string" ? session["id"] : "";
      if (!url || !sessionId) {
        return {
          ok: false,
          configured: true,
          message: "Stripe Checkout is unavailable right now.",
        };
      }
      return { ok: true, url, sessionId };
    } catch (err) {
      return {
        ok: false,
        configured: true,
        message: err instanceof Error ? err.message : "Could not start checkout",
      };
    }
  });

export type ConfirmSubGiftCheckoutResult =
  | { ok: true; status: "delivered"; order: GiftCardOrder }
  | { ok: true; status: "pending" }
  | { ok: false; message: string };

/**
 * Verifies a completed Stripe Checkout Session for a Coolerup subscription gift
 * card and mints the single-use subscription code (idempotently).
 */
export const confirmSubscriptionGiftCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { sessionId: string }) => {
    if (!d?.sessionId || !/^cs_[A-Za-z0-9_]+$/.test(d.sessionId)) {
      throw new Error("Invalid checkout session");
    }
    return d;
  })
  .handler(async ({ data, context }): Promise<ConfirmSubGiftCheckoutResult> => {
    if (!subscriptionGiftStripeConfigured()) {
      return { ok: false, message: "Stripe is not configured" };
    }

    try {
      const session = await stripe(`checkout/sessions/${data.sessionId}`, {}, "GET");
      const meta = (session["metadata"] as Record<string, unknown> | undefined) ?? {};
      if (meta["kind"] !== "subscription_gift_card" || meta["userId"] !== context.userId) {
        return { ok: false, message: "This gift card payment does not belong to your account." };
      }

      const planId = String(meta["planId"] ?? "");
      const monthsNum = Number(meta["months"] ?? 0);
      const card = subscriptionGiftCardByPlanId(planId);
      if (!card || !isSubscriptionGiftMonths(monthsNum)) {
        return { ok: false, message: "Unknown subscription gift card option." };
      }
      const expectedCents = subscriptionGiftPriceCents(card.planId, monthsNum);
      if (expectedCents == null) {
        return { ok: false, message: "Unknown subscription gift card price." };
      }

      const status = String(session["status"] ?? "");
      const paymentStatus = String(session["payment_status"] ?? "");
      const amountTotal = Number(session["amount_total"] ?? 0);
      if (status !== "complete" || paymentStatus !== "paid") {
        return { ok: true, status: "pending" };
      }
      if (!Number.isFinite(amountTotal) || amountTotal < expectedCents) {
        return { ok: false, message: "Payment amount did not match the gift card price." };
      }

      const rawIntent = session["payment_intent"];
      const paymentIntentId = typeof rawIntent === "string" ? rawIntent : null;
      const recipientEmail =
        typeof meta["recipientEmail"] === "string" && isEmail(meta["recipientEmail"])
          ? meta["recipientEmail"].trim().toLowerCase()
          : typeof session["customer_email"] === "string" && isEmail(session["customer_email"])
            ? session["customer_email"].trim().toLowerCase()
            : "buyer@coolerup.app";

      const order = await mintPaidSubscriptionGiftCode({
        userId: context.userId,
        card,
        months: monthsNum,
        amountCents: expectedCents,
        recipientEmail,
        paymentIntentId,
        providerOrderId: data.sessionId,
      });

      return { ok: true, status: "delivered", order };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : "Could not confirm your gift card purchase.",
      };
    }
  });

export type GooglePaySubGiftResult =
  | { ok: true; order: GiftCardOrder; card: CardSummary }
  | {
      ok: false;
      configured: boolean;
      message: string;
      requiresAction?: boolean;
      clientSecret?: string;
      paymentIntentId?: string;
    };

const EMPTY_SUB_CARD: CardSummary = { last4: "0000", brand: "CARD", expMonth: 0, expYear: 0 };

/**
 * Purchases a Coolerup subscription gift card code with Card or Google Wallet.
 * Charges the server-computed price via Stripe PaymentIntent and mints the
 * single-use code ONLY after Stripe returns `status === "succeeded"`.
 * Supports 3D Secure re-confirmation via verified `paymentIntentId`.
 */
export const purchaseSubscriptionGiftWithGooglePay = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (d: {
      planId: string;
      months: number;
      recipientEmail: string;
      paymentToken?: string;
      paymentIntentId?: string;
    }) => {
      if (!d?.planId || typeof d.planId !== "string") throw new Error("Choose a Coolerup plan");
      if (!isSubscriptionGiftMonths(d?.months)) throw new Error("Choose 1, 3, or 12 months");
      if (!d?.recipientEmail || !isEmail(d.recipientEmail)) {
        throw new Error("Enter a valid email address");
      }
      const hasToken = typeof d.paymentToken === "string" && d.paymentToken.length > 0;
      const hasIntent =
        typeof d.paymentIntentId === "string" && /^pi_[A-Za-z0-9_]+$/.test(d.paymentIntentId);
      if (!hasToken && !hasIntent) {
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
        configured: subscriptionGiftStripeConfigured(),
        message: "That Coolerup gift card option isn't available.",
      };
    }

    if (!subscriptionGiftStripeConfigured()) {
      return {
        ok: false,
        configured: false,
        message: "Card & Google Wallet payments aren't enabled on this deployment yet.",
      };
    }

    const recipientEmail = data.recipientEmail.trim().toLowerCase();
    const durationLabel = subscriptionGiftDurationLabel(data.months);

    try {
      let intent: Record<string, unknown>;
      let summary = EMPTY_SUB_CARD;

      if (data.paymentIntentId) {
        intent = await stripe(
          `payment_intents/${encodeURIComponent(data.paymentIntentId)}`,
          {},
          "GET",
        );
        const meta = (intent["metadata"] as Record<string, unknown> | undefined) ?? {};
        if (
          meta["kind"] !== "subscription_gift_card" ||
          meta["user_id"] !== context.userId ||
          meta["plan_id"] !== card.planId ||
          Number(meta["months"] ?? 0) !== data.months
        ) {
          return {
            ok: false,
            configured: true,
            message: "That payment does not match this subscription gift card.",
          };
        }
        const paidAmount = Number(intent["amount_received"] ?? intent["amount"] ?? 0);
        if (String(intent["currency"] ?? "").toLowerCase() !== "usd" || paidAmount < amountCents) {
          return {
            ok: false,
            configured: true,
            message: "Payment amount did not match the gift card price.",
          };
        }
        if (typeof intent["payment_method"] === "string" && intent["payment_method"].startsWith("pm_")) {
          const pm = await stripe(`payment_methods/${intent["payment_method"]}`, {}, "GET").catch(
            () => null,
          );
          if (pm) summary = cardSummary(pm);
        }
      } else {
        const pm = await paymentMethodFromToken(data.paymentToken!);
        const pmId = String(pm["id"]);
        summary = cardSummary(pm);

        intent = await stripe("payment_intents", {
          amount: String(amountCents),
          currency: "usd",
          payment_method: pmId,
          confirm: "true",
          description: `${card.name} Gift Card (${durationLabel})`,
          "automatic_payment_methods[enabled]": "false",
          "payment_method_types[0]": "card",
          "metadata[kind]": "subscription_gift_card",
          "metadata[plan_id]": card.planId,
          "metadata[months]": String(data.months),
          "metadata[user_id]": context.userId,
          "metadata[recipient_email]": recipientEmail,
        });
      }

      const status = String(intent["status"]);
      if (status === "requires_action" && typeof intent["client_secret"] === "string") {
        return {
          ok: false,
          configured: true,
          requiresAction: true,
          clientSecret: intent["client_secret"],
          paymentIntentId: String(intent["id"]),
          message: "Complete bank verification to receive your Coolerup code.",
        };
      }
      if (status === "processing") {
        return {
          ok: false,
          configured: true,
          message:
            "Your payment is still processing. Your Coolerup code will be issued only once payment clears.",
        };
      }
      if (status !== "succeeded") {
        const lastError = intent["last_payment_error"] as Record<string, unknown> | undefined;
        return {
          ok: false,
          configured: true,
          message: String(lastError?.["message"] ?? `Payment ${status}`),
        };
      }

      const order = await mintPaidSubscriptionGiftCode({
        userId: context.userId,
        card,
        months: data.months,
        amountCents,
        recipientEmail,
        paymentIntentId: String(intent["id"]),
        providerOrderId: null,
      });

      return { ok: true, order, card: summary };
    } catch (err) {
      return {
        ok: false,
        configured: true,
        message: err instanceof Error ? err.message : "Payment failed",
      };
    }
  });

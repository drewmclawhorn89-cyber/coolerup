import { STRIPE_API_VERSION } from "@/lib/stripeApiVersion";
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { planById, planPriceCents } from "@/lib/plans";

/**
 * Server-side payment handling.
 *
 * The client never sends a price — it sends a plan id and either a gateway
 * payment token (Google Pay) or requests a hosted Stripe Checkout session.
 * The server looks the price up itself, verifies the payment with Stripe,
 * and persists the subscription to `public.user_subscriptions` using the
 * service role so a tampered client cannot unlock a plan for free.
 */

/** True when real or sandbox Stripe charges are possible. */
export function stripeConfigured(): boolean {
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
  if (!raw || typeof raw !== "string") return "/settings?subscriptions=1";
  if (!raw.startsWith("/") || raw.startsWith("//")) return "/settings?subscriptions=1";
  return raw;
}

function addOneMonthIso(from = new Date()): string {
  const d = new Date(from);
  d.setMonth(d.getMonth() + 1);
  return d.toISOString();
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

/** Turns a Google Pay gateway token into a Stripe PaymentMethod. */
async function paymentMethodFromToken(token: string): Promise<Record<string, unknown>> {
  if (!/^(tok|pm)_[A-Za-z0-9_]+$/.test(token)) {
    throw new Error("That Google Pay token is not a Stripe token");
  }
  if (token.startsWith("pm_")) {
    return stripe(`payment_methods/${token}`, {}, "GET");
  }
  return stripe("payment_methods", { type: "card", "card[token]": token });
}

export type ChargeResult =
  | {
      ok: true;
      configured: true;
      status: "succeeded" | "processing";
      paymentIntentId: string;
      amountCents: number;
      expiresAt: string;
      card: CardSummary;
    }
  | {
      ok: false;
      configured: boolean;
      message: string;
      requiresAction?: boolean;
      clientSecret?: string;
      paymentIntentId?: string;
    };

/**
 * Charges the plan price immediately ("Pay now" with Card or Google Wallet)
 * and persists the verified active subscription row to the user's account.
 * Also confirms a previously challenged `paymentIntentId` after 3D Secure.
 */
export const chargePlanWithGooglePay = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { planId: string; paymentToken?: string; paymentIntentId?: string }) => {
    if (!d?.planId || typeof d.planId !== "string") throw new Error("Unknown plan");
    const hasToken = typeof d.paymentToken === "string" && d.paymentToken.length > 0;
    const hasIntent =
      typeof d.paymentIntentId === "string" && /^pi_[A-Za-z0-9_]+$/.test(d.paymentIntentId);
    if (!hasToken && !hasIntent) {
      throw new Error("Missing payment token");
    }
    return d;
  })
  .handler(async ({ data, context }): Promise<ChargeResult> => {
    const plan = planById(data.planId);
    const amountCents = planPriceCents(data.planId);
    if (!plan || amountCents == null) {
      return { ok: false, configured: stripeConfigured(), message: "Unknown plan" };
    }

    if (!stripeConfigured()) {
      return {
        ok: false,
        configured: false,
        message: "Card & Google Wallet payments aren't set up yet — pay with Venmo instead.",
      };
    }

    try {
      let intent: Record<string, unknown>;
      let summary = EMPTY_CARD;

      if (data.paymentIntentId) {
        intent = await stripe(
          `payment_intents/${encodeURIComponent(data.paymentIntentId)}`,
          {},
          "GET",
        );
        const meta = (intent["metadata"] as Record<string, unknown> | undefined) ?? {};
        if (meta["user_id"] !== context.userId || meta["plan_id"] !== plan.id) {
          return {
            ok: false,
            configured: true,
            message: "That payment does not belong to this plan purchase.",
          };
        }
        const paidAmount = Number(intent["amount_received"] ?? intent["amount"] ?? 0);
        if (String(intent["currency"] ?? "").toLowerCase() !== "usd" || paidAmount < amountCents) {
          return {
            ok: false,
            configured: true,
            message: "Payment amount did not match the plan price.",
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
          description: `Coolerup ${plan.label} (monthly)`,
          "automatic_payment_methods[enabled]": "false",
          "payment_method_types[0]": "card",
          "metadata[plan_id]": plan.id,
          "metadata[user_id]": context.userId,
          "metadata[source]": "direct_card",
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
          message: "Complete bank verification to finish your payment.",
        };
      }
      if (status !== "succeeded" && status !== "processing") {
        const lastError = intent["last_payment_error"] as Record<string, unknown> | undefined;
        return {
          ok: false,
          configured: true,
          message: String(lastError?.["message"] ?? `Payment ${status}`),
        };
      }

      const startedAt = new Date().toISOString();
      const expiresAt = addOneMonthIso(new Date(startedAt));
      const { persistServerAppSubscription } = await import("@/lib/appSubscription.server");
      await persistServerAppSubscription({
        userId: context.userId,
        planId: plan.id,
        planName: plan.label,
        status: status === "succeeded" ? "active" : "pending",
        startedAt,
        expiresAt,
        autoRenew: status === "succeeded",
        source: "payment",
      });

      return {
        ok: true,
        configured: true,
        status: status === "succeeded" ? "succeeded" : "processing",
        paymentIntentId: String(intent["id"]),
        amountCents,
        expiresAt,
        card: summary,
      };
    } catch (err) {
      return {
        ok: false,
        configured: true,
        message: err instanceof Error ? err.message : "Payment failed",
      };
    }
  });

export type AppCheckoutResult =
  | { ok: true; url: string; sessionId: string }
  | { ok: false; configured: boolean; message: string };

/**
 * Starts a hosted Stripe Checkout Session for an app subscription plan
 * (Plus / Pro / VIP), using the server-side catalogue price.
 */
export const createAppSubscriptionCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { planId: string; returnPath?: string }) => {
    if (!d?.planId || typeof d.planId !== "string") throw new Error("Unknown plan");
    return d;
  })
  .handler(async ({ data, context }): Promise<AppCheckoutResult> => {
    const plan = planById(data.planId);
    const amountCents = planPriceCents(data.planId);
    if (!plan || amountCents == null || plan.id === "all") {
      return { ok: false, configured: stripeConfigured(), message: "Unknown plan" };
    }

    if (!stripeConfigured()) {
      return {
        ok: false,
        configured: false,
        message: "Card payments aren't set up yet — pay with Venmo or redeem a code instead.",
      };
    }

    try {
      const origin = resolveAppOrigin();
      const cleanPath = sanitizeReturnPath(data.returnPath);
      const separator = cleanPath.includes("?") ? "&" : "?";
      const successUrl = `${origin}${cleanPath}${separator}app_sub_session={CHECKOUT_SESSION_ID}`;
      const cancelUrl = `${origin}${cleanPath}${separator}app_sub_canceled=1`;

      const {
        data: { user },
      } = await context.supabase.auth.getUser();

      const params: Record<string, string> = {
        mode: "subscription",
        "managed_payments[enabled]": "false",
        success_url: successUrl,
        cancel_url: cancelUrl,
        client_reference_id: context.userId,
        "line_items[0][quantity]": "1",
        "line_items[0][price_data][currency]": "usd",
        "line_items[0][price_data][unit_amount]": String(amountCents),
        "line_items[0][price_data][recurring][interval]": "month",
        "line_items[0][price_data][product_data][name]": `Coolerup ${plan.label}`,
        "metadata[kind]": "app_subscription",
        "metadata[userId]": context.userId,
        "metadata[planId]": plan.id,
        "subscription_data[metadata][kind]": "app_subscription",
        "subscription_data[metadata][userId]": context.userId,
        "subscription_data[metadata][planId]": plan.id,
      };
      if (user?.email) {
        params["customer_email"] = user.email;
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

export type ConfirmAppCheckoutResult =
  | { ok: true; status: "active" | "pending"; planId: string; expiresAt: string | null }
  | { ok: false; message: string };

/**
 * Verifies a completed Stripe Checkout Session for an app plan and activates the
 * user's row in `public.user_subscriptions`.
 */
export const confirmAppSubscriptionCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { sessionId: string }) => {
    if (!d?.sessionId || !/^cs_[A-Za-z0-9_]+$/.test(d.sessionId)) {
      throw new Error("Invalid checkout session");
    }
    return d;
  })
  .handler(async ({ data, context }): Promise<ConfirmAppCheckoutResult> => {
    if (!stripeConfigured()) {
      return { ok: false, message: "Stripe is not configured" };
    }

    try {
      const session = await stripe(
        `checkout/sessions/${data.sessionId}`,
        {
          "expand[0]": "subscription",
        },
        "GET",
      );

      const meta = (session["metadata"] as Record<string, unknown> | undefined) ?? {};
      if (meta["userId"] !== context.userId || meta["kind"] !== "app_subscription") {
        return { ok: false, message: "This payment does not belong to your account." };
      }

      const planId = String(meta["planId"] ?? "");
      const plan = planById(planId);
      if (!plan) return { ok: false, message: "Unknown plan" };

      const status = String(session["status"] ?? "");
      const paymentStatus = String(session["payment_status"] ?? "");
      if (
        status !== "complete" ||
        (paymentStatus !== "paid" && paymentStatus !== "no_payment_required")
      ) {
        return { ok: true, status: "pending", planId: plan.id, expiresAt: null };
      }

      const rawSub = session["subscription"];
      const subObj =
        rawSub && typeof rawSub === "object" ? (rawSub as Record<string, unknown>) : null;
      const subId =
        typeof rawSub === "string" ? rawSub : subObj ? String(subObj["id"] ?? "") : null;
      const customerId =
        typeof session["customer"] === "string" ? String(session["customer"]) : null;

      let periodEndSec: number | null = null;
      if (subObj) {
        const items = (
          subObj["items"] as { data?: Array<{ current_period_end?: number }> } | undefined
        )?.data;
        periodEndSec =
          items?.[0]?.current_period_end ??
          (typeof subObj["current_period_end"] === "number"
            ? (subObj["current_period_end"] as number)
            : null);
      }
      const expiresAt = periodEndSec
        ? new Date(periodEndSec * 1000).toISOString()
        : addOneMonthIso();

      const { persistServerAppSubscription } = await import("@/lib/appSubscription.server");
      await persistServerAppSubscription({
        userId: context.userId,
        planId: plan.id,
        planName: plan.label,
        status: "active",
        startedAt: new Date().toISOString(),
        expiresAt,
        autoRenew: true,
        source: "payment",
        stripeSubscriptionId: subId,
        stripeCustomerId: customerId,
      });

      return { ok: true, status: "active", planId: plan.id, expiresAt };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : "Could not confirm payment",
      };
    }
  });

/** Cancels the user's app subscription on the server (and Stripe if linked). */
export const cancelAppSubscription = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d?: { planId?: string }) => d ?? {})
  .handler(async ({ data, context }): Promise<{ ok: boolean; message?: string }> => {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const admin = supabaseAdmin as unknown as {
        from: (table: string) => {
          select: (cols: string) => {
            eq: (
              col: string,
              val: unknown,
            ) => Promise<{
              data: Array<Record<string, unknown>> | null;
              error: { message?: string } | null;
            }>;
          };
          update: (values: Record<string, unknown>) => {
            eq: (
              col: string,
              val: unknown,
            ) => Promise<{ error: { message?: string } | null }> & {
              eq: (col: string, val: unknown) => Promise<{ error: { message?: string } | null }>;
            };
          };
        };
      };

      const { data: rows } = await admin
        .from("user_subscriptions")
        .select("*")
        .eq("user_id", context.userId);

      const stripeReady = stripeConfigured();
      if (stripeReady && Array.isArray(rows)) {
        for (const row of rows) {
          if (data.planId && row["plan_id"] !== data.planId) continue;
          const subId = row["stripe_subscription_id"];
          if (typeof subId === "string" && subId.startsWith("sub_")) {
            await stripe(`subscriptions/${subId}`, { cancel_at_period_end: "true" }).catch(
              () => undefined,
            );
          }
        }
      }

      const now = new Date().toISOString();
      const upd = admin
        .from("user_subscriptions")
        .update({ status: "cancelled", auto_renew: false, updated_at: now })
        .eq("user_id", context.userId);
      const { error } = data.planId ? await upd.eq("plan_id", data.planId) : await upd;
      if (error) return { ok: false, message: error.message ?? "Could not cancel subscription" };

      // Code grants and trials live outside user_subscriptions. Cancel them too,
      // otherwise the next account sync restores a plan the user just canceled.
      const { error: codeError } = await admin
        .from("redeemed_codes")
        .update({ cancelled_at: now })
        .eq("user_id", context.userId);
      if (codeError) {
        return { ok: false, message: codeError.message ?? "Could not cancel code subscription" };
      }

      const { error: trialError } = await admin
        .from("subscription_trials")
        .update({ expires_at: now, updated_at: now })
        .eq("user_id", context.userId);
      if (trialError) {
        return { ok: false, message: trialError.message ?? "Could not cancel free trial" };
      }

      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : "Could not cancel subscription",
      };
    }
  });

export type SaveCardResult =
  | { ok: true; configured: true; customerId: string; paymentMethodId: string; card: CardSummary }
  | { ok: false; configured: boolean; message: string };

/**
 * Vaults a Google Pay card without charging it, used when a subscriber swaps
 * the card on an existing plan.
 */
export const saveCardForTrial = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { planId: string; paymentToken: string }) => {
    if (!d?.planId || typeof d.planId !== "string") throw new Error("Unknown plan");
    if (!d?.paymentToken || typeof d.paymentToken !== "string") {
      throw new Error("Missing payment token");
    }
    return d;
  })
  .handler(async ({ data, context }): Promise<SaveCardResult> => {
    const plan = planById(data.planId);
    if (!plan) return { ok: false, configured: stripeConfigured(), message: "Unknown plan" };

    if (!stripeConfigured()) {
      return {
        ok: false,
        configured: false,
        message: "Card payments aren't set up yet — pay with Venmo instead.",
      };
    }

    try {
      const pm = await paymentMethodFromToken(data.paymentToken);
      const pmId = String(pm["id"]);

      const customer = await stripe("customers", {
        payment_method: pmId,
        "metadata[user_id]": context.userId,
        "metadata[plan_id]": plan.id,
        description: `Coolerup ${plan.label} trial`,
      });
      const customerId = String(customer["id"]);

      await stripe(`customers/${customerId}`, {
        "invoice_settings[default_payment_method]": pmId,
      });

      return {
        ok: true,
        configured: true,
        customerId,
        paymentMethodId: pmId,
        card: cardSummary(pm),
      };
    } catch (err) {
      return {
        ok: false,
        configured: true,
        message: err instanceof Error ? err.message : "Couldn't save that card",
      };
    }
  });

/** Whether the deployment can take real money — lets the UI say so honestly. */
export const paymentStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    return { configured: stripeConfigured() };
  });

/**
 * Reports *which* payment secrets are present, as booleans only — never the
 * values. Without this, a missing webhook secret and a missing API key both
 * surface as the same generic "payments aren't set up" message, and the only
 * way to tell them apart is to read server logs.
 *
 * Safe to expose to a signed-in user: it leaks presence, not credentials.
 */
export const paymentDiagnostics = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    const { resolveActiveStripeCreds, resolvePublicStripeConfig } = await import(
      "@/lib/stripePayment.server"
    );
    const creds = resolveActiveStripeCreds();
    const pub = resolvePublicStripeConfig();
    const directKey = process.env["STRIPE_SECRET_KEY"]?.trim();
    const hasSecretKey = Boolean(directKey && directKey.startsWith("sk_"));
    const hasLovableGateway = Boolean(
      process.env["LOVABLE_API_KEY"]?.trim() &&
        (process.env["STRIPE_LIVE_API_KEY"]?.trim() ||
          process.env["STRIPE_SANDBOX_API_KEY"]?.trim()),
    );
    const mode = creds ? creds.mode : "none";
    return {
      /** True when charges can actually be created. */
      configured: Boolean(creds),
      /** `live`, `sandbox`, or `none`. */
      mode,
      hasSecretKey,
      hasLovableGateway,
      keyModeMismatch: pub.keyModeMismatch,
      hasLiveWebhookSecret: Boolean(process.env["PAYMENTS_LIVE_WEBHOOK_SECRET"]),
      hasSandboxWebhookSecret: Boolean(process.env["PAYMENTS_SANDBOX_WEBHOOK_SECRET"]),
      apiVersion: STRIPE_API_VERSION,
      /** What still needs to be set before live charges work end to end. */
      missing: [
        ...(creds ? [] : ["STRIPE_SECRET_KEY"]),
        ...(pub.publishableKey ? [] : ["STRIPE_PUBLISHABLE_KEY"]),
        ...(process.env["PAYMENTS_LIVE_WEBHOOK_SECRET"]
          ? []
          : ["PAYMENTS_LIVE_WEBHOOK_SECRET"]),
      ],
    };
  });

/* -------------------------------------------------------------------------- */
/*  Paid videos                                                               */
/* -------------------------------------------------------------------------- */

export type VideoChargeResult =
  | { ok: true; amountCents: number; purchaseId: string; alreadyOwned: boolean }
  | {
      ok: false;
      configured: boolean;
      message: string;
      requiresAction?: boolean;
      clientSecret?: string;
      paymentIntentId?: string;
    };

/**
 * Buy a single paid video with Card or Google Wallet (`PaymentIntent`).
 */
export const chargeVideoWithGooglePay = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (d: {
      videoId: string;
      kind: "short" | "full";
      paymentToken?: string;
      paymentIntentId?: string;
    }) => {
      if (!d?.videoId || typeof d.videoId !== "string") throw new Error("Unknown video");
      if (d.kind !== "short" && d.kind !== "full") throw new Error("Unknown video type");
      const hasToken = typeof d.paymentToken === "string" && d.paymentToken.length > 0;
      const hasIntent =
        typeof d.paymentIntentId === "string" && /^pi_[A-Za-z0-9_]+$/.test(d.paymentIntentId);
      if (!hasToken && !hasIntent) {
        throw new Error("Missing payment token");
      }
      return d;
    },
  )
  .handler(async ({ data, context }): Promise<VideoChargeResult> => {
    const table = data.kind === "full" ? "full_videos" : "videos";
    const { data: row, error: readError } = await context.supabase
      .from(table)
      .select("is_paid, price_cents")
      .eq("id", data.videoId)
      .maybeSingle();

    if (readError || !row) {
      return {
        ok: false,
        configured: stripeConfigured(),
        message: "This video is no longer available",
      };
    }

    const priceCents = Number((row as { price_cents?: number | null }).price_cents ?? 0);
    const isPaid = Boolean((row as { is_paid?: boolean | null }).is_paid);
    if (!isPaid || priceCents <= 0) {
      return { ok: false, configured: stripeConfigured(), message: "This video is free" };
    }

    if (!stripeConfigured()) {
      return {
        ok: false,
        configured: false,
        message: "Card payments aren't set up yet — pay with Coolerup Coins instead.",
      };
    }

    try {
      let intent: Record<string, unknown>;
      if (data.paymentIntentId) {
        intent = await stripe(
          `payment_intents/${encodeURIComponent(data.paymentIntentId)}`,
          {},
          "GET",
        );
        const meta = (intent["metadata"] as Record<string, unknown> | undefined) ?? {};
        if (
          meta["user_id"] !== context.userId ||
          meta["video_id"] !== data.videoId ||
          meta["video_kind"] !== data.kind
        ) {
          return {
            ok: false,
            configured: true,
            message: "That payment does not belong to this video.",
          };
        }
        const paidAmount = Number(intent["amount_received"] ?? intent["amount"] ?? 0);
        if (String(intent["currency"] ?? "").toLowerCase() !== "usd" || paidAmount < priceCents) {
          return {
            ok: false,
            configured: true,
            message: "Payment amount did not match the video price.",
          };
        }
      } else {
        const pm = await paymentMethodFromToken(data.paymentToken!);
        const pmId = String(pm["id"]);

        intent = await stripe("payment_intents", {
          amount: String(priceCents),
          currency: "usd",
          payment_method: pmId,
          confirm: "true",
          description: `Coolerup paid video (${data.kind})`,
          "automatic_payment_methods[enabled]": "false",
          "payment_method_types[0]": "card",
          "metadata[video_id]": data.videoId,
          "metadata[video_kind]": data.kind,
          "metadata[user_id]": context.userId,
          "metadata[source]": "paid_video",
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
          message: "Complete bank verification to unlock this video.",
        };
      }
      if (status !== "succeeded") {
        const lastError = intent["last_payment_error"] as Record<string, unknown> | undefined;
        return {
          ok: false,
          configured: true,
          // Only a settled charge unlocks a paid video; "processing" waits.
          message:
            status === "processing"
              ? "Your payment is still processing. The video unlocks once it clears."
              : String(lastError?.["message"] ?? `Payment ${status}`),
        };
      }

      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const admin = supabaseAdmin as unknown as {
        rpc: (
          fn: string,
          args: Record<string, unknown>,
        ) => Promise<{ data: unknown; error: { message: string } | null }>;
      };

      const { data: granted, error: grantError } = await admin.rpc("grant_paid_video_purchase", {
        p_buyer: context.userId,
        p_video_id: data.videoId,
        p_kind: data.kind,
        p_payment_ref: String(intent["id"]),
      });

      if (grantError) {
        return { ok: false, configured: true, message: grantError.message };
      }

      const result = (Array.isArray(granted) ? granted[0] : granted) as Record<
        string,
        unknown
      > | null;
      if (!result || result["ok"] !== true) {
        return {
          ok: false,
          configured: true,
          message: String(result?.["error"] ?? "Couldn't record that purchase"),
        };
      }

      return {
        ok: true,
        amountCents: Number(result["amountCents"] ?? priceCents),
        purchaseId: String(result["purchaseId"] ?? ""),
        alreadyOwned: result["alreadyOwned"] === true,
      };
    } catch (err) {
      return {
        ok: false,
        configured: true,
        message: err instanceof Error ? err.message : "Payment failed",
      };
    }
  });

export { EMPTY_CARD };

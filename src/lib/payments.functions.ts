import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { planById, planPriceCents } from "@/lib/plans";

/**
 * Server-side payment handling.
 *
 * The client never sends a price — it sends a plan id and the gateway token it
 * got from the Google Pay sheet. The server looks the price up itself, so a
 * tampered client cannot buy VIP for a penny.
 *
 * Stripe is called over its REST API with plain `fetch` so the app does not
 * need the Stripe SDK in the bundle.
 */

const STRIPE_API = "https://api.stripe.com/v1";

function stripeKey(): string | null {
  const key = process.env["STRIPE_SECRET_KEY"];
  return key && key.startsWith("sk_") ? key : null;
}

/** True when real charges are possible. */
export function stripeConfigured(): boolean {
  return Boolean(stripeKey());
}

async function stripe(
  path: string,
  params: Record<string, string>,
  method: "POST" | "GET" = "POST",
): Promise<Record<string, unknown>> {
  const key = stripeKey();
  if (!key) throw new Error("Stripe is not configured");

  const body = new URLSearchParams(params).toString();
  const url = method === "GET" ? `${STRIPE_API}/${path}?${body}` : `${STRIPE_API}/${path}`;

  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/x-www-form-urlencoded",
      "Stripe-Version": "2024-06-20",
    },
    ...(method === "POST" ? { body } : {}),
  });

  const json = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    const error = json["error"] as Record<string, unknown> | undefined;
    const message = String(error?.["message"] ?? `Stripe error ${res.status}`);
    throw new Error(message);
  }
  return json;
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
      card: CardSummary;
    }
  | { ok: false; configured: boolean; message: string };

/**
 * Charges the plan price immediately ("Pay now" with Google Pay).
 * The amount comes from the server-side plan table, never from the client.
 */
export const chargePlanWithGooglePay = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { planId: string; paymentToken: string }) => {
    if (!d?.planId || typeof d.planId !== "string") throw new Error("Unknown plan");
    if (!d?.paymentToken || typeof d.paymentToken !== "string") {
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
      // No gateway keys. Returning `ok: true` here used to let the client record
      // a payment request for money that was never charged, so a plan could be
      // marked paid without a real transaction. Fail closed instead.
      return {
        ok: false,
        configured: false,
        message: "Card payments aren't set up yet — pay with Venmo instead.",
      };
    }

    try {
      const pm = await paymentMethodFromToken(data.paymentToken);
      const pmId = String(pm["id"]);

      const server = await import("@/lib/stripe.server");
      const intent = await stripe("payment_intents", {
        amount: String(amountCents),
        currency: "usd",
        capture_method: "automatic",
        payment_method: pmId,
        confirm: "true",
        description: `Coolerup ${plan.label} (monthly)`,
        "automatic_payment_methods[enabled]": "false",
        "payment_method_types[0]": "card",
        "expand[0]": "latest_charge",
        "metadata[plan_id]": plan.id,
        "metadata[user_id]": context.userId,
        "metadata[source]": "google_pay",
      });

      const verified = server.verifySucceededCardIntent(intent, {
        amountCents,
        metadata: { plan_id: plan.id, user_id: context.userId, source: "google_pay" },
      });
      if (!verified.ok) {
        return {
          ok: false,
          configured: true,
          message: verified.message,
        };
      }

      return {
        ok: true,
        configured: true,
        status: "succeeded",
        paymentIntentId: verified.intentId,
        amountCents,
        card: cardSummary(pm),
      };
    } catch (err) {
      return {
        ok: false,
        configured: true,
        message: err instanceof Error ? err.message : "Payment failed",
      };
    }
  });

export type SaveCardResult =
  | { ok: true; configured: true; customerId: string; paymentMethodId: string; card: CardSummary }
  | { ok: false; configured: boolean; message: string };

/**
 * Vaults a Google Pay card without charging it, used when a subscriber swaps
 * the card on an existing plan.
 *
 * A real gateway is needed here: the card has to be vaulted so the next
 * monthly renewal can be charged.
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
      // Same reasoning as `chargePlanWithGooglePay`: never report a card as
      // vaulted when no gateway exists to vault it.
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
    const server = await import("@/lib/stripe.server");
    return {
      configured: stripeConfigured(),
      cardFormConfigured: server.isStripeCardFormConfigured(),
      publishableKey: server.stripePublishableKey(),
    };
  });

export type PlanCardIntentResult =
  | {
      ok: true;
      clientSecret: string;
      publishableKey: string | null;
      amountCents: number;
    }
  | { ok: false; configured: boolean; message: string };

/** Creates an automatic-capture Stripe PaymentIntent for a subscription plan. */
export const createPlanPaymentIntent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { planId: string }) => {
    if (!d?.planId || typeof d.planId !== "string") throw new Error("Unknown plan");
    return d;
  })
  .handler(async ({ data, context }): Promise<PlanCardIntentResult> => {
    const plan = planById(data.planId);
    const amountCents = planPriceCents(data.planId);
    if (!plan || amountCents == null || amountCents <= 0) {
      return { ok: false, configured: stripeConfigured(), message: "Unknown plan" };
    }
    if (!stripeConfigured()) {
      return {
        ok: false,
        configured: false,
        message: "Card payments aren't set up yet — pay with Venmo instead.",
      };
    }

    const server = await import("@/lib/stripe.server");
    try {
      const intent = await stripe("payment_intents", {
        amount: String(amountCents),
        currency: "usd",
        capture_method: "automatic",
        description: `Coolerup ${plan.label} (monthly)`,
        "automatic_payment_methods[enabled]": "false",
        "payment_method_types[0]": "card",
        "metadata[kind]": "subscription_plan",
        "metadata[plan_id]": plan.id,
        "metadata[user_id]": context.userId,
      });
      const clientSecret = String(intent["client_secret"] ?? "");
      if (!clientSecret) throw new Error("Stripe didn't return a payment intent");
      return {
        ok: true,
        clientSecret,
        publishableKey: server.stripePublishableKey(),
        amountCents,
      };
    } catch (err) {
      return {
        ok: false,
        configured: true,
        message: err instanceof Error ? err.message : "Couldn't start card checkout",
      };
    }
  });

/** Verifies a Stripe PaymentIntent succeeded for the full subscription plan amount before activating. */
export const confirmPlanPaymentIntent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { planId: string; paymentIntentId: string }) => {
    if (!d?.planId || typeof d.planId !== "string") throw new Error("Unknown plan");
    if (
      !d?.paymentIntentId ||
      typeof d.paymentIntentId !== "string" ||
      !d.paymentIntentId.startsWith("pi_")
    ) {
      throw new Error("Missing payment intent");
    }
    return d;
  })
  .handler(
    async ({
      data,
      context,
    }): Promise<
      | { ok: true; amountCents: number; paymentIntentId: string; card: CardSummary }
      | { ok: false; message: string }
    > => {
      const plan = planById(data.planId);
      const amountCents = planPriceCents(data.planId);
      if (!plan || amountCents == null || amountCents <= 0) {
        return { ok: false, message: "Unknown plan" };
      }
      if (!stripeConfigured()) {
        return { ok: false, message: "Card payments aren't set up yet" };
      }

      const server = await import("@/lib/stripe.server");
      let intent: Record<string, unknown>;
      try {
        intent = await stripe(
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

      const verified = server.verifySucceededCardIntent(intent, {
        amountCents,
        metadata: {
          kind: "subscription_plan",
          plan_id: plan.id,
          user_id: context.userId,
        },
      });
      if (!verified.ok) {
        return { ok: false, message: verified.message };
      }

      return {
        ok: true,
        amountCents: verified.amountReceivedCents,
        paymentIntentId: verified.intentId,
        card: verified.card,
      };
    },
  );

/* -------------------------------------------------------------------------- */
/*  Paid videos                                                               */
/* -------------------------------------------------------------------------- */

export type VideoChargeResult =
  | { ok: true; amountCents: number; purchaseId: string; alreadyOwned: boolean }
  | { ok: false; configured: boolean; message: string };

/**
 * Buy a single paid video with a card.
 *
 * The client sends a video id and a Google Pay token, never an amount: the
 * price is read off the row here, charged through Stripe, and only then is the
 * purchase recorded by the service-role `grant_paid_video_purchase` function.
 * That ordering is what stops a tampered client from unlocking a video for free.
 */
export const chargeVideoWithGooglePay = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { videoId: string; kind: "short" | "full"; paymentToken: string }) => {
    if (!d?.videoId || typeof d.videoId !== "string") throw new Error("Unknown video");
    if (d.kind !== "short" && d.kind !== "full") throw new Error("Unknown video type");
    if (!d?.paymentToken || typeof d.paymentToken !== "string") {
      throw new Error("Missing payment token");
    }
    return d;
  })
  .handler(async ({ data, context }): Promise<VideoChargeResult> => {
    const table = data.kind === "full" ? "full_videos" : "videos";
    const { data: row, error: readError } = await context.supabase
      .from(table)
      .select("is_paid, price_cents, user_id")
      .eq("id", data.videoId)
      .maybeSingle();

    if (readError || !row) {
      return {
        ok: false,
        configured: stripeConfigured(),
        message: "This video is no longer available",
      };
    }

    const r = row as {
      price_cents?: number | null;
      is_paid?: boolean | null;
      user_id?: string | null;
    };
    if (r.user_id && r.user_id === context.userId) {
      return { ok: false, configured: stripeConfigured(), message: "This is your own video" };
    }

    const priceCents = Number(r.price_cents ?? 0);
    const isPaid = Boolean(r.is_paid);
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
      const pm = await paymentMethodFromToken(data.paymentToken);
      const pmId = String(pm["id"]);

      const server = await import("@/lib/stripe.server");
      const intent = await stripe("payment_intents", {
        amount: String(priceCents),
        currency: "usd",
        capture_method: "automatic",
        payment_method: pmId,
        confirm: "true",
        description: `Coolerup paid video (${data.kind})`,
        "automatic_payment_methods[enabled]": "false",
        "payment_method_types[0]": "card",
        "expand[0]": "latest_charge",
        "metadata[video_id]": data.videoId,
        "metadata[video_kind]": data.kind,
        "metadata[user_id]": context.userId,
        "metadata[source]": "paid_video",
      });

      const verified = server.verifySucceededCardIntent(intent, {
        amountCents: priceCents,
        metadata: {
          video_id: data.videoId,
          video_kind: data.kind,
          user_id: context.userId,
          source: "paid_video",
        },
      });
      if (!verified.ok) {
        return {
          ok: false,
          configured: true,
          message: verified.message,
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

export type VideoCardIntentResult =
  | {
      ok: true;
      clientSecret: string;
      publishableKey: string | null;
      amountCents: number;
    }
  | { ok: false; configured: boolean; alreadyOwned?: boolean; message: string };

/**
 * Starts a direct credit/debit card payment for a paid video using Stripe Card Element.
 * The price is read on the server from `videos` / `full_videos`.
 */
export const createPaidVideoPaymentIntent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { videoId: string; kind: "short" | "full" }) => {
    if (!d?.videoId || typeof d.videoId !== "string") throw new Error("Unknown video");
    if (d.kind !== "short" && d.kind !== "full") throw new Error("Unknown video type");
    return d;
  })
  .handler(async ({ data, context }): Promise<VideoCardIntentResult> => {
    const server = await import("@/lib/stripe.server");
    const table = data.kind === "full" ? "full_videos" : "videos";
    const { data: row, error: readError } = await context.supabase
      .from(table)
      .select("is_paid, price_cents, user_id")
      .eq("id", data.videoId)
      .maybeSingle();

    if (readError || !row) {
      return {
        ok: false,
        configured: stripeConfigured(),
        message: "This video is no longer available",
      };
    }

    const r = row as {
      price_cents?: number | null;
      is_paid?: boolean | null;
      user_id?: string | null;
    };
    if (r.user_id && r.user_id === context.userId) {
      return { ok: false, configured: stripeConfigured(), message: "This is your own video" };
    }

    const priceCents = Number(r.price_cents ?? 0);
    const isPaid = Boolean(r.is_paid);
    if (!isPaid || priceCents <= 0) {
      return { ok: false, configured: stripeConfigured(), message: "This video is free" };
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: existing } = await (
      supabaseAdmin as unknown as {
        from: (t: string) => {
          select: (c: string) => {
            eq: (
              col: string,
              v: unknown,
            ) => {
              eq: (
                col: string,
                v: unknown,
              ) => {
                eq: (
                  col: string,
                  v: unknown,
                ) => {
                  maybeSingle: () => Promise<{ data: { id: string } | null }>;
                };
              };
            };
          };
        };
      }
    )
      .from("video_purchases")
      .select("id")
      .eq("video_id", data.videoId)
      .eq("kind", data.kind)
      .eq("buyer_id", context.userId)
      .maybeSingle();

    if (existing?.id) {
      return {
        ok: false,
        configured: stripeConfigured(),
        alreadyOwned: true,
        message: "You already own this video",
      };
    }

    if (!stripeConfigured()) {
      return {
        ok: false,
        configured: false,
        message: "Card payments aren't set up yet — pay with Coolerup Coins instead.",
      };
    }

    try {
      const intent = await stripe("payment_intents", {
        amount: String(priceCents),
        currency: "usd",
        capture_method: "automatic",
        description: `Coolerup paid video (${data.kind})`,
        "automatic_payment_methods[enabled]": "false",
        "payment_method_types[0]": "card",
        "metadata[kind]": "paid_video",
        "metadata[video_id]": data.videoId,
        "metadata[video_kind]": data.kind,
        "metadata[user_id]": context.userId,
      });

      const clientSecret = String(intent["client_secret"] ?? "");
      if (!clientSecret) throw new Error("Stripe didn't return a payment intent");

      return {
        ok: true,
        clientSecret,
        publishableKey: server.stripePublishableKey(),
        amountCents: priceCents,
      };
    } catch (err) {
      return {
        ok: false,
        configured: true,
        message: err instanceof Error ? err.message : "Couldn't start card checkout",
      };
    }
  });

export const confirmPaidVideoPaymentIntent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { videoId: string; kind: "short" | "full"; paymentIntentId: string }) => {
    if (!d?.videoId || typeof d.videoId !== "string") throw new Error("Unknown video");
    if (d.kind !== "short" && d.kind !== "full") throw new Error("Unknown video type");
    if (
      !d?.paymentIntentId ||
      typeof d.paymentIntentId !== "string" ||
      !d.paymentIntentId.startsWith("pi_")
    ) {
      throw new Error("Missing payment intent");
    }
    return d;
  })
  .handler(async ({ data, context }): Promise<VideoChargeResult> => {
    if (!stripeConfigured()) {
      return { ok: false, configured: false, message: "Card payments aren't set up yet" };
    }

    const table = data.kind === "full" ? "full_videos" : "videos";
    const { data: videoRow, error: readError } = await context.supabase
      .from(table)
      .select("is_paid, price_cents, user_id")
      .eq("id", data.videoId)
      .maybeSingle();

    if (readError || !videoRow) {
      return { ok: false, configured: true, message: "This video is no longer available" };
    }
    const vr = videoRow as {
      price_cents?: number | null;
      is_paid?: boolean | null;
      user_id?: string | null;
    };
    const priceCents = Number(vr.price_cents ?? 0);
    if (!vr.is_paid || priceCents <= 0) {
      return { ok: false, configured: true, message: "This video is free" };
    }

    const server = await import("@/lib/stripe.server");
    let intent: Record<string, unknown>;
    try {
      intent = await stripe(
        `payment_intents/${encodeURIComponent(data.paymentIntentId)}`,
        { "expand[0]": "payment_method", "expand[1]": "latest_charge" },
        "GET",
      );
    } catch (err) {
      return {
        ok: false,
        configured: true,
        message: err instanceof Error ? err.message : "Couldn't verify that payment",
      };
    }

    const verified = server.verifySucceededCardIntent(intent, {
      amountCents: priceCents,
      metadata: {
        user_id: context.userId,
        video_id: data.videoId,
        video_kind: data.kind,
      },
    });
    if (!verified.ok) {
      return { ok: false, configured: true, message: verified.message };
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
      p_payment_ref: data.paymentIntentId,
    });

    if (grantError) return { ok: false, configured: true, message: grantError.message };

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
      amountCents: Number(result["amountCents"] ?? 0),
      purchaseId: String(result["purchaseId"] ?? ""),
      alreadyOwned: result["alreadyOwned"] === true,
    };
  });

export type VideoCheckoutSessionResult =
  { ok: true; url: string } | { ok: false; configured: boolean; message: string };

/** Hosted Stripe Checkout fallback for paid videos. */
export const createPaidVideoCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { videoId: string; kind: "short" | "full"; returnPath?: string }) => {
    if (!d?.videoId || typeof d.videoId !== "string") throw new Error("Unknown video");
    if (d.kind !== "short" && d.kind !== "full") throw new Error("Unknown video type");
    return d;
  })
  .handler(async ({ data, context }): Promise<VideoCheckoutSessionResult> => {
    const server = await import("@/lib/stripe.server");
    if (!stripeConfigured()) {
      return {
        ok: false,
        configured: false,
        message: "Card payments aren't set up yet — pay with Coolerup Coins instead.",
      };
    }

    const table = data.kind === "full" ? "full_videos" : "videos";
    const { data: row, error: readError } = await context.supabase
      .from(table)
      .select("is_paid, price_cents, user_id")
      .eq("id", data.videoId)
      .maybeSingle();

    if (readError || !row) {
      return { ok: false, configured: true, message: "This video is no longer available" };
    }

    const r = row as {
      price_cents?: number | null;
      is_paid?: boolean | null;
      user_id?: string | null;
    };
    if (r.user_id && r.user_id === context.userId) {
      return { ok: false, configured: true, message: "This is your own video" };
    }

    const priceCents = Number(r.price_cents ?? 0);
    if (!r.is_paid || priceCents <= 0) {
      return { ok: false, configured: true, message: "This video is free" };
    }

    const rawReturn = data.returnPath?.trim() ?? "/";
    const safePath = rawReturn.startsWith("/") && !rawReturn.startsWith("//") ? rawReturn : "/";
    const sep = safePath.includes("?") ? "&" : "?";
    const origin = server.resolveAppOrigin();

    try {
      const session = await stripe("checkout/sessions", {
        mode: "payment",
        "payment_method_types[0]": "card",
        client_reference_id: context.userId,
        "line_items[0][quantity]": "1",
        "line_items[0][price_data][currency]": "usd",
        "line_items[0][price_data][unit_amount]": String(priceCents),
        "line_items[0][price_data][product_data][name]": "Coolerup Paid Video",
        "line_items[0][price_data][product_data][description]": "Permanent video unlock",
        success_url: `${origin}${safePath}${sep}video_session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${origin}${safePath}${sep}video_canceled=1`,
        "metadata[kind]": "paid_video",
        "metadata[video_id]": data.videoId,
        "metadata[video_kind]": data.kind,
        "metadata[user_id]": context.userId,
      });

      const url = String(session["url"] ?? "");
      if (!url) throw new Error("Stripe didn't return a checkout link");
      return { ok: true, url };
    } catch (err) {
      return {
        ok: false,
        configured: true,
        message: err instanceof Error ? err.message : "Couldn't open card checkout",
      };
    }
  });

export const confirmPaidVideoCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { sessionId: string }) => {
    if (!d?.sessionId || typeof d.sessionId !== "string" || !d.sessionId.startsWith("cs_")) {
      throw new Error("Missing checkout session");
    }
    return d;
  })
  .handler(
    async ({
      data,
      context,
    }): Promise<
      | (VideoChargeResult & { videoId?: string; kind?: "short" | "full" })
      | { ok: false; configured: boolean; message: string }
    > => {
      if (!stripeConfigured()) {
        return { ok: false, configured: false, message: "Card payments aren't set up yet" };
      }

      const server = await import("@/lib/stripe.server");
      let session: Record<string, unknown>;
      try {
        session = await stripe(
          `checkout/sessions/${encodeURIComponent(data.sessionId)}`,
          { "expand[0]": "payment_intent.latest_charge" },
          "GET",
        );
      } catch (err) {
        return {
          ok: false,
          configured: true,
          message: err instanceof Error ? err.message : "Couldn't verify checkout",
        };
      }

      const metadata = (session["metadata"] as Record<string, unknown> | undefined) ?? {};
      const videoId = String(metadata["video_id"] ?? "");
      const kind = metadata["video_kind"] === "full" ? "full" : "short";
      if (!videoId) {
        return { ok: false, configured: true, message: "Missing video reference" };
      }

      const table = kind === "full" ? "full_videos" : "videos";
      const { data: videoRow } = await context.supabase
        .from(table)
        .select("is_paid, price_cents")
        .eq("id", videoId)
        .maybeSingle();
      const priceCents = Number(
        (videoRow as { price_cents?: number | null } | null)?.price_cents ?? 0,
      );
      if (priceCents <= 0) {
        return { ok: false, configured: true, message: "This video is no longer paid" };
      }

      const verified = server.verifyPaidCheckoutSession(session, {
        amountCents: priceCents,
        metadata: {
          kind: "paid_video",
          user_id: context.userId,
          video_id: videoId,
          video_kind: kind,
        },
      });
      if (!verified.ok) {
        return { ok: false, configured: true, message: verified.message };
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
        p_video_id: videoId,
        p_kind: kind,
        p_payment_ref: String(session["payment_intent"] ?? data.sessionId),
      });

      if (grantError) return { ok: false, configured: true, message: grantError.message };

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
        videoId,
        kind,
        amountCents: Number(result["amountCents"] ?? 0),
        purchaseId: String(result["purchaseId"] ?? ""),
        alreadyOwned: result["alreadyOwned"] === true,
      };
    },
  );

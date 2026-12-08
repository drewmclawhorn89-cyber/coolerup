import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { planById, planPriceCents } from "@/lib/plans";
import { DEFAULT_VENMO_RECIPIENT, amountString, normalizeVenmoHandle } from "@/lib/venmo";
import { persistServerAppSubscription } from "@/lib/appSubscription.server";
import {
  chargeGooglePayToken,
  googlePayProcessorConfigured,
  googlePayProcessorStatus,
  saveGooglePayCardOnFile,
} from "@/lib/googlepay.server";

/**
 * Server-side payment handling for Coolerup subscriptions and paid videos.
 *
 * All prices are resolved strictly on the server from the catalogue or database.
 * Stripe has been removed completely; payments use Venmo and Google Pay only.
 *
 * Google Pay charges are captured by the gateway adapter in
 * `googlepay.server.ts`, which talks to Square or Adyen with the token Google
 * produced for the buyer's wallet card. Nothing is unlocked until the
 * processor confirms the capture, so an unverified client token can never
 * grant paid access.
 */

function resolveVenmoRecipient(): string | null {
  return (
    normalizeVenmoHandle(process.env["VENMO_RECIPIENT"]) ??
    normalizeVenmoHandle(DEFAULT_VENMO_RECIPIENT)
  );
}

type CardSummary = { last4: string; brand: string; expMonth: number; expYear: number };

const EMPTY_CARD: CardSummary = { last4: "0000", brand: "CARD", expMonth: 0, expYear: 0 };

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
    };

/**
 * Charges the buyer's Google Pay wallet card for a plan and only then grants
 * the subscription. The amount always comes from the server catalogue.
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
      return { ok: false, configured: false, message: "Unknown plan" };
    }

    const charge = await chargeGooglePayToken({
      token: data.paymentToken,
      amountCents,
      description: `Coolerup ${plan.label} subscription`,
      reference: `plan:${data.planId}:${context.userId}`,
      idempotencySeed: `${context.userId}:${data.planId}:${data.paymentToken}`,
    });
    if (!charge.ok) {
      return { ok: false, configured: charge.configured, message: charge.message };
    }

    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    try {
      await persistServerAppSubscription({
        userId: context.userId,
        planId: data.planId,
        planName: plan.label,
        status: "active",
        expiresAt,
        source: "googlepay",
      });
    } catch {
      return { ok: false, configured: true, message: "Payment did not go through" };
    }

    return {
      ok: true,
      configured: true,
      status: charge.status,
      paymentIntentId: charge.processorId,
      amountCents,
      expiresAt,
      card: charge.card,
    };
  });

/** Cancels the user's app subscription, code grants, and active trials on the server. */
export const cancelAppSubscription = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d?: { planId?: string }) => d ?? {})
  .handler(async ({ data, context }): Promise<{ ok: boolean; message?: string }> => {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const admin = supabaseAdmin as unknown as {
        from: (table: string) => {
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

      const now = new Date().toISOString();
      const upd = admin
        .from("user_subscriptions")
        .update({ status: "cancelled", auto_renew: false, updated_at: now })
        .eq("user_id", context.userId);
      const { error } = data.planId ? await upd.eq("plan_id", data.planId) : await upd;
      if (error) return { ok: false, message: error.message ?? "Could not cancel subscription" };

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
 * Saves the wallet card on file for a free trial without taking money. The
 * processor verifies the card, so a trial can only start with a real card from
 * the buyer's Google Wallet.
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
    if (!plan) return { ok: false, configured: false, message: "Unknown plan" };

    const saved = await saveGooglePayCardOnFile({
      token: data.paymentToken,
      userId: context.userId,
    });
    if (!saved.ok) {
      return { ok: false, configured: saved.configured, message: saved.message };
    }

    return {
      ok: true,
      configured: true,
      customerId: saved.customerId,
      paymentMethodId: saved.paymentMethodId,
      card: saved.card,
    };
  });

/** Reports available payment rails (Venmo and Google Pay only). */
export const paymentStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    const venmoRecipient = resolveVenmoRecipient();
    const processor = googlePayProcessorStatus();
    return {
      configured: processor.configured,
      venmoConfigured: Boolean(venmoRecipient),
      venmoRecipient,
      googlePayConfigured: processor.configured,
      googlePayProcessor: processor.processor,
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
    };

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
      .select("is_paid, price_cents")
      .eq("id", data.videoId)
      .maybeSingle();

    if (readError || !row) {
      return { ok: false, configured: false, message: "This video is no longer available" };
    }

    const priceCents = Number((row as { price_cents?: number | null }).price_cents ?? 0);
    const isPaid = Boolean((row as { is_paid?: boolean | null }).is_paid);
    if (!isPaid || priceCents <= 0) {
      return { ok: false, configured: false, message: "This video is free" };
    }

    const charge = await chargeGooglePayToken({
      token: data.paymentToken,
      amountCents: priceCents,
      description: `Coolerup paid video (${data.kind})`,
      reference: `video:${data.kind}:${data.videoId}:${context.userId}`,
      idempotencySeed: `${context.userId}:${data.videoId}:${data.paymentToken}`,
    });
    if (!charge.ok) {
      return { ok: false, configured: charge.configured, message: charge.message };
    }

    // Only the service role may grant a card-funded purchase; the RPC checks
    // ownership and records the entitlement atomically.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const rpc = (
      supabaseAdmin as unknown as {
        rpc: (
          fn: string,
          args: Record<string, unknown>,
        ) => Promise<{ data: unknown; error: { message?: string } | null }>;
      }
    ).rpc;
    const { data: granted, error: grantError } = await rpc("grant_paid_video_purchase", {
      p_buyer: context.userId,
      p_video_id: data.videoId,
      p_kind: data.kind,
      p_payment_ref: charge.processorId,
    });
    if (grantError) {
      return { ok: false, configured: true, message: "Payment did not go through" };
    }

    const record = (Array.isArray(granted) ? granted[0] : granted) as Record<
      string,
      unknown
    > | null;
    if (!record || record["ok"] !== true) {
      return { ok: false, configured: true, message: "Payment did not go through" };
    }

    return {
      ok: true,
      amountCents: priceCents,
      purchaseId: String(record["purchaseId"] ?? charge.processorId),
      alreadyOwned: Boolean(record["alreadyOwned"]),
    };
  });

export type PaidVideoVenmoResult =
  | { ok: true; venmoUrl: string; recipient: string; amountUsd: string }
  | { ok: false; message: string };

/** Builds a server-verified Venmo payment link for a paid video. */
export const createPaidVideoVenmoLink = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { videoId: string; kind: "short" | "full" }) => {
    if (!d?.videoId || typeof d.videoId !== "string") throw new Error("Unknown video");
    if (d.kind !== "short" && d.kind !== "full") throw new Error("Unknown video type");
    return d;
  })
  .handler(async ({ data, context }): Promise<PaidVideoVenmoResult> => {
    const recipient = resolveVenmoRecipient();
    if (!recipient) {
      return { ok: false, message: "Payments are unavailable right now" };
    }

    const table = data.kind === "full" ? "full_videos" : "videos";
    const { data: row, error: readError } = await context.supabase
      .from(table)
      .select("is_paid, price_cents")
      .eq("id", data.videoId)
      .maybeSingle();

    if (readError || !row) {
      return { ok: false, message: "This video is no longer available" };
    }

    const priceCents = Number((row as { price_cents?: number | null }).price_cents ?? 0);
    const isPaid = Boolean((row as { is_paid?: boolean | null }).is_paid);
    if (!isPaid || priceCents <= 0) {
      return { ok: false, message: "This video is free" };
    }

    const amountUsd = amountString(priceCents);
    const params = new URLSearchParams({
      txn: "pay",
      recipients: recipient,
      amount: amountUsd,
      note: `Coolerup paid video (${data.kind}) #${data.videoId.slice(0, 8)}`,
    });

    return {
      ok: true,
      venmoUrl: `https://venmo.com/?${params.toString()}`,
      recipient,
      amountUsd,
    };
  });

export { EMPTY_CARD };

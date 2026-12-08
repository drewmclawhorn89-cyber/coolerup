import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { planById, planPriceCents } from "@/lib/plans";
import { DEFAULT_VENMO_RECIPIENT, amountString, normalizeVenmoHandle } from "@/lib/venmo";

/**
 * Server-side payment handling for Coolerup subscriptions and paid videos.
 *
 * All prices are resolved strictly on the server from the catalogue or database.
 * Stripe has been removed completely; payments use Venmo and Google Pay only.
 * Direct Google Pay charges fail closed when no processor is attached so an
 * unverified client token can never unlock paid access.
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
 * Fails closed when no server-side Google Pay processor is configured so a
 * client token can never grant an unpaid plan.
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
  .handler(async ({ data }): Promise<ChargeResult> => {
    const plan = planById(data.planId);
    const amountCents = planPriceCents(data.planId);
    if (!plan || amountCents == null) {
      return { ok: false, configured: false, message: "Unknown plan" };
    }
    return {
      ok: false,
      configured: false,
      message: "Payment did not go through",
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

export const saveCardForTrial = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { planId: string; paymentToken: string }) => {
    if (!d?.planId || typeof d.planId !== "string") throw new Error("Unknown plan");
    if (!d?.paymentToken || typeof d.paymentToken !== "string") {
      throw new Error("Missing payment token");
    }
    return d;
  })
  .handler(async ({ data }): Promise<SaveCardResult> => {
    const plan = planById(data.planId);
    if (!plan) return { ok: false, configured: false, message: "Unknown plan" };
    return {
      ok: false,
      configured: false,
      message: "Payment did not go through",
    };
  });

/** Reports available payment rails (Venmo and Google Pay only). */
export const paymentStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    const venmoRecipient = resolveVenmoRecipient();
    return {
      configured: false,
      venmoConfigured: Boolean(venmoRecipient),
      venmoRecipient,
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

    return {
      ok: false,
      configured: false,
      message: "Payment did not go through",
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

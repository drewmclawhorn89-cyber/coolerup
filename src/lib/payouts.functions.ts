import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  createStripeConnectAccount,
  createStripeConnectAccountLink,
  createStripeConnectTransfer,
  retrieveStripeConnectAccount,
  stripeServerConfigured,
} from "@/lib/stripe.server";

/**
 * Server functions for creator payouts via Stripe Connect Express.
 *
 * All Stripe credentials stay strictly on the server inside `stripe.server.ts`.
 */

function validateOriginUrl(origin: string): string | null {
  try {
    const url = new URL(origin);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

export const stripeConnectStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("stripe_connect_account_id, stripe_payouts_enabled")
      .eq("id", context.userId)
      .maybeSingle();

    const row = profile as {
      stripe_connect_account_id?: string | null;
      stripe_payouts_enabled?: boolean | null;
    } | null;

    const accountId = row?.stripe_connect_account_id ?? null;
    let payoutsEnabled = Boolean(row?.stripe_payouts_enabled);
    let detailsSubmitted = payoutsEnabled;

    if (accountId && stripeServerConfigured()) {
      const check = await retrieveStripeConnectAccount(accountId);
      if (check.ok) {
        payoutsEnabled = check.account.payoutsEnabled;
        detailsSubmitted = check.account.detailsSubmitted;
        if (payoutsEnabled !== Boolean(row?.stripe_payouts_enabled)) {
          await supabaseAdmin
            .from("profiles")
            .update({ stripe_payouts_enabled: payoutsEnabled } as never)
            .eq("id", context.userId);
        }
      }
    }

    return {
      stripeConfigured: stripeServerConfigured(),
      connected: Boolean(accountId),
      accountId,
      payoutsEnabled,
      detailsSubmitted,
    };
  });

export const createStripeConnectOnboarding = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      origin: z.string().min(1).max(300),
    }),
  )
  .handler(
    async ({
      data,
      context,
    }): Promise<
      { ok: true; url: string } | { ok: false; configured: boolean; message: string }
    > => {
      if (!stripeServerConfigured()) {
        return {
          ok: false,
          configured: false,
          message:
            "Direct bank payouts are not configured yet on this build. Use PayPal or Venmo for instant payout.",
        };
      }

      const safeOrigin = validateOriginUrl(data.origin);
      if (!safeOrigin) {
        return { ok: false, configured: true, message: "Invalid site URL for return link." };
      }

      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data: profile } = await supabaseAdmin
        .from("profiles")
        .select("handle, stripe_connect_account_id")
        .eq("id", context.userId)
        .maybeSingle();

      const row = profile as {
        handle?: string | null;
        stripe_connect_account_id?: string | null;
      } | null;

      let accountId = row?.stripe_connect_account_id ?? null;
      if (!accountId) {
        const created = await createStripeConnectAccount({
          userId: context.userId,
          handle: row?.handle ?? null,
        });
        if (!created.ok) {
          return { ok: false, configured: created.configured, message: created.message };
        }
        accountId = created.account.id;
        await supabaseAdmin
          .from("profiles")
          .update({
            stripe_connect_account_id: accountId,
            stripe_payouts_enabled: created.account.payoutsEnabled,
          } as never)
          .eq("id", context.userId);
      }

      const link = await createStripeConnectAccountLink({
        accountId,
        refreshUrl: `${safeOrigin}/wallet?connect=refresh`,
        returnUrl: `${safeOrigin}/wallet?connect=done`,
      });
      if (!link.ok) {
        return { ok: false, configured: link.configured, message: link.message };
      }

      return { ok: true, url: link.url };
    },
  );

export const adminSendStripeConnectPayout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      payoutId: z.string().uuid(),
    }),
  )
  .handler(
    async ({
      data,
      context,
    }): Promise<{ ok: true; transferId: string } | { ok: false; message: string }> => {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data: adminProfile } = await supabaseAdmin
        .from("profiles")
        .select("is_admin")
        .eq("id", context.userId)
        .maybeSingle();

      if (!adminProfile?.is_admin) {
        return { ok: false, message: "Admins only." };
      }

      const { data: payoutRow, error: payoutError } = await supabaseAdmin
        .from("payouts")
        .select("id, user_id, amount, method, destination, status")
        .eq("id", data.payoutId)
        .maybeSingle();

      if (payoutError || !payoutRow) {
        return { ok: false, message: "Payout request not found." };
      }

      const payout = payoutRow as {
        id: string;
        user_id: string;
        amount: number;
        method: string;
        destination: string | null;
        status: string;
      };

      if (payout.status !== "pending") {
        return { ok: false, message: "Only pending payouts can be sent." };
      }

      if (payout.method !== "stripe" && payout.method !== "bank") {
        return { ok: false, message: "This payout request is not a Stripe bank payout." };
      }

      const { data: creatorProfile } = await supabaseAdmin
        .from("profiles")
        .select("stripe_connect_account_id, stripe_payouts_enabled")
        .eq("id", payout.user_id)
        .maybeSingle();

      const creator = creatorProfile as {
        stripe_connect_account_id?: string | null;
        stripe_payouts_enabled?: boolean | null;
      } | null;

      const destinationAccount = payout.destination || creator?.stripe_connect_account_id || null;
      if (!destinationAccount || !creator?.stripe_payouts_enabled) {
        return { ok: false, message: "Creator has not finished Stripe bank onboarding yet." };
      }

      const amountCents = Math.round(Number(payout.amount) * 100);
      const transfer = await createStripeConnectTransfer({
        accountId: destinationAccount,
        amountCents,
        payoutId: payout.id,
        userId: payout.user_id,
      });

      if (!transfer.ok) {
        return { ok: false, message: transfer.message };
      }

      await supabaseAdmin
        .from("payouts")
        .update({
          status: "paid",
          paid_at: new Date().toISOString(),
          paid_by: context.userId,
          stripe_transfer_id: transfer.transferId,
          note: `Stripe transfer ${transfer.transferId}`,
        } as never)
        .eq("id", payout.id);

      return { ok: true, transferId: transfer.transferId };
    },
  );

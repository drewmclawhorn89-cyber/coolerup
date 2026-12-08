import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { paidMembershipActive } from "@/lib/creatorMembership";
import { DEFAULT_VENMO_RECIPIENT, amountString, normalizeVenmoHandle } from "@/lib/venmo";

function resolveVenmoRecipient(): string | null {
  return (
    normalizeVenmoHandle(process.env["VENMO_RECIPIENT"]) ??
    normalizeVenmoHandle(DEFAULT_VENMO_RECIPIENT)
  );
}

const membershipInput = z.object({
  creatorId: z.string().uuid(),
});

export type CreatorMembershipVenmoResult =
  | {
      ok: true;
      venmoUrl: string;
      recipient: string;
      amountUsd: string;
      creatorHandle: string;
    }
  | { ok: false; message: string };

/**
 * Validates creator membership eligibility server-side and returns a Venmo
 * payment link for the creator's configured monthly price.
 */
export const createCreatorVenmoPayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(membershipInput)
  .handler(async ({ data, context }): Promise<CreatorMembershipVenmoResult> => {
    try {
      if (context.userId === data.creatorId) {
        return { ok: false, message: "You can't subscribe to yourself." };
      }

      const recipient = resolveVenmoRecipient();
      if (!recipient) {
        return { ok: false, message: "Payments are unavailable right now" };
      }

      const [subscriberBan, creatorBan] = await Promise.all([
        context.supabase.rpc("is_banned_uid", { _uid: context.userId }),
        context.supabase.rpc("is_banned_uid", { _uid: data.creatorId }),
      ]);
      if (subscriberBan.error || creatorBan.error) {
        return { ok: false, message: "Could not check account availability" };
      }
      if (subscriberBan.data || creatorBan.data) {
        return { ok: false, message: "This account is not available for subscriptions." };
      }

      const { data: offer, error } = await context.supabase
        .from("creator_subscription_settings")
        .select("*")
        .eq("creator_id", data.creatorId)
        .single();
      if (error || !offer.enabled || !offer.monthly_price_cents) {
        return { ok: false, message: "This creator is not accepting subscriptions." };
      }

      const { data: memberships, error: memberError } = await context.supabase
        .from("creator_memberships")
        .select("*")
        .eq("creator_id", data.creatorId)
        .eq("subscriber_id", context.userId);
      if (memberError) {
        return { ok: false, message: "Could not verify membership status." };
      }
      if (memberships?.some((row) => paidMembershipActive(row.status, row.paid_until))) {
        return { ok: false, message: "You already subscribe to this creator." };
      }

      const { data: creator, error: creatorError } = await context.supabase
        .from("profiles")
        .select("handle")
        .eq("id", data.creatorId)
        .single();
      if (creatorError || !creator?.handle) {
        return { ok: false, message: "Creator profile is unavailable." };
      }

      const amountUsd = amountString(offer.monthly_price_cents);
      const params = new URLSearchParams({
        txn: "pay",
        recipients: recipient,
        amount: amountUsd,
        note: `Coolerup @${creator.handle} Membership`,
      });

      return {
        ok: true,
        venmoUrl: `https://venmo.com/?${params.toString()}`,
        recipient,
        amountUsd,
        creatorHandle: creator.handle,
      };
    } catch {
      return { ok: false, message: "Payment did not go through" };
    }
  });

/**
 * Google Pay creator membership charge — fails closed when no card processor
 * is connected so an unverified token can never unlock member content.
 */
export const chargeCreatorMembershipWithGooglePay = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      creatorId: z.string().uuid(),
      paymentToken: z.string().min(1),
    }),
  )
  .handler(async ({ data, context }): Promise<{ ok: boolean; message: string }> => {
    if (context.userId === data.creatorId) {
      return { ok: false, message: "You can't subscribe to yourself." };
    }
    return { ok: false, message: "Payment did not go through" };
  });

export const cancelCreatorMembership = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      id: z.string().uuid(),
      environment: z.enum(["sandbox", "live"]).optional(),
    }),
  )
  .handler(async ({ data, context }) => {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data: row, error } = await context.supabase
        .from("creator_memberships")
        .select("id, subscriber_id")
        .eq("id", data.id)
        .eq("subscriber_id", context.userId)
        .single();
      if (error || !row) return { error: "Membership not found" };

      const { error: updateErr } = await supabaseAdmin
        .from("creator_memberships")
        .update({ cancel_at_period_end: true })
        .eq("id", row.id)
        .eq("subscriber_id", context.userId);
      if (updateErr) return { error: updateErr.message ?? "Could not cancel membership" };
      return { ok: true };
    } catch (err) {
      return {
        error: err instanceof Error ? err.message : "Could not cancel membership",
      };
    }
  });

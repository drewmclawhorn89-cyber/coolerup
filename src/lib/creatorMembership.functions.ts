import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { chargeGooglePayToken } from "@/lib/googlepay.server";

/**
 * Google Pay creator membership charge. The wallet card is charged the
 * creator's server-side price, then the membership is written with a paid
 * through date one month out.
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

    const { data: offer, error } = await context.supabase
      .from("creator_subscription_settings")
      .select("enabled, monthly_price_cents")
      .eq("creator_id", data.creatorId)
      .maybeSingle();
    const priceCents = Number(offer?.monthly_price_cents ?? 0);
    if (error || !offer?.enabled || priceCents <= 0) {
      return { ok: false, message: "This creator is not accepting subscriptions." };
    }

    const charge = await chargeGooglePayToken({
      token: data.paymentToken,
      amountCents: priceCents,
      description: "Coolerup creator membership",
      reference: `membership:${data.creatorId}:${context.userId}`,
      idempotencySeed: `${context.userId}:${data.creatorId}:${data.paymentToken}`,
    });
    if (!charge.ok) {
      return { ok: false, message: charge.message };
    }

    const { hasServerSupabase, supabaseAdmin } =
      await import("@/integrations/supabase/client.server");
    const adminClient = (hasServerSupabase()
      ? supabaseAdmin
      : context.supabase) as unknown as typeof supabaseAdmin;
    const paidUntil = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    const { data: existing } = await context.supabase
      .from("creator_memberships")
      .select("id")
      .eq("creator_id", data.creatorId)
      .eq("subscriber_id", context.userId)
      .maybeSingle();

    const row = {
      creator_id: data.creatorId,
      subscriber_id: context.userId,
      status: "active",
      environment: "live",
      paid_until: paidUntil,
      cancel_at_period_end: false,
      stripe_customer_id: "",
      stripe_subscription_id: charge.processorId,
      updated_at: new Date().toISOString(),
    };

    const { error: writeError } = existing?.id
      ? await adminClient.from("creator_memberships").update(row).eq("id", existing.id)
      : await adminClient.from("creator_memberships").insert(row);
    if (writeError) {
      return { ok: false, message: "Payment did not go through" };
    }

    return { ok: true, message: "Membership active" };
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
      const { hasServerSupabase, supabaseAdmin } =
        await import("@/integrations/supabase/client.server");
      const adminClient = (hasServerSupabase()
        ? supabaseAdmin
        : context.supabase) as unknown as typeof supabaseAdmin;
      const { data: row, error } = await context.supabase
        .from("creator_memberships")
        .select("id, subscriber_id")
        .eq("id", data.id)
        .eq("subscriber_id", context.userId)
        .single();
      if (error || !row) return { error: "Membership not found" };

      const { error: updateErr } = await adminClient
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

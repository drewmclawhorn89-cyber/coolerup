import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  evaluateGiftCardMilestone,
  freeMilestoneGiftCardById,
  generateMilestoneRewardCode,
  giftCardById,
  giftCardPriceCents,
  isEmail,
  type CreatorGiftCardStats,
  type GiftCardOrder,
} from "@/lib/giftcards";
import { applyOwnerFollowerFloor } from "@/lib/followerRequirement";
import { chargeGooglePayToken } from "@/lib/googlepay.server";
import { stripeServerConfigured } from "@/lib/stripe.server";

/**
 * Gift card purchasing (Stripe card + Google Pay).
 *
 * Price is always resolved server-side from the catalogue — never from the
 * client. Nothing here fabricates a gift card code.
 */

function tremendousKey(): string | null {
  const key = process.env["TREMENDOUS_API_KEY"];
  return key && key.trim().length > 0 ? key.trim() : null;
}

function tremendousFundingSource(): string | null {
  const id = process.env["TREMENDOUS_FUNDING_SOURCE_ID"];
  return id && id.trim().length > 0 ? id.trim() : null;
}

/** True when gift cards can be delivered via Tremendous. */
export function giftCardProviderConfigured(): boolean {
  return Boolean(tremendousKey() && tremendousFundingSource());
}

type CardSummary = { last4: string; brand: string; expMonth: number; expYear: number };

export type GiftCardPurchaseResult =
  | {
      ok: true;
      order: GiftCardOrder;
      delivered: boolean;
      charged: boolean;
      card: CardSummary;
    }
  | {
      ok: false;
      message: string;
    };

/**
 * Direct Google Pay gift card purchase. The wallet card is charged first; the
 * order row is only written once the processor confirms the capture.
 */
export const purchaseGiftCard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (d: { cardId: string; amount: number; recipientEmail: string; paymentToken: string }) => {
      if (!d?.cardId || typeof d.cardId !== "string") throw new Error("Choose a gift card");
      if (typeof d?.amount !== "number") throw new Error("Choose an amount");
      if (!d?.recipientEmail || !isEmail(d.recipientEmail)) {
        throw new Error("Enter a valid delivery email");
      }
      if (!d?.paymentToken || typeof d.paymentToken !== "string") {
        throw new Error("Missing payment token");
      }
      return d;
    },
  )
  .handler(async ({ data, context }): Promise<GiftCardPurchaseResult> => {
    const card = giftCardById(data.cardId);
    const priceCents = giftCardPriceCents(data.cardId, data.amount);
    if (!card || priceCents == null) {
      return { ok: false, message: "That gift card or amount isn't available" };
    }

    const charge = await chargeGooglePayToken({
      token: data.paymentToken,
      amountCents: priceCents,
      description: `${card.name} $${data.amount} gift card`,
      reference: `giftcard:${card.id}:${context.userId}`,
      idempotencySeed: `${context.userId}:${card.id}:${data.amount}:${data.paymentToken}`,
    });
    if (!charge.ok) {
      return { ok: false, message: charge.message };
    }

    const email = data.recipientEmail.trim().toLowerCase();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: inserted, error } = await supabaseAdmin
      .from("gift_card_orders")
      .insert({
        user_id: context.userId,
        card_id: card.id,
        card_name: card.name,
        amount_cents: priceCents,
        recipient_email: email,
        status: "pending",
        payment_intent_id: charge.processorId,
      })
      .select("*")
      .single();

    if (error || !inserted) {
      return { ok: false, message: "Payment did not go through" };
    }

    const row = inserted as unknown as Record<string, unknown>;
    return {
      ok: true,
      order: {
        id: String(row["id"]),
        card_id: String(row["card_id"]),
        card_name: String(row["card_name"]),
        amount_cents: Number(row["amount_cents"]),
        recipient_email: String(row["recipient_email"]),
        status: String(row["status"]) as GiftCardOrder["status"],
        code: (row["code"] as string | null) ?? null,
        redemption_url: (row["redemption_url"] as string | null) ?? null,
        created_at: String(row["created_at"]),
      },
      delivered: false,
      charged: true,
      card: charge.card,
    };
  });

/** Reports gift card delivery and card-payment availability. */
export const giftCardStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async () => ({
    providerConfigured: giftCardProviderConfigured(),
    stripeConfigured: stripeServerConfigured(),
  }));

export type MilestoneGiftCardClaimResult =
  | { ok: true; code: string; stats: CreatorGiftCardStats }
  | { ok: false; message: string; stats?: CreatorGiftCardStats };

/**
 * Verifies the signed-in creator's real stats server-side before unlocking a
 * $0 milestone gift card so client-side stat tampering cannot claim locked cards.
 */
export const claimFreeMilestoneGiftCardServer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { cardId: string }) => {
    if (!d?.cardId || typeof d.cardId !== "string") {
      throw new Error("Choose a free gift card");
    }
    return { cardId: d.cardId.trim() };
  })
  .handler(async ({ data, context }): Promise<MilestoneGiftCardClaimResult> => {
    const card = freeMilestoneGiftCardById(data.cardId);
    if (!card) {
      return { ok: false, message: "That free gift card is not available" };
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: profileRow } = await supabaseAdmin
      .from("profiles")
      .select("username")
      .eq("id", context.userId)
      .maybeSingle();
    const handle = profileRow?.username ?? null;

    let rawFollowers = 0;
    const { data: fcData, error: fcError } = await supabaseAdmin.rpc("follower_count", {
      _user_id: context.userId,
    });
    if (!fcError && fcData != null) {
      rawFollowers = Number(fcData) || 0;
    } else if (handle) {
      const { count } = await supabaseAdmin
        .from("follows")
        .select("id", { count: "exact", head: true })
        .eq("following_username", handle);
      rawFollowers = Number(count) || 0;
    }
    const followers = applyOwnerFollowerFloor(handle, rawFollowers);

    const { data: vRows } = await supabaseAdmin
      .from("videos")
      .select("likes_count, views_count, comments_count")
      .eq("user_id", context.userId)
      .eq("hidden", false);
    const { data: fRows } = await supabaseAdmin
      .from("full_videos")
      .select("views")
      .eq("user_id", context.userId)
      .eq("hidden", false);
    const { count: commentCount } = await supabaseAdmin
      .from("comments")
      .select("id", { count: "exact", head: true })
      .eq("user_id", context.userId)
      .eq("hidden", false);

    let likes = 0;
    let views = 0;
    let comments = Number(commentCount) || 0;
    if (Array.isArray(vRows)) {
      for (const r of vRows) {
        likes += Number(r.likes_count) || 0;
        views += Number(r.views_count) || 0;
        comments += Number(r.comments_count) || 0;
      }
    }
    if (Array.isArray(fRows)) {
      for (const r of fRows) {
        views += Number(r.views) || 0;
      }
    }

    const serverStats: CreatorGiftCardStats = {
      followers,
      likes,
      posts: (vRows?.length ?? 0) + (fRows?.length ?? 0),
      views,
      comments,
    };

    const evaluation = evaluateGiftCardMilestone(card, serverStats);
    if (!evaluation.unlocked) {
      const next = evaluation.checks.find((c) => !c.met);
      const message = next
        ? `Locked: need ${(next.required - next.current).toLocaleString()} more ${next.label} to unlock ${card.name}.`
        : `Unlock requirements not met yet for ${card.name}.`;
      return { ok: false, message, stats: serverStats };
    }

    return {
      ok: true,
      code: generateMilestoneRewardCode(card.id),
      stats: serverStats,
    };
  });

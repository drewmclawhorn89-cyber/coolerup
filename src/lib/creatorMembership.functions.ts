import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { paidMembershipActive } from "@/lib/creatorMembership";

function resolveAppOrigin(): string {
  const configured = process.env["APP_URL"] ?? process.env["VITE_APP_URL"];
  if (configured && /^https?:\/\//.test(configured)) return configured.replace(/\/+$/, "");
  const request = getRequest();
  const originHeader = request?.headers?.get("origin");
  if (originHeader && /^https?:\/\//.test(originHeader)) return originHeader.replace(/\/+$/, "");
  return new URL(request.url).origin;
}

const input = z.object({ creatorId: z.string().uuid(), environment: z.enum(["sandbox", "live"]) });
export const createCreatorCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(input)
  .handler(async ({ data, context }) => {
    const { createStripeClient, getStripeErrorMessage } = await import("@/lib/stripe.server");
    try {
      if (data.environment !== "sandbox")
        return {
          error: "Real creator payments are not enabled yet. Creator payouts must be set up first.",
        };
      if (context.userId === data.creatorId) return { error: "You can't subscribe to yourself." };
      const [subscriberBan, creatorBan] = await Promise.all([
        context.supabase.rpc("is_banned_uid", { _uid: context.userId }),
        context.supabase.rpc("is_banned_uid", { _uid: data.creatorId }),
      ]);
      if (subscriberBan.error || creatorBan.error)
        throw new Error("Could not check account availability");
      if (subscriberBan.data || creatorBan.data)
        return { error: "This account is not available for subscriptions." };
      const { data: offer, error } = await context.supabase
        .from("creator_subscription_settings")
        .select("*")
        .eq("creator_id", data.creatorId)
        .single();
      if (error || !offer.enabled || !offer.monthly_price_cents)
        return { error: "This creator is not accepting subscriptions." };
      const { data: memberships, error: memberError } = await context.supabase
        .from("creator_memberships")
        .select("*")
        .eq("creator_id", data.creatorId)
        .eq("subscriber_id", context.userId)
        .eq("environment", data.environment);
      if (memberError) throw memberError;
      if (memberships?.some((row) => paidMembershipActive(row.status, row.paid_until)))
        return { error: "You already subscribe to this creator." };

      const stripe = createStripeClient(data.environment);
      const { resolveOrCreateCustomer, syncCreatorMembership } =
        await import("@/lib/creatorMembership.server");
      const {
        data: { user },
      } = await context.supabase.auth.getUser();
      const customer = await resolveOrCreateCustomer(stripe, {
        userId: context.userId,
        ...(user?.email && { email: user.email }),
      });

      const existing = await stripe.subscriptions.list({ customer, status: "all", limit: 100 });
      const matchingSubs = existing.data.filter(
        (s) =>
          s.metadata["creatorId"] === data.creatorId && s.metadata["kind"] === "creator_membership",
      );
      const activeSub = matchingSubs.find((s) =>
        ["active", "past_due", "trialing"].includes(s.status),
      );
      if (activeSub) {
        await syncCreatorMembership(activeSub.id, data.environment);
        return {
          error: "You already subscribe to this creator. Refreshing your membership now.",
        };
      }
      // Clean up abandoned unpaid checkouts so a user who closed checkout early can retry.
      for (const stale of matchingSubs) {
        if (stale.status === "incomplete") {
          await stripe.subscriptions.cancel(stale.id).catch(() => undefined);
        }
      }

      const { data: creator, error: creatorError } = await context.supabase
        .from("profiles")
        .select("handle")
        .eq("id", data.creatorId)
        .single();
      if (creatorError || !creator?.handle) return { error: "Creator profile is unavailable." };

      const prices = await stripe.prices
        .list({
          lookup_keys: ["coolerup_creator_membership_base_monthly"],
          limit: 1,
        })
        .catch(() => ({ data: [] }));
      const configuredProduct = prices.data[0]?.product;

      const origin = resolveAppOrigin();
      const session = await stripe.checkout.sessions.create({
        ui_mode: "embedded_page",
        mode: "subscription",
        customer,
        line_items: [
          {
            quantity: 1,
            price_data: {
              ...(configuredProduct
                ? {
                    product:
                      typeof configuredProduct === "string"
                        ? configuredProduct
                        : configuredProduct.id,
                  }
                : {
                    product_data: {
                      name: `@${creator.handle} Membership`,
                      tax_code: "txcd_10103000",
                      metadata: {
                        creatorId: data.creatorId,
                        kind: "creator_membership",
                      },
                    },
                  }),
              currency: "usd",
              unit_amount: offer.monthly_price_cents,
              recurring: { interval: "month" },
            },
          },
        ],
        // Only test checkout is permitted here. Tax simulation requires the
        // account owner's head-office address, which is not configured yet.
        // Configure tax collection before allowing any live checkout.
        return_url: `${origin}/u/${encodeURIComponent(creator.handle)}?membership_session={CHECKOUT_SESSION_ID}`,
        metadata: {
          userId: context.userId,
          creatorId: data.creatorId,
          kind: "creator_membership",
        },
        subscription_data: {
          metadata: {
            userId: context.userId,
            creatorId: data.creatorId,
            kind: "creator_membership",
          },
        },
      });
      if (!session.client_secret) throw new Error("Payment form is unavailable");
      return { clientSecret: session.client_secret, sessionId: session.id };
    } catch (error) {
      return { error: getStripeErrorMessage(error) };
    }
  });

export const confirmCreatorCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      sessionId: z.string().regex(/^cs_[a-zA-Z0-9_]+$/),
      environment: z.enum(["sandbox", "live"]),
    }),
  )
  .handler(async ({ data, context }) => {
    const { createStripeClient, getStripeErrorMessage } = await import("@/lib/stripe.server");
    try {
      if (data.environment !== "sandbox") {
        return {
          error: "Real creator payments are not enabled yet. Creator payouts must be set up first.",
        };
      }
      const stripe = createStripeClient(data.environment);
      const session = await stripe.checkout.sessions.retrieve(data.sessionId);
      if (
        session.metadata?.["userId"] !== context.userId ||
        session.metadata["kind"] !== "creator_membership"
      )
        return { error: "This payment does not belong to your account." };
      if (
        session.status !== "complete" ||
        (session.payment_status !== "paid" && session.payment_status !== "no_payment_required")
      )
        return { pending: true };
      const subscription =
        typeof session.subscription === "string" ? session.subscription : session.subscription?.id;
      if (!subscription) throw new Error("Missing subscription");
      const { syncCreatorMembership } = await import("@/lib/creatorMembership.server");
      await syncCreatorMembership(subscription, data.environment);
      return { ok: true };
    } catch (error) {
      return { error: getStripeErrorMessage(error) };
    }
  });

export const cancelCreatorMembership = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ id: z.string().uuid(), environment: z.enum(["sandbox", "live"]) }))
  .handler(async ({ data, context }) => {
    const { createStripeClient, getStripeErrorMessage } = await import("@/lib/stripe.server");
    try {
      const { data: row, error } = await context.supabase
        .from("creator_memberships")
        .select("*")
        .eq("id", data.id)
        .eq("subscriber_id", context.userId)
        .eq("environment", data.environment)
        .single();
      if (error || !row) return { error: "Membership not found" };
      await createStripeClient(data.environment).subscriptions.update(row.stripe_subscription_id, {
        cancel_at_period_end: true,
      });
      const { syncCreatorMembership } = await import("@/lib/creatorMembership.server");
      await syncCreatorMembership(row.stripe_subscription_id, data.environment);
      return { ok: true };
    } catch (error) {
      return { error: getStripeErrorMessage(error) };
    }
  });

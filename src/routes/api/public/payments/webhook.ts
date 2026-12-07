import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/payments/webhook")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      POST: async ({ request }) => {
        const env = new URL(request.url).searchParams.get("env");
        if (env !== "sandbox" && env !== "live")
          return new Response("Invalid environment", { status: 400 });
        const { verifyCreatorWebhook } = await import("@/lib/stripe.server");
        let event;
        try {
          event = await verifyCreatorWebhook(request, env);
        } catch {
          return new Response("Invalid signature", { status: 400 });
        }
        try {
          const object = event.data.object;
          let subscriptionId: string | null = null;
          let kind: string | null = null;
          if (object.object === "subscription") {
            subscriptionId = object.id;
            kind = object.metadata?.["kind"] ?? null;
          } else if (object.object === "checkout.session") {
            subscriptionId =
              typeof object.subscription === "string"
                ? object.subscription
                : (object.subscription?.id ?? null);
            kind = object.metadata?.["kind"] ?? null;
          } else if (object.object === "invoice") {
            /*
             * Stripe moved the subscription reference on `invoice` objects:
             *
             *   <= 2024-06-20      invoice.subscription
             *                          invoice.subscription_details.metadata
             *   >= 2025-03-31      invoice.parent.subscription_details.subscription
             *                          invoice.parent.subscription_details.metadata
             *
             * The webhook endpoint's API version decides which shape arrives,
             * and that is configured in the Stripe dashboard — not in this
             * repo. Reading only the new shape meant every renewal invoice on
             * an older endpoint resolved to a null subscription and was
             * silently dropped, so a subscription that renewed fine in Stripe
             * never extended `paid_until` here. Accept both.
             */
            const legacySubscription = (object as { subscription?: unknown }).subscription;
            const legacyDetails = (
              object as { subscription_details?: { metadata?: Record<string, string> } }
            ).subscription_details;
            const parentDetails = object.parent?.subscription_details;
            const subscription: unknown = parentDetails?.subscription ?? legacySubscription;
            subscriptionId =
              typeof subscription === "string"
                ? subscription
                : ((subscription as { id?: string } | null)?.id ?? null);
            kind =
              parentDetails?.metadata?.["kind"] ?? legacyDetails?.metadata?.["kind"] ?? null;
          }
          if (subscriptionId) {
            if (kind === "app_subscription") {
              const { syncAppSubscriptionFromStripe } =
                await import("@/lib/appSubscription.server");
              await syncAppSubscriptionFromStripe(subscriptionId, env);
            } else {
              const { syncCreatorMembership } = await import("@/lib/creatorMembership.server");
              await syncCreatorMembership(subscriptionId, env);
            }
          }
          return Response.json({ received: true });
        } catch (error) {
          console.error("Subscription webhook synchronization failed", error);
          return new Response("Retry delivery", { status: 500 });
        }
      },
    },
  },
});

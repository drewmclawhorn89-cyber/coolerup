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
            const subscription = object.parent?.subscription_details?.subscription;
            subscriptionId =
              typeof subscription === "string" ? subscription : (subscription?.id ?? null);
            kind = object.parent?.subscription_details?.metadata?.["kind"] ?? null;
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

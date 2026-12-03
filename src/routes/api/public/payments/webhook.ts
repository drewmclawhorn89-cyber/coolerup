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
          if (object.object === "subscription") subscriptionId = object.id;
          else if (object.object === "checkout.session")
            subscriptionId =
              typeof object.subscription === "string"
                ? object.subscription
                : (object.subscription?.id ?? null);
          else if (object.object === "invoice") {
            const subscription = object.parent?.subscription_details?.subscription;
            subscriptionId =
              typeof subscription === "string" ? subscription : (subscription?.id ?? null);
          }
          if (subscriptionId) {
            const { syncCreatorMembership } = await import("@/lib/creatorMembership.server");
            await syncCreatorMembership(subscriptionId, env);
          }
          return Response.json({ received: true });
        } catch (error) {
          console.error("Creator membership synchronization failed", error);
          return new Response("Retry delivery", { status: 500 });
        }
      },
    },
  },
});

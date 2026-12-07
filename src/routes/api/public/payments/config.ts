import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/payments/config")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      GET: async () => {
        const { resolvePublicStripeConfig } = await import("@/lib/stripePayment.server");
        return Response.json(resolvePublicStripeConfig(), {
          headers: {
            "Cache-Control": "no-store",
          },
        });
      },
    },
  },
});

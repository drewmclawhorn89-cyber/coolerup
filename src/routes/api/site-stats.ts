import { createFileRoute } from "@tanstack/react-router";
import { getPublicSiteStats, recordServerVisitorPing } from "@/lib/siteStats.server";

export const Route = createFileRoute("/api/site-stats")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      GET: async () => {
        const stats = await getPublicSiteStats();
        return Response.json(stats, {
          headers: {
            "Cache-Control": "no-store",
            "Content-Type": "application/json",
          },
        });
      },
      POST: async ({ request }) => {
        let visitorId: string | null = null;
        let active = true;
        try {
          const body = (await request.json()) as {
            visitorId?: unknown;
            active?: unknown;
          } | null;
          if (body && typeof body.visitorId === "string") {
            visitorId = body.visitorId.trim();
          }
          if (body && body.active === false) {
            active = false;
          }
        } catch {
          // Ignore malformed ping bodies; still return current stats.
        }
        const stats = await recordServerVisitorPing({ visitorId, active });
        return Response.json(stats, {
          headers: {
            "Cache-Control": "no-store",
            "Content-Type": "application/json",
          },
        });
      },
    },
  },
});

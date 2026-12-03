import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";
import { runTikTokSync } from "@/lib/tiktokSync.server";

// Managed 24/7 schedule target: pulls new videos from configured TikTok sources.
export const Route = createFileRoute("/api/public/jobs/tiktok-sync")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      POST: async ({ request }) => {
        const denied = await authenticateCronRequest(request);
        if (denied) return denied;
        try {
          const summary = await runTikTokSync({ trigger: "cron" });
          return Response.json(summary, { headers: { "cache-control": "no-store" } });
        } catch (err) {
          console.error("tiktok-sync failed", err);
          return Response.json({ status: "error" }, { status: 500 });
        }
      },
    },
  },
});

import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

/**
 * Christmas Day VIP sweep.
 *
 * Hands one free month of VIP to every account that has not claimed it yet.
 * The app claims the month itself on load (`claim_christmas_vip`), so this is
 * the safety net for people who do not open Coolerup during the window — and
 * for anyone who signs up on the 26th.
 *
 * Idempotent: `grant_christmas_vip` skips accounts that already have the grant,
 * so running this hourly across the window never stacks a second month.
 *
 * Schedule it hourly on Dec 25-26, or just once late on the 26th.
 */
export const Route = createFileRoute("/api/public/jobs/christmas-vip")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      POST: async ({ request }) => {
        const denied = await authenticateCronRequest(request);
        if (denied) return denied;

        const admin = supabaseAdmin as unknown as {
          rpc: (fn: string) => Promise<{ data: unknown; error: { message?: string } | null }>;
        };

        try {
          const { data, error } = await admin.rpc("grant_christmas_vip_all");
          if (error) {
            console.error("christmas-vip sweep failed", error.message);
            return Response.json({ status: "error" }, { status: 500 });
          }
          return Response.json(data ?? { status: "ok" }, {
            headers: { "cache-control": "no-store" },
          });
        } catch (err) {
          console.error("christmas-vip sweep failed", err);
          return Response.json({ status: "error" }, { status: 500 });
        }
      },
    },
  },
});

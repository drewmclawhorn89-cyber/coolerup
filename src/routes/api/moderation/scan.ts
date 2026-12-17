import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import firebaseConfig from "../../../../firebase-applet-config.json";
import { resolveSupabaseUrl } from "@/integrations/supabase/project";
import {
  pendingMediaCount,
  providerName,
  queueStats,
  requeueMedia,
  resolvePendingWithoutProvider,
  scanQueue,
  sweepExistingContent,
} from "@/lib/safetyScan.server";
import { callerPlanId, planIncludesPlan } from "@/lib/appEntitlements.server";

type ScanBody = {
  action?: "queue" | "sweep" | "status" | "resolve" | "requeue";
  limit?: number;
  contentId?: string;
};

function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function callerFromToken(
  authHeader: string | null,
): Promise<{ userId: string; isAdmin: boolean } | null> {
  if (!authHeader?.startsWith("Bearer ")) return null;
  const token = authHeader.slice(7).trim();
  if (!token || token.split(".").length !== 3) return null;

  const url = resolveSupabaseUrl(process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"]);
  const key =
    process.env["SUPABASE_PUBLISHABLE_KEY"] || process.env["VITE_SUPABASE_PUBLISHABLE_KEY"];
  if (url && key) {
    try {
      const client = createClient(url, key, {
        auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
        global: { headers: { Authorization: `Bearer ${token}` } },
      });

      const { data, error } = await client.auth.getUser(token);
      if (!error && data?.user?.id) {
        let isAdmin = false;
        try {
          const { data: admin } = await client.rpc("am_i_admin");
          isAdmin = admin === true;
        } catch {
          isAdmin = false;
        }
        return { userId: data.user.id, isAdmin };
      }
    } catch {
      // Fall through to Firebase ID token verification.
    }
  }

  const firebaseApiKey = process.env["VITE_FIREBASE_API_KEY"]?.trim() || firebaseConfig.apiKey;
  if (firebaseApiKey) {
    try {
      const res = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseApiKey)}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ idToken: token }),
        },
      );
      if (res.ok) {
        const data = (await res.json()) as { users?: Array<{ localId?: string }> };
        const uid = data.users?.[0]?.localId;
        if (uid) return { userId: uid, isAdmin: false };
      }
    } catch {
      return null;
    }
  }

  return null;
}

/** True when every queued row for this content id belongs to the caller. */
async function callerOwnsQueuedContent(userId: string, contentId: string): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(contentId)) return false;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db = supabaseAdmin as unknown as {
    from: (t: string) => {
      select: (cols: string) => {
        eq: (col: string, val: unknown) => PromiseLike<{ data: unknown }>;
      };
    };
    rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown }>;
  };
  const { data: rows } = await db
    .from("moderation_media_queue")
    .select("content_type")
    .eq("content_id", contentId);
  const types = Array.from(
    new Set(((rows ?? []) as { content_type: string }[]).map((r) => r.content_type)),
  );
  if (types.length === 0) return false;
  for (const t of types) {
    const { data: owner } = await db.rpc("safety_owner_id_for", {
      _content_type: t,
      _content_id: contentId,
    });
    if (owner !== userId) return false;
  }
  return true;
}

export const Route = createFileRoute("/api/moderation/scan")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      POST: async ({ request }) => {
        const caller = await callerFromToken(request.headers.get("authorization"));
        if (!caller) return json(401, { ok: false, error: "Sign in to run a scan" });

        let body: ScanBody = {};
        try {
          body = (await request.json()) as ScanBody;
        } catch {
          body = {};
        }

        const action = body.action ?? "queue";

        try {
          if (action === "status") {
            if (!caller.isAdmin) return json(403, { ok: false, error: "Admins only" });
            return json(200, {
              ok: true,
              provider: providerName(),
              pending: await pendingMediaCount(),
              queue: await queueStats(),
            });
          }

          if (action === "resolve") {
            if (!caller.isAdmin) return json(403, { ok: false, error: "Admins only" });
            const result = await resolvePendingWithoutProvider(body.limit ?? 500);
            return json(200, { ok: true, provider: providerName(), ...result });
          }

          if (action === "requeue") {
            if (!caller.isAdmin) return json(403, { ok: false, error: "Admins only" });
            return json(200, { ok: true, requeued: await requeueMedia() });
          }

          if (action === "sweep") {
            if (!caller.isAdmin) return json(403, { ok: false, error: "Admins only" });
            const result = await sweepExistingContent(body.limit ?? 5000);
            return json(200, { ok: true, provider: providerName(), ...result });
          }

          // Any signed-in user may kick a small drain, but only for their own
          // fresh upload. This is what makes a new video get scanned within
          // seconds without a cron job.
          if (!caller.isAdmin) {
            if (
              !body.contentId ||
              !(await callerOwnsQueuedContent(caller.userId, body.contentId))
            ) {
              return json(403, { ok: false, error: "You can only scan your own uploads" });
            }
          }
          // Pro and VIP uploads move ahead of ordinary pending scans. The
          // server checks both ownership (above) and the live plan itself.
          if (
            body.contentId &&
            /^[0-9a-f-]{36}$/i.test(body.contentId) &&
            planIncludesPlan(await callerPlanId(caller.userId), "pro")
          ) {
            const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
            await supabaseAdmin
              .from("moderation_media_queue")
              .update({ priority: true })
              .eq("content_id", body.contentId)
              .eq("status", "pending");
          }
          const limit = Math.max(1, Math.min(body.limit ?? 5, 10));
          const result = await scanQueue({
            limit,
            ...(body.contentId ? { contentId: body.contentId } : {}),
          });
          return json(200, result);
        } catch (e) {
          return json(500, {
            ok: false,
            error: e instanceof Error ? e.message : "Scan failed",
          });
        }
      },
    },
  },
});

import { createFileRoute } from "@tanstack/react-router";
import { callerFromRequest, jsonError, jsonOk } from "@/lib/tiktokLinkAuth.server";
import {
  GUEST_PASS_TTL_SECONDS,
  USER_PASS_TTL_SECONDS,
  isHttpsRequest,
  isSameOriginRequest,
  issueProxyPass,
  proxyPassCookie,
} from "@/lib/browserProxyAuth.server";
import { resolveSupabaseUrl } from "@/integrations/supabase/project";

/**
 * Fallback bearer verification using Supabase's public `/auth/v1/user` endpoint
 * when `SUPABASE_SERVICE_ROLE_KEY` is not configured in the host environment.
 */
async function verifyBearerWithPublishableKey(request: Request): Promise<string | null> {
  const header = request.headers.get("authorization") ?? "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  if (!token) return null;
  const publishable =
    process.env["SUPABASE_PUBLISHABLE_KEY"] || process.env["VITE_SUPABASE_PUBLISHABLE_KEY"];
  if (!publishable) return null;
  const url = resolveSupabaseUrl(process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"]);
  try {
    const res = await fetch(`${url}/auth/v1/user`, {
      headers: { apikey: publishable, authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const user = (await res.json().catch(() => null)) as { id?: unknown } | null;
    return typeof user?.id === "string" && user.id ? user.id : null;
  } catch {
    return null;
  }
}

/** Issues a short-lived signed pass cookie for Coolerup Browser's in-app proxy. */
export const Route = createFileRoute("/api/browser/session")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      POST: async ({ request }) => {
        const requestUrl = new URL(request.url);
        if (!isSameOriginRequest(request, requestUrl)) {
          return jsonError("Browser session requests must originate from Coolerup.", 403);
        }

        const caller = await callerFromRequest(request);
        const verifiedUserId =
          caller?.userId ?? (await verifyBearerWithPublishableKey(request));

        const subject = verifiedUserId ?? `guest-${crypto.randomUUID()}`;
        const ttl = verifiedUserId ? USER_PASS_TTL_SECONDS : GUEST_PASS_TTL_SECONDS;
        const pass = await issueProxyPass(subject, ttl);
        const res = jsonOk({ ok: true, authenticated: Boolean(verifiedUserId) });
        res.headers.append("set-cookie", proxyPassCookie(pass, isHttpsRequest(request), ttl));
        return res;
      },
    },
  },
});

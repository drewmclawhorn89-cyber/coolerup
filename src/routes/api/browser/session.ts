import { createFileRoute } from "@tanstack/react-router";
import { callerFromRequest, jsonError, jsonOk } from "@/lib/tiktokLinkAuth.server";
import { issueProxyPass, proxyPassCookie } from "@/lib/browserProxyAuth.server";

/** Gives a signed-in account a short-lived pass for the Coolerup Browser proxy. */
export const Route = createFileRoute("/api/browser/session")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      POST: async ({ request }) => {
        const caller = await callerFromRequest(request);
        if (!caller) return jsonError("Sign in to use Coolerup Browser.", 401);
        const pass = await issueProxyPass(caller.userId);
        if (!pass) return jsonError("Coolerup Browser isn't set up yet.", 503);
        const res = jsonOk({ ok: true });
        res.headers.append("set-cookie", proxyPassCookie(pass));
        return res;
      },
    },
  },
});

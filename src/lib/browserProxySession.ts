import { supabase } from "@/integrations/supabase/client";

const PASS_CACHE_MS = 90 * 60 * 1000;

let cachedAt = 0;
let cachedUserKey: string | null = null;
let inflight: Promise<boolean> | null = null;

/**
 * Ensures the browser holds a fresh, same-origin HttpOnly proxy pass cookie
 * before mounting a proxied iframe. Works for both signed-in and public visits.
 */
export async function ensureBrowserProxySession(
  userId?: string | null,
  options?: { force?: boolean },
): Promise<boolean> {
  const userKey = userId ?? "guest";
  const fresh =
    !options?.force &&
    cachedAt > 0 &&
    cachedUserKey === userKey &&
    Date.now() - cachedAt < PASS_CACHE_MS;
  if (fresh) return true;

  if (inflight && !options?.force) return inflight;

  const run = (async () => {
    const headers: Record<string, string> = {};
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (token) headers["authorization"] = `Bearer ${token}`;
    } catch {
      /* proceed with same-origin guest browser session */
    }

    try {
      const res = await fetch("/api/browser/session", {
        method: "POST",
        headers,
        credentials: "include",
      });
      if (res.ok) {
        cachedAt = Date.now();
        cachedUserKey = userKey;
        return true;
      }
      return false;
    } catch {
      return false;
    }
  })();

  inflight = run;
  try {
    return await run;
  } finally {
    if (inflight === run) inflight = null;
  }
}

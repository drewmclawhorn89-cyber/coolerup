import { supabase } from "@/integrations/supabase/client";

function isEmbeddedFrame(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

/**
 * Starts Google OAuth directly through Supabase Auth (configured in Supabase
 * Authentication > Providers > Google) instead of Lovable's broker so the
 * Google consent screen displays Coolerup and redirects straight back here.
 */
export async function signInWithCoolerupGoogle(
  redirectTo?: string,
): Promise<{ error: Error | null }> {
  const targetRedirect =
    redirectTo || (typeof window !== "undefined" ? window.location.origin : undefined);

  const embedded = isEmbeddedFrame();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      ...(targetRedirect ? { redirectTo: targetRedirect } : {}),
      ...(embedded ? { skipBrowserRedirect: true } : {}),
    },
  });

  if (error) {
    return { error };
  }

  if (embedded && data?.url && typeof window !== "undefined") {
    try {
      if (window.top && window.top !== window) {
        window.top.location.assign(data.url);
        return { error: null };
      }
    } catch {
      // Cross-origin frame without allow-top-navigation: fall back to current frame.
    }
    window.location.assign(data.url);
  }

  return { error: null };
}

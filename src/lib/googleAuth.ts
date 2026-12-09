import { supabase } from "@/integrations/supabase/client";
import { lovable } from "@/integrations/lovable/index";

function isEmbeddedFrame(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

/**
 * Google sign-in through Lovable's OAuth broker.
 *
 * The broker is the same path Apple and Microsoft already use, so it holds a
 * working Google client secret even when the Supabase project's own Google
 * provider has not been given one. Without this fallback the button died with
 * `Unsupported provider: missing OAuth secret` and never left the app.
 */
async function signInWithGoogleBroker(redirectTo: string): Promise<{ error: Error | null }> {
  try {
    const result = await lovable.auth.signInWithOAuth("google", { redirect_uri: redirectTo });
    if (result && "error" in result && result.error) {
      return { error: asError(result.error) };
    }
    return { error: null };
  } catch (error) {
    return { error: asError(error) };
  }
}

/**
 * Starts Google OAuth directly through Supabase Auth (configured in Supabase
 * Authentication > Providers > Google) so the Google consent screen displays
 * Coolerup and redirects straight back here.
 *
 * If that provider is not usable — most often because the Supabase project has
 * no Google client secret yet, which returns `Unsupported provider: missing
 * OAuth secret` — we retry through Lovable's broker instead of showing a dead
 * end. The visitor still ends up on a Google consent screen for Coolerup, and
 * the broker hands the session back to this same Supabase client.
 */
export async function signInWithCoolerupGoogle(
  redirectTo?: string,
): Promise<{ error: Error | null }> {
  const targetRedirect =
    redirectTo || (typeof window !== "undefined" ? window.location.origin : undefined);

  if (!targetRedirect) {
    return { error: new Error("Google sign-in needs a redirect target") };
  }

  const embedded = isEmbeddedFrame();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: targetRedirect,
      ...(embedded ? { skipBrowserRedirect: true } : {}),
    },
  });

  if (error) {
    // Supabase could not start the flow (missing OAuth secret, provider
    // disabled, network failure). The broker is the reliable path.
    return signInWithGoogleBroker(targetRedirect);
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

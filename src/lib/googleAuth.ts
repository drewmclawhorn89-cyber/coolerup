import { lovable } from "@/integrations/lovable/index";

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

export function shouldUseFirebaseGoogle(): boolean {
  if (typeof window === "undefined") return false;
  const host = window.location.hostname.toLowerCase();
  // The editor preview needs the managed helper's iframe-safe web_message flow.
  return !(host.startsWith("id-preview--") && host.endsWith(".lovable.app"));
}

function isFirebasePopupCancellation(error: Error): boolean {
  const code = (error as Error & { code?: string }).code ?? "";
  return code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request";
}

export async function signInWithCoolerupOAuth(
  provider: "apple" | "google" | "microsoft",
  redirectTo?: string,
): Promise<{ error: Error | null }> {
  if (provider === "google" && shouldUseFirebaseGoogle()) {
    try {
      const { signInWithFirebaseGoogle } = await import("@/lib/firebaseGoogleAuth");
      const result = await signInWithFirebaseGoogle();
      if (!result.error || isFirebasePopupCancellation(result.error)) return result;
      // Keep the existing managed Google path as a fallback when Firebase or
      // its Cloud token handoff is not configured for this domain yet.
    } catch {
      // A failed Firebase module load must not remove the working Google path.
    }
  }

  const targetRedirect =
    redirectTo || (typeof window !== "undefined" ? window.location.origin : undefined);

  if (!targetRedirect) {
    return { error: new Error("Sign-in needs a redirect target") };
  }

  try {
    const result = await lovable.auth.signInWithOAuth(provider, {
      redirect_uri: targetRedirect,
    });
    if (result.error) {
      return { error: asError(result.error) };
    }
    return { error: null };
  } catch (error) {
    return { error: asError(error) };
  }
}

/** Firebase Google sign-in opens the same Cloud account; managed OAuth remains the fallback. */
export async function signInWithCoolerupGoogle(
  redirectTo?: string,
): Promise<{ error: Error | null }> {
  return signInWithCoolerupOAuth("google", redirectTo);
}

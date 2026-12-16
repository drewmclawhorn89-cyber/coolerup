import { lovable } from "@/integrations/lovable/index";
import { signInWithFirebaseGoogle, signInWithFirebaseOAuth } from "@/lib/firebase";

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

export function shouldUseLovableOAuth(): boolean {
  if (import.meta.env.MODE === "test") return true;
  if (typeof window === "undefined") return false;
  const host = window.location.hostname.toLowerCase();
  return (
    host.endsWith(".lovable.app") ||
    host.endsWith(".lovable.dev") ||
    host.endsWith(".lovableproject.com")
  );
}

export async function signInWithCoolerupOAuth(
  provider: "apple" | "google" | "microsoft",
  redirectTo?: string,
): Promise<{ error: Error | null }> {
  if (!shouldUseLovableOAuth()) {
    try {
      const res =
        provider === "google"
          ? await signInWithFirebaseGoogle()
          : await signInWithFirebaseOAuth(provider === "apple" ? "apple.com" : "microsoft.com");
      if (res.error) {
        return { error: new Error(res.error.message) };
      }
      return { error: null };
    } catch (error) {
      return { error: asError(error) };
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

/** Sign in with Google via Firebase Auth popup here, or managed OAuth on Lovable hosts. */
export async function signInWithCoolerupGoogle(
  redirectTo?: string,
): Promise<{ error: Error | null }> {
  return signInWithCoolerupOAuth("google", redirectTo);
}

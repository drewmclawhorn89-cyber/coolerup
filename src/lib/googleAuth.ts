import { lovable } from "@/integrations/lovable/index";

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

export async function signInWithCoolerupOAuth(
  provider: "apple" | "google" | "microsoft",
  redirectTo?: string,
): Promise<{ error: Error | null }> {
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

/** Use the same Cloud account on preview and published custom domains. */
export async function signInWithCoolerupGoogle(
  redirectTo?: string,
): Promise<{ error: Error | null }> {
  return signInWithCoolerupOAuth("google", redirectTo);
}
